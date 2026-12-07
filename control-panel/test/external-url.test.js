// external-url.test.js — what the Control Panel will hand to shell.openExternal.
//
// Bookmark and tab URLs come from the sync destination, and on Windows
// openExternal is ShellExecute: a file:// or UNC path runs a program, and any
// registered protocol handler is reachable. So only web links may pass, and
// main.cjs must not call openExternal anywhere without asking first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkExternalUrl } from '../src/core/external-url.js';

const CP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('web links pass, normalized', () => {
  assert.deepEqual(checkExternalUrl('https://example.com/a?b=1#c'), { ok: true, url: 'https://example.com/a?b=1#c' });
  assert.deepEqual(checkExternalUrl('http://example.com'), { ok: true, url: 'http://example.com/' });
  assert.deepEqual(checkExternalUrl('  HTTPS://Example.COM/x  '), { ok: true, url: 'https://example.com/x' });
});

test('a bare mailto: address passes (the contact link needs it)', () => {
  assert.deepEqual(checkExternalUrl('mailto:contact@tabbysync.com'), { ok: true, url: 'mailto:contact@tabbysync.com' });
});

test('mailto: with a query or fragment is refused — ?attach= is a local-file leak in some mail clients', () => {
  assert.equal(checkExternalUrl('mailto:a@b.c?attach=C:/Users/me/secret.txt').ok, false);
  assert.equal(checkExternalUrl('mailto:a@b.c?subject=hi').ok, false);
  assert.equal(checkExternalUrl('mailto:a@b.c#x').ok, false);
});

test('anything that would make ShellExecute run or fetch something is refused', () => {
  const bad = [
    'file:///C:/Windows/System32/calc.exe',
    'file://attacker.example/share/payload.exe',
    '\\\\attacker.example\\share\\payload.exe',
    'C:\\Windows\\System32\\calc.exe',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'search-ms:query=x&crumb=location:\\\\attacker.example\\share',
    'ms-msdt:/id PCWDiagnostic',
    'ms-officecmd:{}',
    'vbscript:msgbox(1)',
    'chrome://settings',
    'about:blank',
    'ftp://example.com/x',
    'smb://attacker.example/share',
  ];
  for (const url of bad) {
    const r = checkExternalUrl(url);
    assert.equal(r.ok, false, `should refuse ${url}`);
    assert.equal(r.url, undefined);
    assert.ok(r.reason, `should explain why ${url} was refused`);
  }
});

test('non-strings and blanks are refused, not thrown on', () => {
  for (const v of [undefined, null, '', '   ', 42, {}, ['https://example.com']]) {
    assert.equal(checkExternalUrl(v).ok, false);
  }
});

test('main.cjs never calls shell.openExternal on a URL it has not checked', async () => {
  const main = await readFile(path.join(CP_ROOT, 'main.cjs'), 'utf8');
  // Every call either opens the normalized href checkExternalUrl returned, or
  // one of the app's own fixed constants (the Help menu's links).
  const calls = [...main.matchAll(/shell\.openExternal\(([^)]*)\)/g)].map((m) => m[1].trim());
  assert.ok(calls.length > 0);
  for (const arg of calls) {
    assert.ok(
      arg === 'checked.url' || /^[A-Z_]+_URL$/.test(arg),
      `shell.openExternal(${arg}) bypasses checkExternalUrl`,
    );
  }
  // ...and the IPC channel the renderer uses goes through it.
  assert.match(main, /handle\('shell:openExternal', \(url\) => \{\s*const checked = core\.checkExternalUrl\(url\);/);
});

test('the renderer has no openExternal call that drops a refusal on the floor', async () => {
  const app = await readFile(path.join(CP_ROOT, 'renderer', 'app.js'), 'utf8');
  const raw = [...app.matchAll(/api\.app\.openExternal\(/g)].length;
  // The openInBrowser helper (which shows the refusal) and the bulk opener
  // (which deliberately keeps going past one bad URL) are the only two.
  assert.equal(raw, 2);
});
