// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// options.js — TabbySync's unified options page (module).
//
// The shared "Server & sync" card writes the shared config (self.TabbySyncConfig).
// The Bookmarks and Tabs cards write their own slice of that config and drive
// each engine's import/export. Bookmark import/export uses the bookmarks libs
// (imported below); tab import/export uses the global TabbySync (storage.js).

import { buildHtml, parseNetscape } from './bookmarks/lib/bookmarks-io.js';
import { encryptJSON, decryptJSON, isEncrypted } from './bookmarks/lib/crypto.js';
import { readLiveModel, importTopLevel } from './bookmarks/lib/import-merge.js';
import { getRemote } from './bookmarks/lib/sync.js';
import { getConfig as getBookmarkConfig } from './bookmarks/lib/config.js';
import {
  buildSettingsBackup, serializeSettingsBackup, parseSettingsBackup,
  summarizeSettingsBackup, settingsToApply, accessCodeDroppedBy, MIN_PASSPHRASE_LENGTH,
} from './shared/settings-backup.js';

// Every string below is looked up in the chosen language, and the markup is
// swapped before anything else touches the page.
await self.TabbySyncI18n.ready;
self.TabbySyncI18n.apply();
const T = self.TabbySyncI18n.t, TN = self.TabbySyncI18n.tn, LOCALE = self.TabbySyncI18n.locale();

const SL = self.TabbySyncConfig;
const SF = self.TabbySyncServerFiles;
const SP = self.TabbySyncProviders;
const $ = (id) => document.getElementById(id);

// See the note in popup.js: promise-style works on Chrome and, via
// shared/browser-compat.js, on Firefox. A callback works on neither reliably.
function send(msg) {
  try {
    return Promise.resolve(chrome.runtime.sendMessage(msg)).catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}
// A message with pieces that aren't plain text (a <code>, a key, a node) in
// it: `$1`, `$2`… in the translation mark where they go, so each language
// can put them where its own word order wants them.
function withParts(key, ...pieces) {
  const msg = T(key, pieces.map((_, i) => `\u0000${i}\u0000`));
  return msg.split(/\u0000(\d+)\u0000/).map((s, i) => (i % 2 ? pieces[+s] : s)).filter((s) => s !== '');
}

function status(id, msg, cls) {
  const el = $(id); el.textContent = msg || ''; el.className = 'status' + (cls ? ' ' + cls : '');
}
function flash(id, msg, cls) {
  status(id, msg, cls);
  const el = $(id);
  setTimeout(() => { if (el.textContent === msg) el.textContent = ''; }, 5000);
}
function download(filename, text, mime) {
  const blob = new Blob([text], { type: mime || 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function pickFile(inputEl) {
  return new Promise((resolve) => {
    inputEl.value = '';
    inputEl.onchange = () => resolve(inputEl.files && inputEl.files[0]);
    inputEl.click();
  });
}
function todayStamp() {
  const d = new Date(); const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function slug(name) {
  return (name || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'profile';
}
function jsonOrNull(text) { try { return JSON.parse(String(text).trim()); } catch { return null; } }
function safeOrigin(u) { try { return new URL(u).origin + '/*'; } catch { return ''; } }

// A self-hosted destination must use HTTPS. The bearer token rides in an
// Authorization header on every single request — outside the encryption
// envelope, which only ever covers the file's body — so a plain http://
// endpoint hands a long-lived credential to anyone on the path, and lets
// them replay an older (still validly encrypted) file back at you.
//
// Loopback is the one exception: it never leaves the machine, and browsers
// already treat it as a secure context. This list must stay in step with
// "optional_host_permissions" in manifest.json — an origin that isn't
// covered there can't be granted, so allowing one here would only produce a
// saved config that never syncs. test/privacy-policy.test.js pins the pair
// together.
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1'];
function serverUrlProblem(url) {
  let u;
  try { u = new URL(url); } catch {
    return T('opt_err_url_not_full');
  }
  if (u.protocol === 'https:') return '';
  if (u.protocol === 'http:' && LOOPBACK_HOSTS.includes(u.hostname)) return '';
  if (u.protocol === 'http:') {
    return T('opt_err_url_http');
  }
  return T('opt_err_url_protocol', u.protocol);
}
// Host access: which origins a provider needs, and how to ask for them.
//
// Firefox only honours permissions.request() while the click that triggered it
// is still on the stack. One `await` first and it rejects outright — no
// prompt, no permission — with "may only be called from a user input handler".
// Chrome is laxer, which is why this worked everywhere until the Firefox build
// existed. So every caller starts the request as the first thing its click
// handler does and awaits the answer afterwards; requestAccess() deliberately
// is not an `async function`, so the call reaches the browser synchronously.
function accessOrigins(provider, serverUrl) {
  if (provider === 'gist') return ['https://api.github.com/*'];
  if (provider === 'jsonbin') return ['https://api.jsonbin.io/*'];
  const o = safeOrigin(serverUrl);
  return o ? [o] : [];
}

function requestAccess(origins) {
  if (!origins.length) return Promise.resolve({ granted: true });
  let asked;
  try { asked = Promise.resolve(chrome.permissions.request({ origins })); }
  catch (e) { asked = Promise.reject(e); }
  return asked.then(
    (granted) => ({ granted: !!granted }),
    (e) => ({ granted: false, error: (e && e.message) || String(e) }),
  );
}

// What actually happened, once the rest of the save has run. A rejected
// request still leaves an earlier grant in place, and reporting that as a
// failure sends people hunting for a problem they don't have.
async function settleAccess(asked, origins) {
  const res = await asked;
  if (res.granted || !origins.length) return res;
  try {
    if (await chrome.permissions.contains({ origins })) return { granted: true };
  } catch { /* fall through and report the original failure */ }
  return res;
}

// The reason, when the browser gave one. A bare "it didn't work" is what made
// a refused permission request look like a broken server.
function accessProblem(res) {
  return res.error ? T('opt_access_not_granted_why', res.error) : T('opt_access_not_granted');
}
function fileUrl(base, name) {
  base = (base || '').replace(/\/+$/, '');
  if (!base) return '';
  const f = encodeURIComponent(name);
  return /\.php$/i.test(base) ? `${base}?name=${f}` : `${base}/${f}`;
}

// ---------------------------------------------------------------------------
// Load everything from the shared config
// ---------------------------------------------------------------------------
function updateCardsDisabled() {
  const bmOn = $('bm-enable').checked;
  const tabOn = $('tab-enable').checked;
  $('bmCard').classList.toggle('off', !bmOn);
  $('tabCard').classList.toggle('off', !tabOn);
  $('bmOpts').classList.toggle('off', !bmOn);
  $('tabOpts').classList.toggle('off', !tabOn);
  $('navTagBm').hidden = bmOn;
  $('navTagTab').hidden = tabOn;
}

// ---- sections ----------------------------------------------------------------
// One section of the page at a time, chosen from the list on the left. The
// address bar's #hash says which, so reloading or sharing the address lands on
// the same one, and Back/Forward move between them.
const SECTIONS = ['sync', 'bookmarks', 'tabs', 'alerts', 'backups', 'advanced'];

function showSection(name) {
  if (!SECTIONS.includes(name)) name = 'sync';
  document.querySelectorAll('main > section.sec').forEach((sec) => {
    sec.hidden = sec.dataset.sec !== name;
  });
  document.querySelectorAll('#sideNav a[data-sec-link]').forEach((a) => {
    const on = a.dataset.secLink === name;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}
function goSection(name) {
  if (location.hash !== '#' + name) location.hash = name; // hashchange shows it
  else showSection(name);
  window.scrollTo({ top: 0, behavior: 'instant' });
}
window.addEventListener('hashchange', () => {
  showSection(location.hash.slice(1));
  window.scrollTo({ top: 0, behavior: 'instant' });
});
// "… are under Backups" and the like, written as ordinary links in the page.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-go]');
  if (!a) return;
  e.preventDefault();
  goSection(a.dataset.go);
});
showSection(location.hash.slice(1));

// "Change where it syncs": folded once something is saved, open (and with no
// way to fold it) while nothing is.
function setChangeOpen(open) {
  $('changeDest').classList.toggle('collapsed', !open);
  $('changeToggle').setAttribute('aria-expanded', String(open));
}
$('changeToggle').addEventListener('click', () => {
  setChangeOpen($('changeDest').classList.contains('collapsed'));
});

// ---- the status band -------------------------------------------------------
// This page used to be the one place that never said whether any of this was
// working — you set six fields and then went to the popup to find out. Both
// engines already answer a status message for the popup; this asks the same
// two questions and puts the answer at the top, in a sentence.
// Where the data goes, as a whole phrase per use: the preposition and case
// around a place name differ from language to language.
const DEST_KEY = (use, p) => `opt_${use}_${['custom', 'gist', 'jsonbin'].includes(p) ? p : 'custom'}`;
const DEST = (use, p) => T(DEST_KEY(use, p));

function fmtWhen(ts) {
  if (!ts) return T('opt_never');
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return T('opt_just_now');
  if (mins < 60) return new Intl.RelativeTimeFormat(LOCALE).format(-mins, 'minute');
  return new Date(ts).toLocaleString(LOCALE, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function setBand(kind, mark, line1, line2) {
  $('statusBand').className = 'band' + (kind ? ' ' + kind : '');
  $('bandMark').textContent = mark;
  $('bandLine1').textContent = line1;
  $('bandLine2').textContent = line2 || '';
}

// ---- the safety brake ------------------------------------------------------
// The engine stops a sync that would delete most of the bookmarks in this
// browser, and records why. It cannot decide which copy is right — only the
// person can — so this is where that question gets asked.

function fmtBrake(b) {
  const gone = b.had - b.keeps;
  return TN('opt_brake_what', b.had, [gone, b.had, b.keeps]);
}

function showBrake(blocked) {
  $('brakeCard').hidden = !blocked;
  if (blocked) $('brakeWhat').textContent = fmtBrake(blocked);
}

// "Keep what's in this browser": push the live bookmarks over the saved copy.
// This is the safe answer and it is offered first, because it cannot lose
// anything — the copy it overwrites is the one that looked wrong.
$('brakeKeep').addEventListener('click', async () => {
  if (!confirm(T('opt_brake_keep_confirm'))) return;
  status('brakeStatus', T('opt_brake_uploading'));
  const r = await send({ type: 'bmOverwrite' });
  if (r && r.ok) {
    // The push already made both sides agree, so a normal sync now has
    // nothing large to delete and will clear the block by succeeding.
    await send({ type: 'syncNow' });
    status('brakeStatus', T('opt_brake_done'), 'ok');
  } else {
    status('brakeStatus', T('opt_did_not_work', (r && r.message) || T('opt_unknown_error')), 'bad');
  }
  await refreshBand();
});

// "Accept the deletion": run the same sync again with the brake lifted, once.
$('brakeAccept').addEventListener('click', async () => {
  const b = (await send({ type: 'getStatus' }) || {}).blockedDeletion;
  const gone = b ? b.had - b.keeps : 0;
  if (!confirm((b ? TN('opt_brake_accept_confirm', gone) : T('opt_brake_accept_confirm_unknown')) + '\n\n' +
    T('opt_brake_accept_confirm_2'))) return;
  status('brakeStatus', T('opt_applying'));
  const r = await send({ type: 'syncNow', allowLargeDeletion: true });
  status('brakeStatus', r && r.ok ? T('opt_done_dot') : T('opt_did_not_work', (r && r.message) || T('opt_unknown_error')),
    r && r.ok ? 'ok' : 'bad');
  await refreshBand();
});

async function refreshBand() {
  const [cfg, bm, tb] = await Promise.all([
    SL.getConfig(), send({ type: 'getStatus' }), send({ type: 'sl-tab-status' }),
  ]);
  showBrake(bm && bm.blockedDeletion);
  const configured = SP.isConfigured({ ...cfg, baseUrl: cfg.serverUrl });
  drawSyncSummary(cfg, configured);
  const anyOn = cfg.bookmarks.enabled || cfg.tabs.enabled;
  const shared = cfg.syncName ? ' · ' + T('opt_shared_as', cfg.syncName) : '';

  // Per-engine one-liners, reused under each switch below.
  if (bm) {
    // The count is of the last copy synced, so before the first one there is
    // nothing to count — "0 bookmarks" there reads as if they were lost.
    $('bm-summary').textContent = !cfg.bookmarks.enabled ? T('opt_off')
      : !bm.lastSync ? T('opt_not_synced_yet')
      : TN('popup_n_bookmarks', bm.bookmarks) + ' ' + TN('popup_in_n_folders', bm.folders);
  }
  if (tb) {
    $('tab-summary').textContent = cfg.tabs.enabled
      ? TN('popup_n_links', tb.links) + ' ' + TN('popup_in_n_lists', tb.groups)
      : T('opt_off');
  }

  if (!configured) {
    setBand('setup', '!', T('opt_band_not_set_up'), T('opt_band_not_set_up_2'));
    return;
  }
  if (!anyOn) {
    setBand('setup', '!', T('opt_band_nothing_on'), T('opt_band_nothing_on_2'));
    return;
  }

  // Surface a real failure over a cheerful "all good" — a red dot in the
  // popup and a green band here would be the page lying to you.
  if (bm && bm.blockedDeletion) {
    // The detail is in the card immediately below; repeating it here twice
    // just makes both harder to read.
    setBand('bad', '!', T('opt_band_brake'), T('opt_band_brake_2'));
    return;
  }

  const bmBad = cfg.bookmarks.enabled && bm && bm.lastStatus === 'error';
  const tbBad = cfg.tabs.enabled && tb && tb.lastStatus === 'error';
  if (bmBad || tbBad) {
    const why = (bmBad && bm.lastError) || (tbBad && tb.lastError) || T('opt_last_sync_unfinished');
    setBand('bad', '!', T('opt_band_failed'), String(why));
    return;
  }

  const last = Math.max(bm && bm.lastSync ? bm.lastSync : 0, tb && tb.lastAt ? tb.lastAt : 0);
  setBand('ok', '✓', T('opt_band_ok'),
    DEST('saved_to', cfg.provider) + shared + ' · ' + T('opt_last_synced', fmtWhen(last)));
}

// ---- Sync: what is saved -----------------------------------------------------
// Read from storage (refreshBand's cfg), never from the boxes in "Change where
// it syncs": those can hold edits nobody has saved.
const DEST_ICON = { custom: '🏠', gist: '🐙', jsonbin: '📦' };
let summaryDrawn = false;

function drawSyncSummary(cfg, configured) {
  const p = cfg.provider;
  $('sec-sync').classList.toggle('unset', !configured);
  $('syncSummary').hidden = !configured;
  $('changeToggle').hidden = !configured;
  // Open while there is nothing saved; folded the first time there is. Not
  // re-folded on later redraws, so saving doesn't snap it shut under you.
  if (!configured) setChangeOpen(true);
  else if (!summaryDrawn) setChangeOpen(false);
  summaryDrawn = true;

  const tag = $('navTagSync');
  const noLock = configured && !cfg.passphrase && p !== 'custom';
  tag.hidden = configured && !noLock;
  tag.textContent = configured ? T('opt_tag_no_lock') : T('opt_tag_set_up');
  if (!configured) return;

  $('sum-icon').textContent = DEST_ICON[p] || DEST_ICON.custom;
  $('sum-title').textContent = DEST('connected_to', p);
  const name = p === 'jsonbin' ? cfg.profileLabel : cfg.syncName;
  $('sum-profile').textContent = name || '—';
  const suffix = cfg.syncName ? '-' + cfg.syncName : '';
  $('sum-files').textContent = p === 'jsonbin'
    ? T('opt_two_bins')
    : `bookmarks${suffix}.json, tabs${suffix}.json`;
  const lock = $('sum-lock');
  lock.textContent = cfg.passphrase ? T('opt_chip_on') : (noLock ? T('opt_chip_off_warn') : T('opt_off'));
  lock.className = 'chip' + (cfg.passphrase ? ' ok' : noLock ? ' warn' : '');
}

function currentProvider() { return $('sync-provider').value || 'custom'; }

// Cache of the last config we read/saved, so switching the "Sync method"
// dropdown can restore that provider's OWN remembered token/sync name
// (see fieldsForProvider below) without a fresh storage read on every
// change event.
let lastConfig = null;

// Each provider keeps its own token/sync name/passphrase (shared/config.js),
// so switching providers here should show what's actually saved for the one
// just selected — not whatever text is still sitting in the field from
// the provider you were previously looking at.
function fieldsForProvider(cfg, provider) {
  if (!cfg) return { token: '', syncName: '', passphrase: '' };
  if (provider === 'gist') return { token: cfg.gistToken || '', syncName: cfg.gistSyncName || '', passphrase: cfg.gistPassphrase || '' };
  if (provider === 'jsonbin') return { token: cfg.jsonbinToken || '', syncName: '', passphrase: cfg.jsonbinPassphrase || '' };
  return { token: cfg.customToken || '', syncName: cfg.customSyncName || '', passphrase: cfg.customPassphrase || '' };
}

// Populate the provider <select> once from the shared metadata.
function populateProviderSelect() {
  const sel = $('sync-provider');
  sel.replaceChildren();
  Object.keys(SP.PROVIDERS).forEach((id) => {
    const opt = document.createElement('option');
    opt.value = id; opt.textContent = SP.PROVIDERS[id].label;
    sel.appendChild(opt);
  });
}

// Show/hide + relabel fields for whichever sync method is selected, and swap
// in that provider's setup hint + security disclaimer.
function updateProviderUI() {
  const meta = SP.providerMeta(currentProvider());
  $('srv-url-label').style.display = meta.needsUrl ? '' : 'none';
  $('srv-url').style.display = meta.needsUrl ? '' : 'none';
  $('srv-url-hint').style.display = meta.needsUrl ? '' : 'none';

  $('srv-name-label').style.display = meta.needsSyncName ? '' : 'none';
  $('srv-name').style.display = meta.needsSyncName ? '' : 'none';
  $('srv-name-hint').style.display = meta.needsSyncName ? '' : 'none';

  // Swap in THIS provider's own remembered token/sync name/passphrase, so
  // switching methods shows what's actually saved for it instead of
  // leftover text from whichever provider you were just editing.
  const f = fieldsForProvider(lastConfig, currentProvider());
  $('srv-token').value = f.token;
  $('srv-name').value = f.syncName;
  $('enc-pass').value = f.passphrase;
  savedPassphrase = f.passphrase || '';
  syncConfirmField();

  // Only offer the cosmetic profile label when the provider has no
  // functional name of its own to tell profiles apart (currently JSONBin).
  $('srv-profile-label-label').style.display = meta.needsSyncName ? 'none' : '';
  $('srv-profile-label').style.display = meta.needsSyncName ? 'none' : '';
  $('srv-profile-label-hint').style.display = meta.needsSyncName ? 'none' : '';

  // Plain-language names for the credential each destination wants. The
  // provider metadata still carries the technical name (shared/providers.js);
  // it belongs in the hint, where someone hunting for the right field on
  // GitHub's own settings page can find it, rather than in the label.
  const CRED = {
    custom: {
      label: T('opt_cred_custom'),
      hint: T('opt_cred_custom_hint'),
    },
    gist: {
      label: T('opt_cred_gist'),
      hint: T('opt_cred_gist_hint'),
    },
    jsonbin: {
      label: T('opt_cred_jsonbin'),
      hint: T('opt_cred_jsonbin_hint'),
    },
  };
  const cred = CRED[currentProvider()] || CRED.custom;
  $('srv-token-label').textContent = cred.label;
  $('srv-token').placeholder = meta.tokenPlaceholder;
  $('srv-token-hint').textContent = cred.hint;

  // The provider metadata's setupHint is a dense block with a nested list —
  // exactly the wall of text this page is trying not to be. Self-hosting keeps
  // its one-liner; the two account-based destinations get a short summary and
  // a button to the full walk-through in the dialog at the bottom of the page.
  const SUMMARY = {
    gist: T('opt_summary_gist'),
    jsonbin: T('opt_summary_jsonbin'),
  };
  const summary = SUMMARY[currentProvider()];
  // textContent, not innerHTML: every string that reaches this line is plain
  // prose (the summaries above, or a provider's setupHint). A provider whose
  // hint contains markup would show the tags rather than render them — which
  // is the right failure for a value that flows into the page unescaped.
  $('provider-hint').textContent = summary || meta.setupHint || '';
  $('guide-row').hidden = !summary;
  const disc = $('provider-disclaimer');
  if (meta.disclaimer) { disc.textContent = meta.disclaimer; disc.hidden = false; }
  else { disc.textContent = ''; disc.hidden = true; }

  $('selfhostCard').hidden = currentProvider() !== 'custom';
  syncChoiceCards();
  renumberSteps();
  // Each provider remembers its own passphrase (shared/config.js), and the
  // lines above just swapped one in — so the lock switch follows it.
  updateEncryptionUI();
  preview();
}
$('sync-provider').addEventListener('change', updateProviderUI);

// The three destination cards are a friendlier way to set the <select> above,
// not a second source of truth: they write its value and fire the same change
// event a dropdown would, so every save, test and lookup downstream reads the
// value it always read. The select stays in the DOM (visually hidden) for
// exactly that reason.
// Step 2 (making the self-hosted file) only exists for one of the three
// destinations, so the numbers are assigned to whatever is actually on screen
// rather than baked into the markup — otherwise choosing GitHub leaves the
// page counting 1, 3, 4.
// The setup cards, in the order guided setup walks through them (and numbers
// them in). Not page order: on the page the lock sits above where it syncs.
const STEP_IDS = ['serverCard', 'selfhostCard', 'serverFieldsCard', 'encCard', 'whatCard'];

function renumberSteps() {
  let n = 0;
  STEP_IDS.forEach((id) => {
    if (id === 'selfhostCard' && currentProvider() !== 'custom') return;
    $(id).querySelector('.step-n').textContent = String(++n);
  });
}

function syncChoiceCards() {
  const active = currentProvider();
  document.querySelectorAll('#providerChoices .choice').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.provider === active));
  });
}
document.querySelectorAll('#providerChoices .choice').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('sync-provider').value = btn.dataset.provider;
    $('sync-provider').dispatchEvent(new Event('change'));
  });
});

// Build one "<b>Label →</b> value" line without innerHTML.
//
// The value is whatever the user typed in the Server URL box, and it used to
// be interpolated into a template string and assigned to innerHTML — a script
// tag in that field ran in the options page. Nothing here parses markup, so
// there is nothing to inject into. (AMO's linter flags every innerHTML
// assignment with a variable in it, and on these two it was right.)
function previewLine(label, ...parts) {
  const line = document.createElement('div');
  const b = document.createElement('b');
  b.textContent = label + ' →';
  line.append(b, ' ');
  for (const part of parts) {
    if (typeof part === 'string') { line.append(part); continue; }
    const el = document.createElement(part.tag);
    el.textContent = part.text;
    if (part.cls) el.className = part.cls;
    line.append(el);
  }
  return line;
}

function preview() {
  const provider = currentProvider();
  const out = $('srv-preview');
  // Preview the name as it'll actually be used (sanitized), without
  // rewriting the input itself while the user is still typing.
  const name = SL.sanitizeSyncName($('srv-name').value);
  if (provider === 'custom') {
    const base = $('srv-url').value.trim();
    if (!base || !name) { out.textContent = T('opt_preview_fill_in'); return; }
    out.replaceChildren(
      previewLine(T('opt_bookmarks'), fileUrl(base, 'bookmarks-' + name + '.json')),
      previewLine(T('opt_tabs'), fileUrl(base, 'tabs-' + name + '.json')),
    );
  } else if (provider === 'gist') {
    const suffix = name ? `-${name}` : '';
    out.replaceChildren(
      previewLine(T('opt_bookmarks'), ...withParts('opt_preview_gist_bm', { tag: 'code', text: `bookmarks${suffix}.json` })),
      previewLine(T('opt_tabs'), ...withParts('opt_preview_gist_tabs', { tag: 'code', text: `tabs${suffix}.json` }), ' ',
        { tag: 'span', cls: 'hint', text: T('opt_preview_created_first_save') }),
    );
  } else if (provider === 'jsonbin') {
    const line = document.createElement('div');
    const bm = document.createElement('b'); bm.textContent = T('opt_bookmarks');
    const tb = document.createElement('b'); tb.textContent = T('opt_tabs');
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = T('opt_preview_jsonbin_hint');
    line.append(...withParts('opt_preview_jsonbin', bm, tb), ' ', hint);
    out.replaceChildren(line);
  }
}

async function load() {
  const c = await SL.getConfig();
  lastConfig = c;
  populateProviderSelect();
  $('sync-provider').value = c.provider;
  $('srv-url').value = c.serverUrl;
  // srv-token/srv-name/enc-pass are populated by updateProviderUI() below,
  // from lastConfig, per the currently selected provider.
  $('srv-profile-label').value = c.profileLabel;

  $('bm-enable').checked = c.bookmarks.enabled;
  $('bm-interval').value = c.bookmarks.intervalMin;
  $('bm-autosync').checked = c.bookmarks.autoSync;
  $('bm-deletewins').checked = c.bookmarks.deleteWins;
  $('bm-notify-errors').checked = c.bookmarks.notifyErrors;

  $('tab-enable').checked = c.tabs.enabled;
  $('tab-interval').value = c.tabs.intervalMin;
  // Default is "all" — skip a tab that's saved anywhere already — applied in
  // shared/config.js's getConfig() itself, so it holds even if Options is
  // never opened. An install that already had a choice saved keeps it.
  $('tab-dedupe').value = c.tabs.dedupe;
  $('tab-restore-group').checked = c.tabs.restoreAsGroup;
  $('tab-remove-restore').checked = c.tabs.removeOnRestore;
  $('tab-pin-list').checked = c.tabs.pinList;
  $('tab-backup-pass').value = c.tabs.backupPass;
  $('bk-pass').value = c.tabs.backupPass;
  syncBackupPassUI();
  $('tab-notify-errors').checked = c.tabs.notifyErrors;
  $('tab-blocklist').value = c.tabs.blocklist;
  $('tab-stash-warn').value = c.tabs.stashWarnAt;
  $('tab-trash-days').value = c.tabs.trashDays;

  let gt = c.genToken;
  if (!gt) { gt = SF.randomToken(); await SL.setConfig({ genToken: gt }); }
  $('gen-token').value = gt;

  updateCardsDisabled();
  updateProviderUI();   // fills enc-pass for the active provider…
  updateEncryptionUI(); // …so the lock switch has something to read
  refreshBand();
  lockCheck = checkServerLock();
}

// ---------------------------------------------------------------------------
// Shared server card
// ---------------------------------------------------------------------------
['srv-url', 'srv-name'].forEach((id) => $(id).addEventListener('input', preview));

$('srv-save').addEventListener('click', async () => {
  const provider = currentProvider();
  const meta = SP.providerMeta(provider);
  const serverUrl = $('srv-url').value.trim().replace(/\/+$/, '');
  const token = $('srv-token').value;
  // Letters/numbers/dots/dashes/underscores only, capped at SYNC_NAME_MAX —
  // it ends up embedded in remote filenames and shown throughout the UI.
  // Reflect the cleaned-up value back into the field so what's saved is
  // exactly what's visible, rather than silently rewriting behind the input.
  const syncName = SL.sanitizeSyncName($('srv-name').value);
  $('srv-name').value = syncName;
  const profileLabel = $('srv-profile-label').value.trim();

  if (meta.needsUrl && !serverUrl) { status('srv-status', T('opt_url_required'), 'bad'); return; }
  if (meta.needsUrl) {
    const problem = serverUrlProblem(serverUrl);
    if (problem) { status('srv-status', problem, 'bad'); return; }
  }
  if (!token) { status('srv-status', T('opt_x_required', meta.tokenLabel), 'bad'); return; }
  if (provider === 'custom' && !syncName) {
    status('srv-status', T('opt_profile_required'), 'bad');
    return;
  }

  // Ask for host access HERE, before this handler's first `await` — see
  // requestAccess(). The answer is collected at the end, once everything else
  // has been saved.
  const origins = accessOrigins(provider, serverUrl);
  const asked = requestAccess(origins);

  // Renaming an in-use profile doesn't move its data — it starts a new,
  // separate (empty) file/gist-entry under the new name and leaves the old
  // one exactly where it was, on the same destination, unmerged. That's
  // fine when it's deliberate, but it should never happen silently — a
  // silent version of exactly this (a sanitizer changing an existing name's
  // case) previously wiped someone's synced bookmarks. Only warn when the
  // destination itself (provider, and server URL for self-hosted) is
  // otherwise unchanged, so switching providers/servers doesn't also
  // trigger it.
  if (meta.needsSyncName) {
    const prior = await SL.getConfig();
    const sameDestination = prior.provider === provider &&
      (provider !== 'custom' || prior.serverUrl === serverUrl);
    if (sameDestination && prior.syncName && syncName && prior.syncName !== syncName) {
      const ok = confirm(T('opt_rename_confirm', [prior.syncName, syncName]));
      if (!ok) { status('srv-status', T('opt_rename_cancelled'), ''); return; }
    }
  }

  status('srv-status', T('opt_saving_ellipsis'));
  await SL.setConfig({ provider, serverUrl, token, syncName, profileLabel });
  // Refresh the cache so switching providers afterward (without reloading
  // the page) restores what was just saved, not stale pre-save values.
  lastConfig = await SL.getConfig();
  const access = await settleAccess(asked, origins);
  await send({ type: 'tabbysync-reschedule' });
  // Nudge whichever engines are actually turned on (they also auto-sync from
  // the config change). 'tabbysync-sync' forces a push even if Tabs is off
  // (see its handler in tabs/background-core.js) — sending it unconditionally
  // pushed the browser's current tabs to whatever destination and encryption
  // state was configured, on Save alone, before "What should it keep in
  // sync?" ever turned Tabs on. Bookmarks doesn't need the same guard: its
  // 'syncNow' handler already checks cfg.bookmarks.enabled itself.
  if (lastConfig.bookmarks.enabled) send({ type: 'syncNow' });
  if (lastConfig.tabs.enabled) send({ type: 'tabbysync-sync' });
  preview();
  refreshBand();
  lockCheck = checkServerLock();
  status('srv-status', access.granted
    ? T('opt_saved_syncing')
    : T('opt_saved_but', accessProblem(access)),
    access.granted ? 'ok' : 'bad');
});

// "Check it works" is on the summary card as well as next to Save. Both run
// this one handler; the summary's button only says where to write the answer.
let testStatusId = 'srv-status';
$('sum-test').addEventListener('click', () => {
  testStatusId = 'sum-status';
  $('srv-test').click(); // synchronous, so Firefox still sees the click
});

$('srv-test').addEventListener('click', async () => {
  const out = testStatusId;
  testStatusId = 'srv-status';
  const provider = currentProvider();
  const meta = SP.providerMeta(provider);
  const serverUrl = $('srv-url').value.trim().replace(/\/+$/, '');
  const token = $('srv-token').value;
  const syncName = SL.sanitizeSyncName($('srv-name').value);
  $('srv-name').value = syncName;

  if (meta.needsUrl && !serverUrl) { status(out, T('opt_fill_url_first'), 'bad'); return; }
  if (meta.needsUrl) {
    const problem = serverUrlProblem(serverUrl);
    if (problem) { status(out, problem, 'bad'); return; }
  }
  if (!token) { status(out, T('opt_fill_x_first', meta.tokenLabel), 'bad'); return; }

  // Same rule as Save: the request has to reach the browser before this
  // handler awaits anything. See requestAccess().
  const origins = accessOrigins(provider, serverUrl);
  const access = await settleAccess(requestAccess(origins), origins);
  if (!access.granted) {
    status(out,
      T('opt_cant_test', accessProblem(access)), 'bad');
    return;
  }
  status(out, T('opt_testing'));

  if (provider === 'custom') {
    try {
      const res = await fetch(fileUrl(serverUrl, 'bookmarks-' + syncName + '.json'),
        { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      if (res.status === 404) status(out, T('opt_test_404'), 'ok');
      else if (res.status === 401 || res.status === 403) status(out, T('opt_test_auth'), 'bad');
      else if (res.ok) status(out, T('opt_test_found'), 'ok');
      else status(out, T('opt_test_http', res.status), 'bad');
      // Working is not the same as private. Ask for INSTALL.txt and the data
      // files with no token, the way a stranger would — see
      // shared/server-exposure.js. A warning replaces the "connected" line,
      // because it is the one thing on this screen that needs acting on.
      if (res.ok || res.status === 404) {
        const exposure = await self.TabbySyncServerExposure.checkServerExposure({ serverUrl, token, syncName });
        const warnings = self.TabbySyncServerExposure.describe(exposure, serverUrl);
        if (warnings.length) status(out, T('opt_test_works_but', warnings.join(' ')), 'bad');
      }
    } catch (e) {
      status(out, T('opt_test_unreachable', e.message), 'bad');
    }
  } else if (provider === 'gist') {
    try {
      const res = await fetch('https://api.github.com/gists?per_page=1',
        { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' } });
      if (res.status === 401 || res.status === 403) status(out, T('opt_test_gh_auth'), 'bad');
      else if (res.ok) status(out, T('opt_test_gh_ok'), 'ok');
      else status(out, T('opt_test_gh_http', res.status), 'bad');
    } catch (e) {
      status(out, T('opt_test_gh_unreachable', e.message), 'bad');
    }
  } else if (provider === 'jsonbin') {
    // JSONBin has no side-effect-free "check this key" endpoint — the key is
    // actually verified the first time you Save (which creates the bins).
    status(out, T('opt_test_jsonbin'), 'ok');
  }
});

// ---- shared encryption passphrase -----------------------------------------
// What the server holds for one engine, read with a given password:
//   'none'    nothing there yet
//   'plain'   not locked
//   'opens'   locked, and this password opens it
//   'locked'  locked, and this password doesn't
// Anything else (server down, no access) is thrown, never guessed at: the
// steps below overwrite the server copy, and they only may when they know
// what they are replacing.
async function readLock(engine, pass) {
  try {
    if (engine === 'bm') {
      const tree = await getRemote({ ...(await getBookmarkConfig()), passphrase: pass });
      if (tree === null) return 'none';
      return pass ? 'opens' : 'plain';
    }
    const r = await self.TabbySync.pullRemote({ ...(await self.TabbySync.getSettings()), passphrase: pass });
    if (!r) return 'none';
    return r.encrypted ? 'opens' : 'plain';
  } catch (e) {
    if (e && (e.needPass || e.badPass)) return 'locked';
    if (e && e.plaintextRefused) return 'plain';
    throw e;
  }
}

function lockEngines(c) {
  if (!SP.isConfigured({ ...c, baseUrl: c.serverUrl })) return [];
  return [c.bookmarks.enabled && 'bm', c.tabs.enabled && 'tab'].filter(Boolean);
}

// The bookmark engine answers 'busy' while a sync it already started (Save,
// a timer) is still running — wait for that one rather than call it failed.
async function syncEngine(engine) {
  if (engine === 'tab') {
    const r = await send({ type: 'tabbysync-sync' });
    return r && r.ok ? null : ((r && r.error) || T('opt_err_tabs_no_sync'));
  }
  for (let i = 0; i < 40; i++) {
    const r = await send({ type: 'syncNow' });
    if (r && r.ok) return null;
    if (!(r && r.status === 'busy')) return (r && r.message) || T('opt_err_bm_no_sync');
    await new Promise((res) => setTimeout(res, 500));
  }
  return T('opt_err_sync_running');
}

async function overwriteEngine(engine) {
  if (engine === 'bm') {
    const r = await send({ type: 'bmOverwrite' });
    return r && r.ok ? null : ((r && r.message) || T('opt_err_bm_not_sent'));
  }
  try { await self.TabbySync.pushLocalOverwrite(); return null; } catch (e) { return e.message || String(e); }
}

const ENGINE_WORD = { bm: 'opt_engine_bm', tab: 'opt_engine_tab' };

// Turns the lock on, changes it, joins it, or turns it off — whichever the
// server copy says this is, read before anything is written:
//   locked, and the new password opens it → joining (another computer locked
//     it): keep the password and sync normally. Nothing is overwritten.
//   locked, and only this computer's current password opens it → a change:
//     sync with the current one, then re-lock the server copy with the new.
//   locked, and neither opens it → refused, nothing written. Overwriting a
//     copy this computer can't read would replace data it has never seen —
//     another computer's bookmarks, or everything, if the right password
//     turns up later.
//   not locked, or nothing there → sync, then write it in the new state.
// A sync that fails before an overwrite stops it, too: the overwrite is only
// safe once this computer holds what the server had.
async function applyPassphrase(newPass) {
  const c = await SL.getConfig();
  const oldPass = c.passphrase || '';
  const plan = [];
  for (const engine of lockEngines(c)) {
    const withNew = await readLock(engine, newPass);
    if (withNew === 'opens') { plan.push({ engine, join: true }); continue; }
    if (withNew !== 'locked') { plan.push({ engine, state: withNew }); continue; }
    if (oldPass && oldPass !== newPass && await readLock(engine, oldPass) === 'opens') {
      plan.push({ engine, state: 'locked' });
      continue;
    }
    const e = new Error(newPass ? 'wrong password' : 'cannot open to turn off');
    e.lockRefused = newPass ? 'wrong' : 'off';
    throw e;
  }

  // A plain copy while this computer's lock is on can't be read here — that
  // is the "save your password lock again to replace it" case, so there is
  // nothing to sync first.
  for (const p of plan) {
    if (p.join || (oldPass && p.state === 'plain')) continue;
    const err = await syncEngine(p.engine);
    if (err) throw new Error(T(p.engine === 'bm' ? 'opt_lock_nothing_changed_bm' : 'opt_lock_nothing_changed_tab', err));
  }

  // Joining a copy this computer couldn't read: merge it as a first sync, so
  // nothing missing from it is taken as deleted (see 'bmForgetBase'). Done
  // before the password is saved — a background sync with the new password
  // could otherwise get in first and merge against the old base. Re-saving
  // the same password is not a join.
  if (newPass !== oldPass && plan.some((p) => p.join && p.engine === 'bm')) await send({ type: 'bmForgetBase' });

  // Passphrase is per-provider (like the token/sync name) — include the
  // active provider so it lands in THIS provider's own slot.
  await SL.setConfig({ passphrase: newPass, provider: c.provider });
  lastConfig = await SL.getConfig();

  const failed = [];
  for (const p of plan) {
    const err = p.join ? await syncEngine(p.engine) : await overwriteEngine(p.engine);
    if (err) failed.push(`${T(ENGINE_WORD[p.engine])}: ${err}`);
  }
  if (failed.length) throw new Error(T('opt_lock_saved_but', failed.join('; ')));
  return { joined: plan.some((p) => p.join) };
}

// Whether the server already holds a copy locked with a password this
// computer doesn't have — a second computer joining, or a password changed
// somewhere else. The lock step says so, and skips "type it again": the
// typed password is checked against that copy instead.
let serverLocked = false;
let lockCheck = Promise.resolve(false); // the latest check, for guided setup to wait on
async function checkServerLock() {
  const c = await SL.getConfig();
  let locked = false;
  if (c.provider === currentProvider()) {
    for (const engine of lockEngines(c)) {
      try { if (await readLock(engine, c.passphrase || '') === 'locked') { locked = true; break; } }
      catch { /* can't reach it now — the sync status says so on its own */ }
    }
  }
  // Redrawn only on a change: the check lands after guided setup has set the
  // switch, and after people have started typing.
  if (locked !== serverLocked) {
    serverLocked = locked;
    syncConfirmField();
    updateEncryptionUI();
  }
  return locked;
}

// A refused password says where the locked copy is and that it's untouched,
// then more each time: a wrong password tried over and over is far likelier
// than a broken lock. From the third try — and when turning the lock off is
// refused — "Start fresh" is offered, after the way that loses nothing.
let wrongTries = 0;
function showLockRefused(kind) {
  const p = currentProvider();
  const safe = DEST('still_safe_on', p);
  const elsewhere = T('opt_on_another_computer');
  const el = $('enc-status');
  el.className = 'status bad';
  let offer = true;
  if (kind === 'off') {
    el.textContent = `${DEST('off_refused', p)} ${safe} ${elsewhere} ${T('opt_can_start_fresh')}`;
  } else {
    wrongTries++;
    if (wrongTries >= 3) {
      el.textContent = `${T('opt_n_tries', wrongTries)} ${safe} ${elsewhere} ${T('opt_can_start_fresh')}`;
    } else {
      offer = false;
      el.textContent = `${DEST('wrong_password', p)} ${safe} ${T('opt_use_other_password')}` +
        (wrongTries === 2 ? ' ' + T('opt_case_sensitive') : '');
    }
  }
  if (!offer) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn danger';
  b.id = 'fresh-open';
  b.textContent = T('opt_start_fresh_instead');
  b.addEventListener('click', openFresh);
  el.append(document.createElement('br'), b);
}

// ---- Start fresh -------------------------------------------------------------
// Replaces the locked copy with this browser's bookmarks and tab lists, locked
// with a new password (or none). Address, access code and profile name stay.
// Only the engines that are switched on are replaced; a switched-off one keeps
// its old file, and offers this again if it's ever switched on.
async function startFresh(newPass) {
  const c = await SL.getConfig();
  await SL.setConfig({ passphrase: newPass, provider: c.provider });
  lastConfig = await SL.getConfig();
  const failed = [];
  for (const engine of lockEngines(c)) {
    const err = await overwriteEngine(engine);
    if (err) failed.push(`${T(ENGINE_WORD[engine])}: ${err}`);
  }
  if (failed.length) throw new Error(T('opt_fresh_saved_but', failed.join('; ')));
}

// What Start fresh leaves alone, in each destination's own words.
async function openFresh() {
  const c = await SL.getConfig();
  const engines = lockEngines(c);
  const what = engines.length === 1 ? engines[0] : 'both';
  // GitHub keeps every earlier version of a gist (TabbySync edits it, never
  // remakes it), so there it isn't quite gone — but the old version is still
  // locked with the old password. Elsewhere, nothing keeps it.
  const lead = document.createElement('b');
  lead.textContent = T(c.provider === 'gist' ? 'opt_fresh_lead_gist' : 'opt_fresh_lead');
  $('fresh-what').replaceChildren(...withParts(DEST_KEY('fresh_replaces', c.provider) + '_' + what, lead),
    c.syncName ? ' ' + T('opt_fresh_profile', c.syncName) : '');
  $('fresh-keep').textContent = DEST('fresh_keeps', c.provider);
  const b = document.createElement('b');
  if (c.provider === 'gist') {
    b.textContent = T('opt_fresh_cant_undo');
    $('fresh-loss').replaceChildren(b, ' ' + T('opt_fresh_gist_history'));
  } else {
    b.textContent = T('opt_fresh_no_undo');
    $('fresh-loss').replaceChildren(T('opt_fresh_gone') + ' ', b);
  }
  ['fresh-pass', 'fresh-pass2', 'fresh-confirm'].forEach((id) => { $(id).value = ''; });
  $('fresh-status').textContent = '';
  freshReady();
  const dlg = $('freshDialog');
  if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
  $('fresh-pass').focus();
}
function closeFresh() {
  const dlg = $('freshDialog');
  if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open');
}

// The button only wakes up once REPLACE is typed and the passwords match.
function freshReady() {
  const pass = $('fresh-pass').value;
  const match = pass === $('fresh-pass2').value;
  const advice = !pass && { gist: T('opt_fresh_nolock_gist'), jsonbin: T('opt_fresh_nolock_jsonbin') }[currentProvider()];
  $('fresh-nolock').textContent = advice || '';
  $('fresh-nolock').hidden = !advice;
  $('fresh-go').disabled = !(match && $('fresh-confirm').value.trim().toUpperCase() === 'REPLACE');
  status('fresh-status', pass && $('fresh-pass2').value && !match ? T('opt_passwords_dont_match') : '', 'bad');
}
['fresh-pass', 'fresh-pass2', 'fresh-confirm'].forEach((id) => $(id).addEventListener('input', freshReady));
$('fresh-cancel').addEventListener('click', closeFresh);
$('fresh-close').addEventListener('click', closeFresh);
$('fresh-go').addEventListener('click', async () => {
  const pass = $('fresh-pass').value;
  $('fresh-go').disabled = true;
  status('fresh-status', T('opt_fresh_replacing'));
  try {
    await startFresh(pass);
    savedPassphrase = pass;
    $('enc-pass').value = pass;
    wrongTries = 0;
    serverLocked = false;
    syncConfirmField();
    updateEncryptionUI();
    closeFresh();
    status('enc-status', (pass ? T('opt_fresh_done_locked') : T('opt_fresh_done_plain')) + ' ' +
      T('opt_fresh_done_others'), 'ok');
    refreshBand();
  } catch (e) {
    status('fresh-status', T('opt_error', e.message), 'bad');
    freshReady();
  }
});

// The switch is the visible state; the passphrase field and its two buttons
// are what actually do the work. Turning it ON just opens the field (there is
// nothing to save until a password is typed); turning it OFF runs the same
// confirm-and-clear path the "Turn the lock off" button always ran.
// The password the lock is using now ('' when off). A different one typed
// into the box is a new password, and a new password has to be typed twice.
let savedPassphrase = '';

function syncConfirmField() {
  const changing = $('enc-pass').value !== '' && $('enc-pass').value !== savedPassphrase && !serverLocked;
  $('enc-pass2-label').hidden = !changing;
  $('enc-pass2').hidden = !changing;
  if (!changing) $('enc-pass2').value = '';
}
$('enc-pass').addEventListener('input', syncConfirmField);

// Typed blind, with no reset behind it: let people see what they typed.
$('enc-show').addEventListener('click', () => {
  const show = $('enc-pass').type === 'password';
  $('enc-pass').type = show ? 'text' : 'password';
  $('enc-pass2').type = show ? 'text' : 'password';
  $('enc-show').textContent = show ? T('opt_hide') : T('opt_show');
  $('enc-show').setAttribute('aria-pressed', String(show));
});

// GitHub and JSONBin hold the file themselves; without the lock they can
// read it. Said right where the switch is, not only up in step 1.
const LOCK_ADVICE = { gist: 'opt_lock_advice_gist', jsonbin: 'opt_lock_advice_jsonbin' };
function updateEncryptionUI() {
  const advice = serverLocked
    ? DEST('already_locked_on', currentProvider())
    : !savedPassphrase && LOCK_ADVICE[currentProvider()] && T(LOCK_ADVICE[currentProvider()]);
  $('enc-recommend').textContent = advice || '';
  $('enc-recommend').hidden = !advice;
  const on = !!($('enc-pass').value);
  $('enc-switch').checked = on || serverLocked;
  $('enc-state').textContent = on && !serverLocked ? T('opt_lock_is_on')
    : serverLocked ? T('opt_lock_type_other') : T('opt_lock_is_off');
  $('enc-body').hidden = false;
  // Nothing to turn off when it is already off — an always-visible "Turn the
  // lock off" next to a lock that is off reads as if something is wrong.
  $('enc-clear').hidden = !on;
}

$('enc-switch').addEventListener('change', async () => {
  if ($('enc-switch').checked) {
    // Nothing to turn on yet — show where to type it, and let Save do the work.
    $('enc-state').textContent = T('opt_lock_type_then_save');
    $('enc-pass').focus();
    return;
  }
  if (!$('enc-pass').value) { updateEncryptionUI(); return; }
  await turnEncryptionOff();
});

async function turnEncryptionOff() {
  if (!confirm(T('opt_lock_off_confirm'))) {
    updateEncryptionUI();
    return;
  }
  status('enc-status', T('opt_lock_turning_off'));
  try {
    await applyPassphrase('');
    savedPassphrase = '';
    $('enc-pass').value = '';
    syncConfirmField();
    status('enc-status', T('opt_lock_is_off_done'), 'ok');
    refreshBand();
  } catch (e) {
    if (e.lockRefused) showLockRefused('off');
    else status('enc-status', T('opt_error', e.message), 'bad');
  }
  updateEncryptionUI();
}

$('enc-save').addEventListener('click', async () => {
  const p = $('enc-pass').value;
  if (!p) { status('enc-status', T('opt_lock_type_first'), 'bad'); return; }
  // Not when joining a locked copy: the copy itself checks the password.
  if (p !== savedPassphrase && !serverLocked && p !== $('enc-pass2').value) {
    status('enc-status', $('enc-pass2').value
      ? T('opt_lock_mismatch')
      : T('opt_lock_type_twice'), 'bad');
    $('enc-pass2').focus();
    return;
  }
  status('enc-status', serverLocked ? T('opt_lock_checking') : T('opt_lock_saving'));
  try {
    const { joined } = await applyPassphrase(p);
    savedPassphrase = p;
    wrongTries = 0;
    serverLocked = false;
    syncConfirmField();
    status('enc-status', joined
      ? T('opt_lock_joined')
      : T('opt_lock_on_done'), 'ok');
    refreshBand();
  } catch (e) {
    if (e.lockRefused) showLockRefused('wrong');
    else status('enc-status', T('opt_error', e.message), 'bad');
  }
  updateEncryptionUI();
});
$('enc-clear').addEventListener('click', turnEncryptionOff);

// ---- the step-by-step setup guides ----------------------------------------
// GitHub and JSONBin both need an account and a key fetched from someone
// else's website, which is several screens of clicking that has to be
// described somewhere. A dialog keeps it one click away from the field it is
// about, instead of either a wall of text on the page or a link that sends
// people off to hunt through documentation.
const GUIDE_TITLES = {
  gist: 'opt_guide_title_gist',
  jsonbin: 'opt_guide_title_jsonbin',
  custom: 'opt_guide_title_custom',
};

function openGuide(provider) {
  document.querySelectorAll('.guide-sec').forEach((sec) => {
    sec.hidden = sec.dataset.guide !== provider;
  });
  $('guide-title').textContent = T(GUIDE_TITLES[provider] || 'opt_guide_title');
  const dlg = $('guideDialog');
  dlg.querySelector('.guide-body').scrollTop = 0;
  // showModal gives focus trapping and Escape-to-close for free; show() is the
  // fallback for anything that doesn't have the dialog element.
  if (typeof dlg.showModal === 'function') dlg.showModal();
  else dlg.setAttribute('open', '');
}
$('guide-open').addEventListener('click', () => openGuide(currentProvider()));
$('guide-close').addEventListener('click', () => {
  const dlg = $('guideDialog');
  if (typeof dlg.close === 'function') dlg.close();
  else dlg.removeAttribute('open');
});
// Clicking the backdrop closes it, the way every other dialog on the web does.
$('guideDialog').addEventListener('click', (e) => {
  if (e.target === $('guideDialog')) $('guideDialog').close();
});

// ---- self-hosting generator -----------------------------------------------
$('gen-regen').addEventListener('click', async () => {
  const t = SF.randomToken();
  $('gen-token').value = t;
  await SL.setConfig({ genToken: t });
  flash('gen-status', T('opt_gen_new_token'), 'ok');
});
$('gen-download').addEventListener('click', async () => {
  try {
    const token = $('gen-token').value.trim() || SF.randomToken();
    $('gen-token').value = token;
    await SL.setConfig({ genToken: token });
    const blob = SF.buildServerZip(token);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'tabbysync-server.zip';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    flash('gen-status', T('opt_gen_downloaded'), 'ok');
  } catch (e) { flash('gen-status', T('opt_gen_failed', e.message), 'bad'); }
});

// Already on the server (a second computer, a reinstall): skip making the
// file and go to the boxes. A code "Fill in my access code" put there would be
// this computer's new one, which the file on the server won't accept — clear
// it rather than leave it to fail later as "access code rejected".
$('gen-skip').addEventListener('click', () => {
  if ($('srv-token').value && $('srv-token').value === $('gen-token').value) $('srv-token').value = '';
  if (document.body.classList.contains('wizard-mode')) { $('wizardNext').click(); return; }
  $('serverFieldsCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('srv-url').focus({ preventScroll: true });
});

// Show the access code — mostly so it can be read off a computer that already
// works and typed into a new one.
$('srv-token-show').addEventListener('click', () => {
  const show = $('srv-token').type === 'password';
  $('srv-token').type = show ? 'text' : 'password';
  $('srv-token-show').textContent = show ? T('opt_hide') : T('opt_show');
  $('srv-token-show').setAttribute('aria-pressed', String(show));
});

$('gen-use').addEventListener('click', async () => {
  const t = $('gen-token').value.trim();
  if (!t) { flash('gen-status', T('opt_gen_first'), 'bad'); return; }
  $('srv-token').value = t;
  flash('gen-status', T('opt_gen_filled'), 'ok');
});

// ---------------------------------------------------------------------------
// Bookmarks card
// ---------------------------------------------------------------------------
async function saveBookmarks() {
  // parseInt(...) || 5 treated a deliberate "0" the same as "nothing typed",
  // silently saving 5 instead of clamping to the field's own min="1" — check
  // for NaN explicitly instead, then clamp. Write the clamped value back so
  // the field never shows something other than what's actually saved.
  const rawInterval = parseInt($('bm-interval').value, 10);
  const intervalMin = Math.max(1, isNaN(rawInterval) ? 5 : rawInterval);
  $('bm-interval').value = intervalMin;
  await SL.setConfig({ bookmarks: {
    enabled: $('bm-enable').checked,
    intervalMin,
    autoSync: $('bm-autosync').checked,
    deleteWins: $('bm-deletewins').checked,
    notifyErrors: $('bm-notify-errors').checked,
  } });
  updateCardsDisabled();
}
['bm-enable', 'bm-interval', 'bm-autosync', 'bm-deletewins', 'bm-notify-errors'].forEach((id) =>
  $(id).addEventListener('change', saveBookmarks));

async function bmSlug() {
  const n = ($('srv-name').value || '').trim() || (await SL.getConfig()).syncName;
  return slug(n);
}
async function bmSyncAfterImport() { try { await send({ type: 'syncNow' }); } catch { /* ignore */ } }

// ---------------------------------------------------------------------------
// Backups: one password, unless each kind of file gets its own
// ---------------------------------------------------------------------------
//
// Every save and restore below reads its own box — bm-backup-pass,
// tab-backup-pass, set-backup-pass — exactly as it always did. While "a
// different password for each" is off, those three are kept filled from the
// one shared box and stay out of sight; switched on, the shared box goes and
// the three appear, each starting from what the shared one held.
//
// The shared box is remembered the way the tab one always was (sl.tab.
// backupPass, which a settings backup only ever writes inside a locked file).
// The separate bookmark and settings ones never were, and still aren't.
const BACKUP_PASS_IDS = ['bm-backup-pass', 'tab-backup-pass', 'set-backup-pass'];

function syncBackupPassUI() {
  const separate = $('bk-separate').checked;
  $('bk-pass-row').hidden = separate;
  document.querySelectorAll('.sep-pass').forEach((row) => { row.hidden = !separate; });
  if (!separate) BACKUP_PASS_IDS.forEach((id) => { $(id).value = $('bk-pass').value; });
}
$('bk-pass').addEventListener('input', syncBackupPassUI);
$('bk-pass').addEventListener('change', () =>
  SL.setConfig({ tabs: { backupPass: $('bk-pass').value } }));
$('bk-separate').addEventListener('change', async () => {
  // Back to one password: the shared box (what was showing before the
  // switch went on) wins, and becomes the remembered one again.
  if (!$('bk-separate').checked) {
    syncBackupPassUI();
    await SL.setConfig({ tabs: { backupPass: $('bk-pass').value } });
    return;
  }
  syncBackupPassUI();
});

const LOCKED_NEEDS_PASS = T('opt_backup_locked_needs_pass');

// Save: a plain bookmarks file any browser can import, or — once a password is
// set — a locked one only TabbySync can open.
$('bm-save').addEventListener('click', async () => {
  const pass = $('bm-backup-pass').value;
  try {
    const model = await readLiveModel();
    if (pass) {
      const env = await encryptJSON(model, pass);
      download(`tabbysync-bookmarks-${await bmSlug()}-backup-${todayStamp()}.enc.json`, JSON.stringify(env), 'application/json');
      flash('bm-io-status', T('opt_bm_saved_locked'), 'ok');
    } else {
      download(`tabbysync-bookmarks-${await bmSlug()}-${todayStamp()}.html`, buildHtml(model), 'text/html');
      flash('bm-io-status', T('opt_bm_saved_html'), 'ok');
    }
  } catch (e) { status('bm-io-status', T('opt_backup_failed', e.message), 'bad'); }
});

// Restore: whichever kind of file it is. A browser's bookmarks export is
// HTML; TabbySync's own backups are JSON, locked or not.
$('bm-restore').addEventListener('click', async () => {
  const file = await pickFile($('bm-file'));
  if (!file) return;
  try {
    const text = (await file.text()).replace(/^﻿/, '');
    let roots;
    if (/^\s*</.test(text)) {
      roots = () => parseNetscape(text);
    } else {
      const payload = jsonOrNull(text);
      if (!payload || typeof payload !== 'object') {
        status('bm-io-status', T('opt_bm_not_backup'), 'bad');
        return;
      }
      const pass = $('bm-backup-pass').value;
      if (isEncrypted(payload) && !pass) { status('bm-io-status', LOCKED_NEEDS_PASS, 'bad'); return; }
      roots = async () => {
        const model = isEncrypted(payload) ? await decryptJSON(payload, pass) : payload;
        return model.children || model;
      };
    }
    if (!confirm(T('opt_bm_restore_confirm', file.name))) return;
    status('bm-io-status', T('opt_restoring'));
    const added = await importTopLevel(await roots());
    await bmSyncAfterImport();
    flash('bm-io-status', TN('opt_bm_restored', added), 'ok');
  } catch (e) { status('bm-io-status', T('opt_restore_failed', e.message || e), 'bad'); }
});

// ---------------------------------------------------------------------------
// Tabs card (uses the global TabbySync)
// ---------------------------------------------------------------------------
const TabbySync = self.TabbySync;

async function saveTabs() {
  // Same NaN-vs-0 fix as saveBookmarks, plus a floor these fields never had:
  // parseInt("-5") is a real (negative) number, not NaN, so `|| 0` let it
  // straight through. Clamp to each field's own min, and write the clamped
  // value back so the field never shows something other than what's saved.
  const rawInterval = parseInt($('tab-interval').value, 10);
  const intervalMin = Math.max(0, isNaN(rawInterval) ? 0 : rawInterval);
  $('tab-interval').value = intervalMin;
  const rawStashWarn = parseInt($('tab-stash-warn').value, 10);
  const stashWarnAt = Math.max(0, isNaN(rawStashWarn) ? 0 : rawStashWarn);
  $('tab-stash-warn').value = stashWarnAt;
  const rawTrashDays = parseInt($('tab-trash-days').value, 10);
  const trashDays = Math.max(1, isNaN(rawTrashDays) ? 30 : rawTrashDays);
  $('tab-trash-days').value = trashDays;

  await SL.setConfig({ tabs: {
    enabled: $('tab-enable').checked,
    intervalMin,
    dedupe: $('tab-dedupe').value,
    restoreAsGroup: $('tab-restore-group').checked,
    removeOnRestore: $('tab-remove-restore').checked,
    pinList: $('tab-pin-list').checked,
    notifyErrors: $('tab-notify-errors').checked,
    blocklist: $('tab-blocklist').value,
    stashWarnAt,
    trashDays,
  } });
  updateCardsDisabled();
  await send({ type: 'tabbysync-reschedule' });
}
['tab-enable', 'tab-interval', 'tab-dedupe', 'tab-restore-group',
 'tab-remove-restore', 'tab-pin-list', 'tab-notify-errors', 'tab-blocklist',
 'tab-stash-warn', 'tab-trash-days'].forEach((id) =>
  $(id).addEventListener('change', saveTabs));
$('tab-backup-pass').addEventListener('change', () =>
  SL.setConfig({ tabs: { backupPass: $('tab-backup-pass').value } }));

$('tab-dedupe-now').addEventListener('click', async () => {
  try {
    const state = await TabbySync.getState();
    let before = 0; state.groups.forEach((g) => before += g.tabs.length);
    TabbySync.removeDuplicates(state);
    let after = 0; state.groups.forEach((g) => after += g.tabs.length);
    await TabbySync.saveState(state);
    const removed = before - after;
    flash('tab-dedupe-status', removed
      ? TN('opt_dupes_removed', removed)
      : T('opt_no_dupes'), 'ok');
  } catch (e) { status('tab-dedupe-status', T('opt_error', e.message), 'bad'); }
});

// Save: locked when there is a password, plain otherwise — the same rule as
// bookmarks above. Restore takes either, plus a plain list of addresses.
$('tab-save').addEventListener('click', async () => {
  try {
    const [settings, state] = await Promise.all([TabbySync.getSettings(), TabbySync.getState()]);
    const name = TabbySync.slugify(settings.syncKey) || 'list';
    const plaintext = TabbySync.exportJSON(settings, state);
    const pass = $('tab-backup-pass').value;
    if (pass) {
      const env = await TabbySync.encryptString(pass, plaintext);
      download(`tabbysync-tabs-${name}-backup-${todayStamp()}.enc.json`, JSON.stringify(env, null, 2), 'application/json');
      flash('tab-io-status', T('opt_tab_saved_locked'), 'ok');
    } else {
      download(`tabbysync-tabs-${name}-${todayStamp()}.json`, plaintext, 'application/json');
      flash('tab-io-status', T('opt_tab_saved'), 'ok');
    }
  } catch (e) { status('tab-io-status', T('opt_backup_failed', e.message), 'bad'); }
});

$('tab-restore').addEventListener('click', () => $('tab-file').click());
$('tab-file').addEventListener('change', async () => {
  const file = $('tab-file').files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const pass = $('tab-backup-pass').value;
    if (!pass && TabbySync.isEncrypted(jsonOrNull(text))) {
      status('tab-io-status', LOCKED_NEEDS_PASS, 'bad');
    } else {
      const state = await TabbySync.getState();
      const res = await TabbySync.importBackupMerge(state, text, pass);
      await TabbySync.saveState(state);
      flash('tab-io-status',
        TN('opt_tab_restored_links', res.added) + ' ' + TN('popup_in_n_lists', res.groups) +
        (res.skipped ? ' · ' + TN('opt_tab_restored_skipped', res.skipped) : '') + '.', 'ok');
    }
  } catch (e) { status('tab-io-status', T('opt_restore_failed', e.message), 'bad'); }
  $('tab-file').value = '';
});

// ---------------------------------------------------------------------------
// Danger zone — delete synced data
// ---------------------------------------------------------------------------
const DANGER_LABELS = { custom: 'Self-Hosted', gist: 'GitHub Gist', jsonbin: 'JSONBin.io' };
const dangerButtons = () => [$('danger-custom'), $('danger-gist'), $('danger-jsonbin'), $('danger-wipe-all')];

// Buttons stay disabled until the exact phrase is typed — a stray click on
// this section can't do anything by itself. Each button still confirms
// again before actually deleting anything.
$('danger-unlock').addEventListener('input', () => {
  const unlocked = $('danger-unlock').value.trim().toUpperCase() === 'DELETE';
  dangerButtons().forEach((b) => { b.disabled = !unlocked; });
});
function relockDanger() {
  $('danger-unlock').value = '';
  dangerButtons().forEach((b) => { b.disabled = true; });
}

// Clears what THIS provider has saved locally (credentials + any
// auto-created gist/bin IDs), without touching any other provider's saved
// values or which sync method is currently selected.
async function clearProviderLocal(providerId) {
  const patch = { routeProvider: providerId, token: '', syncName: '', passphrase: '' };
  if (providerId === 'gist') patch.gistId = '';
  if (providerId === 'jsonbin') { patch.jsonbinTabsId = ''; patch.jsonbinBookmarksId = ''; patch.profileLabel = ''; }
  if (providerId === 'custom') patch.serverUrl = '';
  await SL.setConfig(patch);
}

// Puts back exactly what clearProviderLocal cleared, from a config snapshot
// taken beforehand — used when the remote delete itself fails, so a failed
// attempt doesn't leave a still-working provider looking disconnected.
async function restoreProviderLocal(providerId, cfg) {
  const patch = { routeProvider: providerId };
  if (providerId === 'custom') {
    Object.assign(patch, { serverUrl: cfg.serverUrl, token: cfg.customToken, syncName: cfg.customSyncName, passphrase: cfg.customPassphrase });
  } else if (providerId === 'gist') {
    Object.assign(patch, { token: cfg.gistToken, syncName: cfg.gistSyncName, passphrase: cfg.gistPassphrase, gistId: cfg.gistId });
  } else if (providerId === 'jsonbin') {
    Object.assign(patch, {
      token: cfg.jsonbinToken, passphrase: cfg.jsonbinPassphrase,
      jsonbinTabsId: cfg.jsonbinTabsId, jsonbinBookmarksId: cfg.jsonbinBookmarksId, profileLabel: cfg.profileLabel,
    });
  }
  await SL.setConfig(patch);
}

async function deleteOneProvider(providerId) {
  const label = DANGER_LABELS[providerId];
  const sure = confirm(T('opt_danger_one_confirm', label));
  if (!sure) return;
  status('danger-status', T('opt_danger_deleting', label));
  const cfg = await SL.getConfig();
  try {
    // Clear local credentials FIRST, before the remote delete even starts.
    // A remote delete is a real network round-trip — if this provider is
    // also the one actively syncing and a background sync (periodic timer,
    // a bookmark edit, a focus switch) fires while the delete is still in
    // flight, it would otherwise run with still-valid credentials against a
    // remote that's mid-delete: it can read that back as "the data was
    // deleted elsewhere" and propagate that deletion onto your ACTUAL
    // local bookmarks, then push the emptied result back up. Clearing
    // first makes this provider read as unconfigured immediately, so any
    // sync attempt during the window below safely does nothing instead.
    await clearProviderLocal(providerId);
    const had = await SP.deleteProviderData(cfg, providerId);
    await load();
    status('danger-status', had
      ? T('opt_danger_deleted', label)
      : T('opt_danger_nothing', label), 'ok');
  } catch (e) {
    // The delete failed — put back what we cleared so a failed attempt
    // doesn't silently disconnect you from a provider that's still fine.
    await restoreProviderLocal(providerId, cfg);
    await load();
    status('danger-status', T('opt_danger_failed', e.message), 'bad');
  } finally {
    relockDanger();
  }
}
$('danger-custom').addEventListener('click', () => deleteOneProvider('custom'));
$('danger-gist').addEventListener('click', () => deleteOneProvider('gist'));
$('danger-jsonbin').addEventListener('click', () => deleteOneProvider('jsonbin'));

$('danger-wipe-all').addEventListener('click', async () => {
  const sure1 = confirm(T('opt_wipe_confirm'));
  if (!sure1) return;
  // The single most destructive action in the app gets one more, more
  // deliberate confirmation on top of the usual one.
  const sure2 = confirm(T('opt_wipe_confirm_2'));
  if (!sure2) { relockDanger(); return; }

  const cfg = await SL.getConfig();
  // Clear local storage FIRST, before attempting any remote deletes — a
  // remote delete is a real network round-trip per provider, and while
  // credentials are still valid locally a background sync could race one
  // of them: read a remote that's mid-delete as "deleted elsewhere", and
  // propagate that onto your ACTUAL local bookmarks (then push the emptied
  // result back up). Clearing first means every provider reads as
  // unconfigured immediately, so nothing can sync during the window below.
  status('danger-wipe-status', T('opt_wipe_clearing'));
  await chrome.storage.local.clear();

  status('danger-wipe-status', T('opt_wipe_deleting'));
  const order = ['custom', 'gist', 'jsonbin'];
  const results = await Promise.allSettled(order.map((p) => SP.deleteProviderData(cfg, p)));
  const failures = results
    .map((r, i) => ({ r, name: DANGER_LABELS[order[i]] }))
    .filter((x) => x.r.status === 'rejected');

  if (failures.length) {
    alert(
      T('opt_wipe_partial_alert') + '\n\n' +
      failures.map((f) => `• ${f.name}: ${f.r.reason && f.r.reason.message ? f.r.reason.message : f.r.reason}`).join('\n')
    );
  }
  status('danger-wipe-status', failures.length
    ? T('opt_wipe_partial')
    : T('opt_wipe_done'), failures.length ? 'bad' : 'ok');
  setTimeout(() => location.reload(), 1200);
});

// ---------------------------------------------------------------------------
// Settings, as a file
// ---------------------------------------------------------------------------
//
// The rule lives in shared/settings-backup.js and is enforced there, not here:
// a backup either carries no credentials, or it is encrypted. This code only
// collects a passphrase and moves bytes — if it tried to decide the policy,
// there would be two places to get it wrong.

/** Every key this extension owns, so the export sees the whole picture. */
function allStorageKeys() {
  return Object.values(SL.KEYS);
}

async function settingsExport(includeSecrets) {
  const pass = $('set-backup-pass').value;
  if (includeSecrets && pass.length < MIN_PASSPHRASE_LENGTH) {
    status('set-io-status',
      T('opt_set_pass_too_short', MIN_PASSPHRASE_LENGTH), 'bad');
    return;
  }
  try {
    const stored = await chrome.storage.local.get(allStorageKeys());
    const payload = buildSettingsBackup({
      stored,
      includeSecrets,
      appVersion: chrome.runtime.getManifest().version,
    });
    const text = await serializeSettingsBackup(payload, includeSecrets ? pass : '');
    const suffix = includeSecrets ? 'full' : 'settings';
    download(`tabbysync-${suffix}-${todayStamp()}.json`, text, 'application/json');
    flash('set-io-status', includeSecrets
      ? T('opt_set_saved_full')
      : T('opt_set_saved_plain'), 'ok');
  } catch (e) {
    status('set-io-status', e.message, 'bad');
  }
}
$('set-exp').addEventListener('click', () => settingsExport(false));
$('set-exp-enc').addEventListener('click', () => settingsExport(true));

// Shared by the full backup card's own restore button and the step-1 "already
// set up elsewhere" shortcut (see quickRestoreDetails in options.html) — same
// file format, same confirm-before-overwrite rule, just a different passphrase
// box and status line to read from and write to.
async function restoreSettingsFile(file, passInputId, statusId) {
  if (!file) return;
  try {
    const text = await file.text();
    let payload;
    try {
      payload = await parseSettingsBackup(text, $(passInputId).value);
    } catch (e) {
      // Say which of the two it is. "Import failed" for a locked file that
      // just needs its passphrase typed in the box above is not an answer.
      if (e.code === 'PASSPHRASE_REQUIRED') {
        status(statusId, T('opt_set_needs_pass'), 'bad');
        return;
      }
      if (e.code === 'BAD_PASSPHRASE') {
        status(statusId, T('opt_set_bad_pass'), 'bad');
        return;
      }
      throw e;
    }

    // A backup is a file someone can be handed, so its destination gets the
    // same rule Save applies: no plain-http server, which would receive the
    // access code in the clear on every request.
    const incomingUrl = payload.settings['sl.serverUrl'];
    if (incomingUrl) {
      const problem = serverUrlProblem(incomingUrl);
      if (problem) {
        status(statusId, T('opt_set_cant_restore', problem), 'bad');
        return;
      }
    }
    const current = await chrome.storage.local.get(['sl.serverUrl', 'sl.token']);
    const dropsCode = accessCodeDroppedBy(payload, current);

    // Nothing has been written yet. Say what is about to change, and what will
    // still need typing afterwards, BEFORE overwriting a working setup.
    const s = summarizeSettingsBackup(payload);
    const when = s.createdAt ? new Date(s.createdAt).toLocaleString(LOCALE) : T('opt_set_unknown_date');
    const missing = s.omittedSecrets.length
      ? '\n\n' + T('opt_set_no_credentials') + ' ' +
        (dropsCode ? T('opt_set_lock_kept') : T('opt_set_kept_not_blanked'))
      : '\n\n' + T('opt_set_has_credentials');
    const ok = confirm(
      TN(s.appVersion ? 'opt_set_restore_confirm_ver' : 'opt_set_restore_confirm', s.settingCount,
        [s.settingCount, when, s.appVersion]) +
      (s.serverUrl ? '\n\n' + T('opt_set_destination', s.serverUrl) : '') +
      (s.syncName ? '\n' + T('opt_set_sync_name', s.syncName) : '') +
      '\n\n' + T('opt_set_replaces') + missing +
      (dropsCode ? '\n\n' + T('opt_set_drops_code') : ''));
    if (!ok) { status(statusId, T('opt_nothing_changed'), ''); return; }

    await chrome.storage.local.set(settingsToApply(payload, current));
    flash(statusId, T('opt_set_restored'), 'ok');
    setTimeout(() => location.reload(), 1200);
  } catch (e) {
    status(statusId, T('opt_restore_failed', e.message), 'bad');
  }
}

$('set-imp').addEventListener('click', () => $('set-file').click());
$('set-file').addEventListener('change', () => {
  const file = $('set-file').files[0];
  $('set-file').value = '';
  restoreSettingsFile(file, 'set-backup-pass', 'set-io-status');
});

$('qr-restore').addEventListener('click', () => $('qr-file').click());
$('qr-file').addEventListener('change', () => {
  const file = $('qr-file').files[0];
  $('qr-file').value = '';
  restoreSettingsFile(file, 'qr-pass', 'qr-status');
});

// ---- the Windows desktop app -------------------------------------------------
//
// Mentioned twice on this page, on Windows only: a compact label + download
// button in the header, and the fuller pitch card right under the status
// band (see the second IIFE and its comment in options.html) — seen before
// step 1, without being a step itself.
//
// Copy and URL come from shared/desktop-app.js, which the popup and the
// saved-tabs page also read — one pitch, no drift between the two mentions.
(function () {
  const app = self.TabbySyncDesktopApp;
  if (!app || !app.isWindows()) return;
  const text = document.getElementById('desktop-link-text');
  text.textContent = '🖥️ ' + app.NAME;
  text.title = app.TAGLINE;
  document.getElementById('desktop-link-btn').addEventListener('click', () => app.open());
  document.getElementById('desktop-link').hidden = false;
})();

(function () {
  const app = self.TabbySyncDesktopApp;
  if (!app || !app.isWindows()) return;
  document.getElementById('desktopName').textContent = app.NAME;
  document.getElementById('desktopPitch').textContent = app.PITCH;
  document.getElementById('desktopWhich').textContent = app.WHICH_RELEASE;
  document.getElementById('desktopCard').hidden = false;
  document.getElementById('desktopBtn').addEventListener('click', () => app.open());
})();

// ---- guided setup (wizard mode) --------------------------------------------
//
// The popup's "Walk me through it" button (its "Set up manually" button just
// opens this same page with no flag). Deliberately NOT a second settings
// flow: every field, every save/validate/test call below is the exact same
// one the normal page uses — #srv-save, #enc-save, the provider <select> —
// this only decides which single step-card is visible and drives it via a
// Back/Next bar instead of a scrollbar. Two places that both know how to
// save a provider is how they quietly disagree later; one page that can be
// looked at two ways does not have that problem.
// Where guided setup is up to, kept in THIS tab's sessionStorage: a refresh
// resumes the same step instead of dropping to the plain settings page (the
// address bar no longer says ?wizard=1 — see below), and closing the tab or
// clicking Finish forgets it. Never in chrome.storage: it isn't a setting,
// and another tab of this page shouldn't open in the middle of a walk-through.
const WIZARD_KEY = 'tabbysync.wizard';
function wizardSaved() {
  try { return JSON.parse(sessionStorage.getItem(WIZARD_KEY) || 'null'); } catch { return null; }
}
function wizardRemember(state) {
  try {
    if (state) sessionStorage.setItem(WIZARD_KEY, JSON.stringify(state));
    else sessionStorage.removeItem(WIZARD_KEY);
  } catch { /* storage blocked: a refresh just won't resume */ }
}

function initWizard() {
  const resume = wizardSaved();
  if (new URLSearchParams(location.search).get('wizard') !== '1' && !resume) return;
  // ?wizard=1 has done its job (picked this branch); drop it from the visible
  // URL now so this tab settles back to the same address chrome.runtime.
  // openOptionsPage() opens. Otherwise this tab's URL never matches a plain
  // "options.html" tab — Save Tabs treats them as two different pages, so
  // dedup ("don't save it twice") and "Clean up duplicates" never catch it.
  // The session state above is what carries guided setup across a refresh.
  history.replaceState(null, '', location.pathname);

  // Asked first, and only when nothing is set up yet: re-running the guide on
  // a working setup shouldn't start by second-guessing where it syncs.
  const QUESTION = 'hostQuestionCard';
  // Decided once per walk-through: saving the connection halfway through
  // mustn't make a refresh drop the question and renumber every step.
  const askHosting = resume ? !!resume.askHosting : !SP.isConfigured({ ...lastConfig, baseUrl: lastConfig.serverUrl });
  let suggestLock = !!(resume && resume.suggestLock);
  // Outside the sections, so options.css's wizard rules don't reach them —
  // out of the way until Finish. Everything in the sections that isn't a step
  // (.wiz-step) is hidden by options.css for as long as body.wizard-mode is on.
  const SIDELINED_IDS = ['statusBand', 'brakeCard'];
  // The "what to sync" step borrows the Bookmarks and Tabs switch cards from
  // their own sections, and Finish puts them back where they came from.
  const ENGINE_CARDS = ['bmCard', 'tabCard'].map((id) => ({ el: $(id), parent: $(id).parentNode, next: $(id).nextSibling }));
  const priorHidden = {};
  let stepIndex = 0;

  // selfhostCard is only relevant for the "My own website" provider — but its
  // own .hidden can't be read here to find that out, because render() below
  // reuses that same attribute on every step card to mean "not the one
  // currently shown", which isn't the same question. currentProvider() is
  // the one fact updateProviderUI() itself decides selfhostCard's relevance
  // from, so read that instead of the attribute it happens to also set.
  function visibleSteps() {
    return (askHosting ? [QUESTION] : [])
      .concat(STEP_IDS.filter((id) => id !== 'selfhostCard' || currentProvider() === 'custom'));
  }

  /** Resolves true/false once #<statusId> picks up the 'ok' or 'bad' class
   *  status() sets — i.e. once the real save handler has actually finished. */
  function waitForOutcome(statusId, timeoutMs) {
    return new Promise((resolve) => {
      const el = $(statusId);
      let done = false;
      const finish = (ok) => { if (done) return; done = true; obs.disconnect(); resolve(ok); };
      const obs = new MutationObserver(() => {
        if (el.classList.contains('ok')) finish(true);
        else if (el.classList.contains('bad')) finish(false);
      });
      obs.observe(el, { attributes: true, attributeFilter: ['class'] });
      setTimeout(() => finish(false), timeoutMs || 15000);
    });
  }

  /** Fills #confettiBurst with a few dozen falling pieces, each with its own
   *  randomized position/color/drift/spin/timing, then empties it back out
   *  once they've all finished falling — nothing sticks around in the DOM. */
  function launchConfetti() {
    const host = $('confettiBurst');
    const colors = ['var(--bm)', 'var(--tab)', 'var(--gold)', 'var(--host)', 'var(--ok)'];
    const frag = document.createDocumentFragment();
    const count = 110;
    for (let i = 0; i < count; i++) {
      const el = document.createElement('span');
      el.className = 'confetti-piece';
      const w = 6 + Math.random() * 7;
      el.style.left = Math.random() * 100 + '%';
      el.style.width = w + 'px';
      el.style.height = (w * (0.4 + Math.random() * 0.7)) + 'px';
      el.style.background = colors[i % colors.length];
      el.style.setProperty('--dx', Math.round(Math.random() * 160 - 80) + 'px');
      el.style.setProperty('--rot', Math.round(Math.random() * 720 - 360) + 'deg');
      const duration = 2.4 + Math.random() * 1.8;
      el.style.animationDuration = duration + 's';
      el.style.animationDelay = (Math.random() * 0.6) + 's';
      frag.appendChild(el);
    }
    host.appendChild(frag);
    // Longest possible piece is duration(4.2s) + delay(0.6s); clear well
    // after that rather than timing it exactly, so a slow tab never leaves
    // a piece frozen mid-fall.
    setTimeout(() => { host.textContent = ''; }, 5500);
  }

  function remember(step) {
    wizardRemember({ step, askHosting, suggestLock, provider: currentProvider() });
  }

  function render() {
    const steps = visibleSteps();
    if (stepIndex >= steps.length) stepIndex = steps.length - 1;
    remember(steps[stepIndex]);
    [QUESTION, ...STEP_IDS].forEach((id) => { $(id).hidden = true; });
    $(steps[stepIndex]).hidden = false;
    $('wizardDoneCard').hidden = true;
    $('wizardNav').hidden = false;
    $('wizardBack').hidden = stepIndex === 0;
    // The question is answered by its own two buttons; a Next there would
    // skip it without an answer.
    $('wizardNext').hidden = steps[stepIndex] === QUESTION;
    // Set here rather than when the question is answered: saving the
    // connection in between redraws the lock card from storage.
    if (steps[stepIndex] === 'encCard' && suggestLock && !savedPassphrase && !$('enc-pass').value) {
      $('enc-switch').checked = true;
      $('enc-state').textContent = T('opt_lock_type_then_save');
    }
    $('wizardNext').textContent = stepIndex === steps.length - 1 ? T('opt_wiz_finish') : T('opt_wiz_next');
    $('wizardStepLabel').textContent = T('opt_wiz_step', [stepIndex + 1, steps.length]);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function showDone(again) {
    [QUESTION, ...STEP_IDS].forEach((id) => { $(id).hidden = true; });
    $('wizardDoneCard').hidden = false;
    $('wizardNav').hidden = true;
    window.scrollTo({ top: 0, behavior: 'instant' });
    remember('done');
    if (!again) launchConfetti(); // once, not on every refresh
  }

  async function goNext() {
    const id = visibleSteps()[stepIndex];
    if (id === 'serverFieldsCard') {
      $('srv-save').click();
      if (!await waitForOutcome('srv-status')) return; // error is already shown in place
      await lockCheck; // so the lock step opens already knowing if the server copy is locked
    } else if (id === 'encCard' && $('enc-switch').checked && $('enc-pass').value && $('enc-clear').hidden) {
      // A password was typed and the switch is on, but nothing turned it into
      // the saved lock yet (enc-clear only unhides once one is) — save it
      // rather than silently dropping it when the step changes.
      $('enc-save').click();
      if (!await waitForOutcome('enc-status')) return;
    } else if (id === 'encCard' && serverLocked) {
      // Allowed, but this computer won't sync a thing until it has the password.
      if (!confirm(T('opt_wiz_skip_locked'))) return;
    } else if (id === 'encCard' && !savedPassphrase && LOCK_ADVICE[currentProvider()]) {
      // Skipping is allowed — it's their data — but not by accident on a
      // destination that can read everything without it.
      if (!confirm(T(currentProvider() === 'gist' ? 'opt_wiz_skip_lock_gist' : 'opt_wiz_skip_lock_jsonbin'))) return;
    }
    if (stepIndex >= visibleSteps().length - 1) { showDone(); return; }
    stepIndex++;
    render();
  }

  function goBack() {
    if (stepIndex === 0) return;
    stepIndex--;
    render();
  }

  $('wizardNext').addEventListener('click', goNext);
  $('wizardBack').addEventListener('click', goBack);

  // "Yes" starts on My own website; "No / not sure" on GitHub, with the lock
  // switch already on when they reach it. Either can still be changed on the
  // next screen — this only picks the starting point.
  function answerHosting(provider) {
    document.querySelector(`#providerChoices .choice[data-provider="${provider}"]`).click();
    suggestLock = provider !== 'custom';
    stepIndex = visibleSteps().indexOf('serverCard');
    render();
  }
  $('hostYes').addEventListener('click', () => answerHosting('custom'));
  $('hostNo').addEventListener('click', () => answerHosting('gist'));
  $('wizardFinish').addEventListener('click', () => {
    SIDELINED_IDS.forEach((id) => { $(id).hidden = priorHidden[id]; });
    STEP_IDS.forEach((id) => { $(id).hidden = false; });
    $('selfhostCard').hidden = currentProvider() !== 'custom';
    ENGINE_CARDS.forEach((c) => c.parent.insertBefore(c.el, c.next));
    $(QUESTION).hidden = true;
    $('wizardNext').hidden = false;
    $('wizardDoneCard').hidden = true;
    $('wizardNav').hidden = true;
    document.body.classList.remove('wizard-mode');
    wizardRemember(null);
    showSection('sync');
    // The band was last drawn at page load, before any step was saved, and
    // nothing in between repainted it while it sat hidden — without this it
    // would surface reading "Not set up yet" right under a page that just
    // finished setting it up.
    refreshBand();
  });
  $('wizardSaveBackup').addEventListener('click', () => {
    // Backups is hidden for as long as guided setup is on — Finish is what
    // turns it off, so run that first rather than duplicating its logic here.
    $('wizardFinish').click();
    goSection('backups');
    $($('bk-separate').checked ? 'set-backup-pass' : 'bk-pass').focus();
  });
  // Switching providers can add or drop step 2 — re-render so "Step X of N"
  // and Back/Next still match what's actually left to click through.
  $('sync-provider').addEventListener('change', () => { if (!$('wizardNav').hidden) render(); });

  document.body.classList.add('wizard-mode');
  SIDELINED_IDS.forEach((id) => { const el = $(id); priorHidden[id] = el.hidden; el.hidden = true; });
  ENGINE_CARDS.forEach((c) => $('whatSlot').appendChild(c.el));
  if (resume) {
    // Back where this tab was. A destination picked but not saved yet only
    // lived in the page, so pick it again before the steps are counted.
    if (resume.provider && resume.provider !== currentProvider() && SP.PROVIDERS[resume.provider]) {
      document.querySelector(`#providerChoices .choice[data-provider="${resume.provider}"]`).click();
    }
    if (resume.step === 'done') { showDone(true); return; }
    stepIndex = Math.max(0, visibleSteps().indexOf(resume.step));
  }
  render();
}

// ---- the keyboard shortcut, as this browser has it --------------------------
// The one really set (it can be changed or removed), and where THIS browser
// lets you change it — chrome://extensions/shortcuts doesn't exist in Firefox.
(async () => {
  const H = self.TabbySyncBrowserHelp;
  $('shortcut-place').textContent = H.shortcutsPlace();
  const keys = await H.saveAllShortcut();
  const now = $('shortcut-now');
  now.textContent = '';
  if (keys) {
    const k = document.createElement('span');
    H.renderKeys(k, keys);
    now.append(...withParts('opt_shortcut_saves_all', k));
  } else {
    now.textContent = T('opt_shortcut_none');
  }
})();

// ---- first install: where the icon went -----------------------------------
// background.js opens this page with welcome=1 on a fresh install. Read here,
// before initWizard() clears the query string.
// Kept for this tab until "Done", so a refresh doesn't lose it either.
const WELCOME_KEY = 'tabbysync.welcome';
let welcome = new URLSearchParams(location.search).get('welcome') === '1';
try {
  if (welcome) sessionStorage.setItem(WELCOME_KEY, '1');
  else welcome = sessionStorage.getItem(WELCOME_KEY) === '1';
} catch { /* storage blocked: shown on the first load only */ }
if (welcome) {
  $('pinTipSteps').textContent = self.TabbySyncBrowserHelp.pinSteps() +
    ' ' + T('opt_pin_then');
  $('pinTipCard').hidden = false;
  $('pinTipDone').addEventListener('click', () => {
    $('pinTipCard').hidden = true;
    try { sessionStorage.removeItem(WELCOME_KEY); } catch { /* nothing to forget */ }
  });
}

load().then(initWizard);
