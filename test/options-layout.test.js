// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// The settings page as sections: a list on the left, one section at a time on
// the right. Tidying it up was not allowed to cost a single option, so the
// first test is the list of every setting the page had before. The browser
// side (guided setup, backups, Check it works) is scripts/e2e-options.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
// The markup's translation keys (data-i18n…) aren't part of the layout under test.
const html = read('options.html').replace(/ data-i18n(?:-[a-z-]+)?="[^"]*"/g, '');
const js = read('options.js');

const ids = new Set([...html.matchAll(/\bid="([\w-]+)"/g)].map((m) => m[1]));

test('every setting the page had is still on it', () => {
  const settings = [
    // where it syncs, and the lock
    'sync-provider', 'srv-url', 'srv-token', 'srv-name', 'srv-profile-label', 'srv-save', 'srv-test',
    'gen-download', 'gen-use', 'gen-token', 'gen-regen', 'qr-pass', 'qr-restore',
    'enc-switch', 'enc-pass', 'enc-pass2', 'enc-show', 'enc-save', 'enc-clear',
    // bookmarks
    'bm-enable', 'bm-interval', 'bm-autosync', 'bm-deletewins', 'bm-notify-errors',
    // tabs
    'tab-enable', 'tab-interval', 'tab-dedupe', 'tab-dedupe-now', 'tab-notify-errors', 'tab-blocklist',
    'tab-stash-warn', 'tab-restore-group', 'tab-remove-restore', 'tab-pin-list', 'tab-trash-days',
    // backups
    'bm-backup-pass', 'tab-backup-pass', 'set-backup-pass', 'set-exp', 'set-exp-enc', 'set-imp',
    // advanced
    'danger-unlock', 'danger-custom', 'danger-gist', 'danger-jsonbin', 'danger-wipe-all',
    // the keyboard shortcut, as the browser has it
    'shortcut-now', 'shortcut-place',
  ];
  const missing = settings.filter((id) => !ids.has(id));
  assert.deepEqual(missing, [], 'settings that disappeared from the page');
});

test('the section list and the sections match, both ways', () => {
  const links = [...html.matchAll(/data-sec-link="(\w+)"/g)].map((m) => m[1]);
  const secs = [...html.matchAll(/<section class="sec" data-sec="(\w+)" id="sec-\1"/g)].map((m) => m[1]);
  assert.deepEqual(links, secs);
  const list = js.match(/const SECTIONS = \[([^\]]+)\]/)[1].match(/'(\w+)'/g).map((s) => s.slice(1, -1));
  assert.deepEqual(list, secs);
  // Only the first is shown before options.js has run.
  for (const s of secs.slice(1)) assert.match(html, new RegExp(`data-sec="${s}" id="sec-${s}" hidden>`));
  assert.doesNotMatch(html, /data-sec="sync" id="sec-sync" hidden/);
});

test('every checkbox is a switch', () => {
  const boxes = [...html.matchAll(/<input type="checkbox" id="([\w-]+)"/g)].map((m) => m[1]);
  assert.ok(boxes.length >= 11);
  for (const id of boxes) {
    assert.match(html, new RegExp(`<label class="sw"[^>]*>\\s*<input type="checkbox" id="${id}"[^>]*><span class="track"></span>`),
      `#${id} is a bare checkbox`);
  }
});

test('one Save and one Restore per kind of backup, plain or locked by the password', () => {
  for (const gone of ['bm-exp-html', 'bm-imp-html', 'bm-exp-enc', 'bm-imp-enc', 'tab-exp', 'tab-imp', 'tab-exp-enc', 'tab-imp-enc']) {
    assert.ok(!ids.has(gone), `#${gone} is back`);
  }
  for (const id of ['bm-save', 'bm-restore', 'tab-save', 'tab-restore', 'bm-file', 'tab-file']) assert.ok(ids.has(id), id);
  // Locked exactly when there is a password; restore reads the file, not a button choice.
  assert.match(js, /\$\('bm-save'\)[\s\S]*?const pass = \$\('bm-backup-pass'\)\.value;[\s\S]*?if \(pass\) \{\s*const env = await encryptJSON/);
  assert.match(js, /if \(\/\^\\s\*<\/\.test\(text\)\) \{\s*roots = \(\) => parseNetscape\(text\);/);
  assert.match(js, /if \(isEncrypted\(payload\) && !pass\) \{ status\('bm-io-status', LOCKED_NEEDS_PASS/);
  assert.match(js, /if \(!pass && TabbySync\.isEncrypted\(jsonOrNull\(text\)\)\) \{\s*status\('tab-io-status', LOCKED_NEEDS_PASS/);
});

test('one backup password for all three kinds, unless each gets its own', () => {
  assert.match(js, /const BACKUP_PASS_IDS = \['bm-backup-pass', 'tab-backup-pass', 'set-backup-pass'\];/);
  assert.match(js, /if \(!separate\) BACKUP_PASS_IDS\.forEach\(\(id\) => \{ \$\(id\)\.value = \$\('bk-pass'\)\.value; \}\);/);
  // Remembered where the tab one always was — a key the settings backup only
  // ever writes into a locked file.
  assert.match(js, /\$\('bk-pass'\)\.addEventListener\('change', \(\) =>\s*SL\.setConfig\(\{ tabs: \{ backupPass: \$\('bk-pass'\)\.value \} \}\)\);/);
  assert.match(read('shared/settings-backup.js'), /'sl\.tab\.backupPass',/);
  assert.equal((html.match(/class="opt-row sep-pass" hidden>/g) || []).length, 3);
  // The full backup still refuses a short password.
  assert.match(js, /if \(includeSecrets && pass\.length < MIN_PASSPHRASE_LENGTH\)/);
});

test('guided setup steps through the same cards, and only those', () => {
  const steps = js.match(/const STEP_IDS = \[([^\]]+)\]/)[1].match(/'(\w+)'/g).map((s) => s.slice(1, -1));
  assert.deepEqual(steps, ['serverCard', 'selfhostCard', 'serverFieldsCard', 'encCard', 'whatCard']);
  for (const id of [...steps, 'hostQuestionCard', 'changeDest']) {
    assert.match(html, new RegExp(`class="[^"]*\\bwiz-step\\b[^"]*" id="${id}"`), `#${id} is not a step`);
  }
  for (const id of ['syncSummary', 'desktopCard', 'bmOpts', 'tabOpts', 'dangerCard']) {
    assert.doesNotMatch(html, new RegExp(`class="[^"]*\\bwiz-step\\b[^"]*" id="${id}"`), `#${id} would show in guided setup`);
  }
  const css = read('options.css');
  assert.match(css, /body\.wizard-mode main > section\.sec > \.card:not\(\.wiz-step\) \{ display:none !important; \}/);
  assert.match(css, /body:not\(\.wizard-mode\) #whatCard, body:not\(\.wizard-mode\) \.step-n \{ display:none; \}/);
  // The switches are borrowed for the last step and returned at Finish.
  assert.match(js, /ENGINE_CARDS\.forEach\(\(c\) => \$\('whatSlot'\)\.appendChild\(c\.el\)\);/);
  assert.match(js, /ENGINE_CARDS\.forEach\(\(c\) => c\.parent\.insertBefore\(c\.el, c\.next\)\);/);
});

test('"Check it works" on the summary runs the one test handler', () => {
  assert.match(js, /\$\('sum-test'\)\.addEventListener\('click', \(\) => \{\s*testStatusId = 'sum-status';\s*\$\('srv-test'\)\.click\(\);/);
  // Drawn from storage, not from boxes that can hold unsaved edits.
  assert.match(js, /drawSyncSummary\(cfg, configured\);/);
});

test('the delete buttons ship locked', () => {
  for (const id of ['danger-custom', 'danger-gist', 'danger-jsonbin', 'danger-wipe-all']) {
    assert.match(html, new RegExp(`id="${id}" type="button" disabled>`));
  }
});

test('nothing points at sections that no longer exist', () => {
  for (const f of ['options.html', 'options.js', 'tabs/tablist.html', 'privacy.html', 'README.md', 'shared/providers.js']) {
    const src = read(f);
    assert.doesNotMatch(src, /More options|Advanced and delete options|Back up these settings|in step 4|Step 2 below/, f);
  }
});

test('a second computer can skip making the server file, without carrying a new code into it', () => {
  // The way out sits on the self-host step itself, before "Make my file".
  assert.ok(html.indexOf('id="gen-skip"') > html.indexOf('id="selfhostCard"'));
  assert.ok(html.indexOf('id="gen-skip"') < html.indexOf('id="gen-download"'));
  assert.match(html, /<code>const TOKEN = '…';<\/code>/);
  assert.match(read('shared/server-files.js'), /"const TOKEN = '" \+ token \+ "';\\n"/, 'the hint names a line the file no longer has');
  // Only the code this computer just made is cleared, never one typed in.
  assert.match(js, /if \(\$\('srv-token'\)\.value && \$\('srv-token'\)\.value === \$\('gen-token'\)\.value\) \$\('srv-token'\)\.value = '';/);
  assert.match(js, /if \(document\.body\.classList\.contains\('wizard-mode'\)\) \{ \$\('wizardNext'\)\.click\(\); return; \}/);
  // And the code can be read off the computer that already works.
  assert.match(html, /id="srv-token-show" type="button" aria-pressed="false"/);
});

test('guided setup Back and Next sit on the card, not tiny arrows at the bottom of the window', () => {
  // Inside <main>, so the bar is as wide as the card and right under it.
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  assert.match(main, /<div class="wizardNav" id="wizardNav" hidden>\s*<button class="btn outline" id="wizardBack"[^>]*>[^<]*Back<\/button>\s*<span class="wizardStepLabel" id="wizardStepLabel">[^<]*<\/span>\s*<button class="btn primary" id="wizardNext"/);
  assert.doesNotMatch(html + js, /wizardHint/);
  const css = read('options.css');
  assert.match(css, /\.wizardNav \{[^}]*position:sticky;[^}]*grid-template-columns:1fr auto 1fr;/);
  assert.doesNotMatch(css, /wizardHint|body\.wizard-mode\s*\{\s*padding-bottom/);
});
