// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// tab-backup.test.js — the tab list's backup dialog saves and opens real
// files, rather than only showing text to copy and paste.
//
// The behaviour needs a browser, and scripts/e2e-tab-backup.mjs drives it
// there (plain, locked and single-list files, restoring each, a wrong
// passphrase). This is the cheap check that the wiring stays in place.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const js = readFileSync(new URL('../tabs/tablist.js', import.meta.url), 'utf8');
// The markup's translation keys (data-i18n…) aren't part of the layout under test.
const html = readFileSync(new URL('../tabs/tablist.html', import.meta.url), 'utf8').replace(/ data-i18n(?:-[a-z-]+)?="[^"]*"/g, '');
const EN = JSON.parse(readFileSync(new URL('../_locales/en/messages.json', import.meta.url), 'utf8'));
const en = (key) => EN[key].message;
const fn = (name) => js.slice(js.indexOf(`function ${name}(`), js.indexOf('\n  }\n', js.indexOf(`function ${name}(`)));

test('the dialog has a save button, a copy/paste button and a file picker', () => {
  assert.match(html, /<button class="btn" id="modal-primary" type="button">Save file<\/button>/);
  assert.match(html, /<button class="btn ghost" id="modal-secondary" type="button">Copy<\/button>/);
  assert.match(html, /<input type="file" id="modal-file" accept="\.json,application\/json,\.txt,text\/plain"/);
});

test('saving goes through a download, named like the Settings page names them', () => {
  assert.match(fn('saveFile'), /URL\.createObjectURL\(new Blob\(\[text\]/);
  assert.match(fn('saveFile'), /a\.download = filename;/);
  const exp = fn('openExportScope');
  assert.match(exp, /"tabbysync-tabs-" \+ \(TabbySync\.slugify\(settings && settings\.syncKey\) \|\| "lists"\)/);
  assert.match(exp, /"tabbysync-list-" \+ \(TabbySync\.slugify\(g\.name\) \|\| "list"\)/);
  assert.match(exp, /\(encrypted \? "\.enc\.json" : "\.json"\)/);
  // Saving and copying wait for the encrypted text instead of grabbing the
  // "Encrypting…" placeholder.
  assert.match(exp, /modalPrimary\.onclick = function \(\) \{\s*ready\.then\(/);
  assert.match(exp, /modalSecondary\.onclick = function \(\) \{\s*ready\.then\(/);
});

test('restoring opens a file, with paste kept as the second way in', () => {
  const imp = fn('openImport');
  assert.match(imp, /modalPrimary\.textContent = T\("tl_open_a_file"\);/);
  assert.equal(en('tl_open_a_file'), 'Open a file…');
  assert.match(imp, /modalFile\.click\(\);/);
  assert.match(js, /if \(file\.size > MAX_IMPORT_BYTES\)/);
  assert.match(js, /file\.text\(\)\.then\(function \(text\) \{\s*modalText\.value = text;\s*runImport\(text\);/);
  assert.match(imp, /modalSecondary\.textContent = T\("tl_restore_pasted"\);/);
  assert.equal(en('tl_restore_pasted'), 'Restore pasted text');
  // Both paths end in the same importer the paste box always used.
  assert.match(js, /TabbySync\.importBackup\(state, text, settings\)/);
});
