// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// website-mail.test.js — the contact form's headers and its reCAPTCHA check,
// run through real PHP where the machine has it.
//
// Reply-To: the visitor's name goes into an address header. Unquoted, a name
// that contains "<x@y>," is an extra address, and hitting Reply sends the
// answer somewhere the visitor never typed into the email field.
//
// reCAPTCHA: a good score only proves a human was on *some* page using this
// site key. The token also has to be for the contact action, on this site.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), 'utf8');

let hasPhp = true;
try { execFileSync('php', ['-v'], { stdio: 'ignore' }); } catch { hasPhp = false; }

/** Runs PHP with config.php loaded and the handler's helper functions defined
 * (the handler itself is a script that acts on $_POST, so only its function
 * declarations are lifted out), and returns what `$out` holds, as JSON. */
function php(body) {
  const script = `<?php
    require ${JSON.stringify(join(root, 'website/config.php'))};
    $src = file_get_contents(${JSON.stringify(join(root, 'website/includes/contact-handler.php'))});
    preg_match_all('/^function contact_(?:header_safe|display_name)\\(.*?^}$/ms', $src, $m);
    eval(implode("\\n", $m[0]));
    ${body}
    echo json_encode($out);`;
  return JSON.parse(execFileSync('php', ['-d', 'display_errors=stderr'], { input: script, encoding: 'utf8' }));
}

/** The address list an RFC 5322 reader would take out of a Reply-To value:
 * commas and angle brackets inside a quoted-string or an encoded-word are
 * not structure. */
function addressesIn(value) {
  const stripped = value.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/=\?[^?]+\?[BbQq]\?[^?]*\?=/g, 'X');
  return [...stripped.matchAll(/<([^>]*)>/g)].map((m) => m[1]);
}

test('Reply-To: a name cannot add or replace the address it points at', { skip: !hasPhp && 'php is not installed' }, () => {
  const names = [
    'Ann <ann@evil.test>, Bob',
    'Ann, bob@evil.test',
    'a"b\\c <x@evil.test>',
    'Zoë <z@evil.test>, Ünïcode',
    'Plain Name',
    '李小龍',
  ];
  const out = php(`$out = array_map(fn($n) => contact_display_name($n) . ' <real@example.com>', ${JSON.stringify(names)});`);
  out.forEach((v, i) => {
    assert.deepEqual(addressesIn(v), ['real@example.com'], `${names[i]} → ${v}`);
    assert.doesNotMatch(v, /[\r\n]/);
  });
  assert.equal(out[4], '"Plain Name" <real@example.com>');
  assert.equal(out[2], '"a\\"b\\\\c <x@evil.test>" <real@example.com>');
  // Non-ASCII survives the round trip, so the inbox still shows the real name.
  const decoded = php(`$out = mb_decode_mimeheader(${JSON.stringify(out[5].replace(/ <real@example\.com>$/, ''))});`);
  assert.equal(decoded, '李小龍');
});

test('Reply-To: the handler builds it through contact_display_name()', () => {
  assert.match(read('website/includes/contact-handler.php'),
    /'Reply-To'\s*=>\s*contact_display_name\(\$name\) \. ' <' \. contact_header_safe\(\$email\) \. '>'/);
});

test('reCAPTCHA: only this site\'s hostnames are accepted', { skip: !hasPhp && 'php is not installed' }, () => {
  const hosts = ['tabbysync.com', 'www.tabbysync.com', 'TabbySync.com', 'localhost', '127.0.0.1',
    'evil.test', 'tabbysync.com.evil.test', 'eviltabbysync.com', ''];
  const out = php(`$out = array_map('recaptcha_hostname_ok', ${JSON.stringify(hosts)});`);
  assert.deepEqual(out, [true, true, true, true, true, false, false, false, false]);
});

test('reCAPTCHA: the verdict requires the contact action and this hostname', () => {
  const config = read('website/config.php');
  const fn = config.match(/function recaptcha_verify\(string \$token\): array\n\{[\s\S]*?\n\}/)[0];
  assert.match(fn, /\(\$data\['action'\] \?\? null\) === RECAPTCHA_ACTION/);
  assert.match(fn, /recaptcha_hostname_ok\(\(string\) \(\$data\['hostname'\] \?\? ''\)\)/);
  assert.match(fn, /'ok'\s*=>\s*\$ok,/);
  // ...and the action the server expects is the one the page asks for.
  const action = config.match(/const RECAPTCHA_ACTION = '([^']+)';/)[1];
  assert.match(read('website/assets/js/recaptcha.js'), new RegExp(`\\{ action: "${action}" \\}`));
});
