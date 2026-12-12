// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// i18n.test.js — every string the extension shows has a translation.
//
// English (_locales/en) is the source. Every other language must carry every
// key, with the same $1 placeholders and the same inline markup, or a page
// shows a raw key, drops a number, or loses a link. Chrome also refuses to
// load the extension if any messages.json is malformed, so a broken file here
// breaks every language, not just its own.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const load = (lang) => {
  const raw = JSON.parse(read(`_locales/${lang}/messages.json`));
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v.message]));
};
const en = load('en');
const FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'];
const pluralBases = new Set(Object.keys(en).filter((k) => k.endsWith('_other') && en[k.slice(0, -6) + '_one'] !== undefined).map((k) => k.slice(0, -6)));
const baseOf = (k) => {
  const m = k.match(new RegExp(`^(.*)_(${FORMS.join('|')})$`));
  return m && pluralBases.has(m[1]) ? m[1] : null;
};
const placeholders = (s) => [...new Set(s.replace(/\$\$/g, '').match(/\$\d/g) || [])].sort();
const tags = (s) => (s.match(/<\/?[a-zA-Z]+(?:\s[^>]*)?>/g) || []).sort();

const i18nSrc = read('shared/i18n.js');
const listed = [...i18nSrc.slice(i18nSrc.indexOf('var LANGUAGES = ['), i18nSrc.indexOf('];', i18nSrc.indexOf('var LANGUAGES = ['))).matchAll(/code: "([a-z-]+)"/g)].map((m) => m[1]);
const folders = readdirSync(new URL('../_locales/', import.meta.url)).sort();

test('the picker lists exactly the languages that ship', () => {
  assert.deepEqual([...listed].sort(), folders);
  assert.equal(listed[0], 'en');
  assert.equal(JSON.parse(read('manifest.json')).default_locale, 'en');
});

for (const lang of folders.filter((l) => l !== 'en')) {
  test(`${lang}: every English string is translated, with the same placeholders and markup`, () => {
    const tr = load(lang);
    for (const k of Object.keys(en)) {
      const b = baseOf(k);
      if (b) assert.ok(tr[b + '_other'] !== undefined, `${lang} is missing ${b}_other`);
      else assert.ok(tr[k] !== undefined, `${lang} is missing ${k}`);
    }
    for (const [k, v] of Object.entries(tr)) {
      const b = baseOf(k);
      const src = en[k] !== undefined ? en[k] : b ? en[b + '_other'] : undefined;
      assert.ok(src !== undefined, `${lang} has ${k}, which English doesn't`);
      // A plural form may leave the number out ("one tab"), never add one.
      const ok = b ? placeholders(v).every((p) => placeholders(src).includes(p)) : placeholders(v).join() === placeholders(src).join();
      assert.ok(ok, `${lang} ${k}: placeholders ${placeholders(v)} vs ${placeholders(src)}`);
      assert.deepEqual(tags(v), tags(src), `${lang} ${k}: markup differs`);
      // Chrome reads $word$ as a named placeholder and rejects the file if it isn't declared.
      assert.doesNotMatch(v, /\$[A-Za-z0-9_@]+\$/, `${lang} ${k}`);
    }
    assert.ok(tr.ext_description.length <= 132, `${lang} store description is ${tr.ext_description.length} characters`);
  });
}

test('every key the code asks for exists in English', () => {
  const keys = new Set(Object.keys(en));
  const missing = [];
  const js = ['popup.js', 'options.js', 'tabs/tablist.js', 'tabs/background-core.js', 'shared/notify.js', 'shared/providers.js',
    'tabs/storage.js', 'bookmarks/lib/sync.js', 'bookmarks/lib/engine.js', 'shared/server-exposure.js', 'shared/settings-backup.js',
    'shared/browser-help.js', 'shared/desktop-app.js', 'shared/theme.js', 'shared/i18n.js', 'shared/server-files.js'];
  for (const f of js) {
    const s = read(f);
    for (const m of s.matchAll(/\b(?:T|tr|I\.t)\(\s*["']([a-z][a-z0-9_]+)["']/g)) if (!keys.has(m[1])) missing.push(`${f}: ${m[1]}`);
    for (const m of s.matchAll(/\b(?:TN|trn|I\.tn)\(\s*["']([a-z][a-z0-9_]+)["']/g)) if (!pluralBases.has(m[1])) missing.push(`${f}: plural ${m[1]}`);
    for (const m of s.matchAll(/\bDEST(?:_KEY)?\(\s*'([a-z_]+)'/g)) {
      for (const p of ['custom', 'gist', 'jsonbin']) {
        // Some carry one more suffix of their own (openFresh adds _bm, _tab or _both).
        const k = `opt_${m[1]}_${p}`;
        if (!keys.has(k) && ![...keys].some((x) => x.startsWith(k + '_'))) missing.push(`${f}: ${k}`);
      }
    }
  }
  for (const f of ['popup.html', 'options.html', 'tabs/tablist.html']) {
    for (const m of read(f).matchAll(/data-i18n(?:-[a-z-]+)?="([^"]+)"/g)) if (!keys.has(m[1])) missing.push(`${f}: ${m[1]}`);
  }
  for (const m of read('manifest.json').matchAll(/__MSG_([a-zA-Z0-9_]+)__/g)) if (!keys.has(m[1])) missing.push(`manifest.json: ${m[1]}`);
  assert.deepEqual(missing, []);
});

test('the English built into shared code matches the English file', () => {
  // Shared files also run where no language file loads (the Control Panel, the
  // tests), and fall back to the text written beside the key. Keep them equal.
  const files = ['shared/providers.js', 'tabs/storage.js', 'bookmarks/lib/sync.js', 'bookmarks/lib/engine.js', 'shared/server-exposure.js',
    'shared/settings-backup.js', 'shared/server-files.js', 'shared/browser-help.js', 'shared/desktop-app.js', 'shared/notify.js',
    'tabs/background-core.js', 'shared/theme.js'];
  const str = String.raw`(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')`;
  const call = new RegExp(String.raw`\btrn?\(\s*["']([a-z][a-z0-9_]+)["']\s*,\s*(${str}(?:\s*\+\s*${str})*)\s*[,)]`, 'g');
  let checked = 0;
  for (const f of files) {
    for (const m of read(f).matchAll(call)) {
      const text = Function(`"use strict"; return (${m[2]});`)();
      const want = en[m[1]] !== undefined ? en[m[1]] : en[m[1] + '_other'];
      if (en[m[1]] === undefined && en[m[1] + '_one'] === text) { checked++; continue; }
      assert.equal(text, want, `${f}: ${m[1]}`);
      checked++;
    }
  }
  assert.ok(checked > 40, `only ${checked} fallbacks found — has the tr() shape changed?`);
});

test('translated markup is rebuilt from allowed tags, never parsed into the page as HTML', () => {
  assert.doesNotMatch(i18nSrc, /\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=/);
  assert.match(i18nSrc, /new DOMParser\(\)/);
});
