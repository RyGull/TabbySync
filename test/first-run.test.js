// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// first-run.test.js — what someone who isn't technical meets first.
//
//   * A fresh install opens guided setup, with a tip on pinning the icon.
//   * Guided setup asks "do you have your own website?" before anything else.
//   * The tab list says "Not syncing yet" before sync is set up.
//   * Shortcut help names the shortcut really set, and where THIS browser
//     (Chrome or Firefox) lets you change it.
//   * One name for the profile field everywhere.
//   * A new password lock is typed twice, and can be shown.
//
// scripts/e2e-first-run.mjs drives all of it in Chromium; this keeps the
// wiring in place and covers the Firefox wording, which that can't reach.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const EN = JSON.parse(read('_locales/en/messages.json'));
const en = (key) => EN[key].message;

globalThis.self = globalThis;
let BASE = 'chrome-extension://abc/';
let COMMANDS = async () => [{ name: 'send-all-tabs', shortcut: 'Alt+Shift+O' }, { name: 'open-tabbysync', shortcut: '' }];
globalThis.chrome = {
  runtime: { getURL: (p) => BASE + p },
  commands: { getAll: () => COMMANDS() },
};
await import('../shared/browser-help.js');
const H = globalThis.self.TabbySyncBrowserHelp;

test('Chrome and Firefox each get their own directions', () => {
  BASE = 'chrome-extension://abc/';
  assert.equal(H.isFirefox(), false);
  assert.equal(H.shortcutsPlace(), 'chrome://extensions/shortcuts');
  assert.match(H.pinSteps(), /puzzle-piece \(Extensions\) icon at the top right.*pin next to TabbySync/);

  BASE = 'moz-extension://0f1e2d3c/';
  assert.equal(H.isFirefox(), true);
  assert.match(H.shortcutsPlace(), /^about:addons → the ⚙ gear → Manage Extension Shortcuts$/);
  assert.match(H.pinSteps(), /⚙ gear next to TabbySync, and choose “Pin to Toolbar”/);
  assert.doesNotMatch(H.shortcutsPlace() + H.pinSteps(), /chrome:\/\//);
  BASE = 'chrome-extension://abc/';
});

test('the shortcut shown is the one the browser really has', async () => {
  assert.equal(await H.saveAllShortcut(), 'Alt+Shift+O');
  COMMANDS = async () => [{ name: 'send-all-tabs', shortcut: 'Ctrl+Shift+S' }];
  assert.equal(await H.saveAllShortcut(), 'Ctrl+Shift+S', 'a changed shortcut is shown as changed');
  COMMANDS = async () => [{ name: 'send-all-tabs', shortcut: '' }];
  assert.equal(await H.saveAllShortcut(), '', 'a removed shortcut is not advertised');
  COMMANDS = async () => { throw new Error('no commands API here'); };
  assert.equal(await H.saveAllShortcut(), H.DEFAULT_SAVE_ALL, 'falls back to the manifest default');
  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.commands['send-all-tabs'].suggested_key.default, H.DEFAULT_SAVE_ALL);
});

test('a fresh install opens guided setup with the pin tip', () => {
  const bg = read('background.js');
  assert.match(bg, /details\.reason === 'install'[\s\S]*chrome\.tabs\.create\(\{ url: chrome\.runtime\.getURL\('options\.html\?wizard=1&welcome=1'\) \}\)/);
  const js = read('options.js');
  assert.match(js, /let welcome = new URLSearchParams\(location\.search\)\.get\('welcome'\) === '1';[\s\S]*?if \(welcome\) \{\s*\$\('pinTipSteps'\)\.textContent = self\.TabbySyncBrowserHelp\.pinSteps\(\)/);
  // Read before initWizard() wipes the query string.
  assert.ok(js.indexOf("get('welcome') === '1'") < js.indexOf('load().then(initWizard);'));
});

test('guided setup asks about a website first, and only before anything is set up', () => {
  const js = read('options.js');
  const html = read('options.html');
  assert.match(html, /<section class="card server wiz-step" id="hostQuestionCard" hidden>/);
  assert.match(js, /const askHosting = resume \? !!resume\.askHosting : !SP\.isConfigured\(/);
  assert.match(js, /return \(askHosting \? \[QUESTION\] : \[\]\)/);
  assert.match(js, /\$\('hostYes'\)\.addEventListener\('click', \(\) => answerHosting\('custom'\)\);/);
  assert.match(js, /\$\('hostNo'\)\.addEventListener\('click', \(\) => answerHosting\('gist'\)\);/);
  // "No" leads to the lock switch already on, and skipping it asks first.
  assert.match(js, /suggestLock = provider !== 'custom';/);
  assert.match(js, /if \(steps\[stepIndex\] === 'encCard' && suggestLock && !savedPassphrase/);
  assert.match(js, /confirm\(T\(currentProvider\(\) === 'gist' \? 'opt_wiz_skip_lock_gist' : 'opt_wiz_skip_lock_jsonbin'\)\)/);
  assert.match(en('opt_wiz_skip_lock_gist'), /^Continue without a password lock\?/);
  // Finish never leaves the question on the page.
  assert.match(js, /\$\(QUESTION\)\.hidden = true;/);
});

test('the tab list says when nothing is syncing, and links to setup', () => {
  const js = read('tabs/tablist.js');
  assert.match(js, /var headline = !configured && st\.status !== "error" \? T\("tl_not_syncing_yet"\)/);
  assert.equal(en('tl_not_syncing_yet'), 'Not syncing yet.');
  assert.match(js, /setup\.href = chrome\.runtime\.getURL\("options\.html\?wizard=1"\);/);
  assert.doesNotMatch(js, /<kbd>Alt<\/kbd>\+<kbd>Shift<\/kbd>\+<kbd>O<\/kbd>/, 'shortcut must come from the browser');
  assert.match(read('tabs/tablist.html'), /<script src="\.\.\/shared\/browser-help\.js"><\/script>/);
  assert.match(read('options.html'), /<script src="shared\/browser-help\.js"><\/script>/);
  assert.doesNotMatch(read('options.html'), /Change it at <code>chrome:\/\/extensions\/shortcuts<\/code>/);
});

test('one name for the profile field, wherever people read it', () => {
  for (const file of ['options.html', 'options.js', 'popup.html', 'popup.js', 'tabs/tablist.html', 'tabs/tablist.js']) {
    const src = read(file).replace(/^\s*\/\/.*$/gm, '').replace(/<!--[\s\S]*?-->/g, '');
    assert.doesNotMatch(src, /\b[Gg]roup name\b|\b[Ss]ync name\b|Profile Name/, file);
  }
  const install = read('shared/server-files.js');
  assert.match(install, /Profile name: e\.g\. \\"work\\"/);
  assert.match(install, /Click \\"Save and connect\\", then \\"Check it works\\"/);
});

test('a new password lock is typed twice, and can be shown', () => {
  const html = read('options.html');
  const js = read('options.js');
  assert.match(html, /<input type="password" id="enc-pass2"/);
  assert.match(html, /<button class="btn outline" id="enc-show" type="button" aria-pressed="false" data-i18n="opt_show">Show<\/button>/);
  // Except when joining a locked copy, which checks the password itself.
  assert.match(js, /if \(p !== savedPassphrase && !serverLocked && p !== \$\('enc-pass2'\)\.value\) \{/);
  assert.match(js, /savedPassphrase = p;/);
  assert.match(js, /savedPassphrase = f\.passphrase \|\| '';/);
});

test('a refresh during guided setup resumes it, in the same tab only', () => {
  const js = read('options.js');
  // Kept per tab, not in chrome.storage: it isn't a setting.
  assert.match(js, /const WIZARD_KEY = 'tabbysync\.wizard';/);
  assert.doesNotMatch(js, /chrome\.storage[^\n]*WIZARD_KEY/);
  assert.match(js, /if \(new URLSearchParams\(location\.search\)\.get\('wizard'\) !== '1' && !resume\) return;/);
  // Every step shown is remembered, Finish forgets it, and the confetti isn't replayed.
  assert.match(js, /function render\(\) \{[\s\S]*?remember\(steps\[stepIndex\]\);/);
  assert.match(js, /document\.body\.classList\.remove\('wizard-mode'\);\s*wizardRemember\(null\);/);
  assert.match(js, /if \(resume\.step === 'done'\) \{ showDone\(true\); return; \}/);
  assert.match(js, /if \(!again\) launchConfetti\(\);/);
  // The pin tip lasts until Done, too.
  assert.match(js, /else welcome = sessionStorage\.getItem\(WELCOME_KEY\) === '1';/);
});
