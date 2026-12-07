// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// server-bundle.test.js — the self-hosting zip must not publish its own token.
//
// Everything in tabbysync-server/ is uploaded into a web folder. PHP executes
// tabbysync.php rather than serving it, so the token is safe in there — but an
// INSTALL.txt next to it is served as plain text to anyone who asks for it by
// name, and an earlier version wrote the token into exactly that file.

import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

globalThis.self = globalThis;
if (!globalThis.crypto) globalThis.crypto = webcrypto;
await import('../shared/server-files.js');
const SF = globalThis.self.TabbySyncServerFiles;

/** The store-only zip, as name -> text. */
async function unzip(blob) {
  const buf = Buffer.from(await blob.arrayBuffer());
  const files = {};
  let off = 0;
  while (buf.readUInt32LE(off) === 0x04034b50) {
    const size = buf.readUInt32LE(off + 18);
    const nameLen = buf.readUInt16LE(off + 26);
    const extraLen = buf.readUInt16LE(off + 28);
    const name = buf.toString('utf8', off + 30, off + 30 + nameLen);
    const start = off + 30 + nameLen + extraLen;
    files[name] = buf.toString('utf8', start, start + size);
    off = start + size;
  }
  return files;
}

test('the token appears in tabbysync.php and nowhere else in the bundle', async () => {
  const token = SF.randomToken();
  const files = await unzip(SF.buildServerZip(token));
  assert.ok(files['tabbysync-server/tabbysync.php'].includes(`const TOKEN = '${token}';`));
  for (const [name, text] of Object.entries(files)) {
    if (name === 'tabbysync-server/tabbysync.php') continue;
    assert.ok(!text.includes(token), `${name} must not contain the token`);
  }
});

test('INSTALL.txt still tells people where the token is', async () => {
  const files = await unzip(SF.buildServerZip(SF.randomToken()));
  const install = files['tabbysync-server/INSTALL.txt'];
  assert.match(install, /TOKEN line near the top/);
  assert.match(install, /delete it from your server and generate a new token/);
});

test('the folder .htaccess refuses to serve INSTALL.txt and other non-script files', async () => {
  const files = await unzip(SF.buildServerZip(SF.randomToken()));
  const ht = files['tabbysync-server/.htaccess'];
  const m = ht.match(/<FilesMatch "([^"]+)">([\s\S]*?)<\/FilesMatch>/);
  assert.ok(m, 'expected a FilesMatch block');
  // Apache's (?i) inline flag, translated to a JS flag for the check.
  const re = new RegExp(m[1].replace(/^\(\?i\)/, ''), 'i');
  for (const name of ['INSTALL.txt', 'install.TXT', 'notes.md', 'tabbysync-server.zip', 'tabbysync.php.bak', 'tabs-work.json']) {
    assert.ok(re.test(name), `${name} should be denied`);
  }
  assert.ok(!re.test('tabbysync.php'), 'the endpoint itself must stay reachable');
  // Both Apache generations, without a bare "Deny from all" that 500s the
  // whole folder on a 2.4 host that lacks mod_access_compat.
  assert.match(m[2], /<IfModule mod_authz_core\.c>\s*Require all denied\s*<\/IfModule>/);
  assert.match(m[2], /<IfModule !mod_authz_core\.c>\s*Order allow,deny\s*Deny from all\s*<\/IfModule>/);
});

test('a token that could end the PHP string is refused, not written into the script', () => {
  // genToken can arrive from a settings backup file; a ' or \ in it would
  // turn that file into code running on the user's own server.
  for (const bad of ["abc'; system($_GET[c]); //aaaaaaaa", 'a'.repeat(20) + '\\', 'short', '', 'x'.repeat(257),
    'a'.repeat(20) + ' b', 'a'.repeat(20) + '\n', null, undefined, 42]) {
    assert.throws(() => SF.phpFile(bad), /can't be written into the server file/, JSON.stringify(bad));
    assert.throws(() => SF.buildServerZip(bad), /can't be written into the server file/);
  }
  // Every token this extension has ever generated still works.
  for (let i = 0; i < 20; i++) assert.doesNotThrow(() => SF.phpFile(SF.randomToken()));
});

test('the server accepts only exact file names: no trailing newline sneaking past the regex', () => {
  // In PCRE, $ also matches just before a final "\n", so tabs-x.json\n used
  // to pass and create a file with a newline in its name. \z does not.
  const php = SF.phpFile(SF.randomToken());
  assert.match(php, /const NAME_RE = '\/\^\(bookmarks\|tabs\)-\[A-Za-z0-9\._-\]\+\\\\\.json\\\\z\/';/);
  assert.doesNotMatch(php, /\.json\$\//);
});
