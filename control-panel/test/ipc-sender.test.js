// ipc-sender.test.js — only the app's own page may call the main process,
// and the backup channels only read the file the user picked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { isTrustedSender } from '../src/core/ipc-sender.js';

const CP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const main = await readFile(path.join(CP_ROOT, 'main.cjs'), 'utf8');

const APP = { id: 7 };
const top = (url) => ({ parent: null, url });
const ev = (frame, id = 7) => ({ sender: { id }, senderFrame: frame });

test('the app page in the main window is trusted, wherever it is installed', () => {
  for (const url of [
    pathToFileURL(path.join(CP_ROOT, 'renderer', 'index.html')).href,
    'file:///C:/Program%20Files/TabbySync%20Control%20Panel/resources/app.asar/renderer/index.html',
    'file:///C:/Users/x/AppData/Local/Temp/2abc/resources/app.asar/renderer/index.html#profiles',
  ]) {
    assert.equal(isTrustedSender(ev(top(url)), APP), true, url);
  }
});

test('anything else is refused', () => {
  const good = 'file:///opt/app/resources/app.asar/renderer/index.html';
  const cases = {
    'another webContents': ev(top(good), 8),
    'a subframe of the app': ev({ parent: top(good), url: good }),
    'a web page in the window': ev(top('https://example.com/renderer/index.html')),
    'some other local file': ev(top('file:///C:/Users/x/Downloads/evil.html')),
    'a data: document': ev(top('data:text/html,<script>1</script>')),
    'a destroyed frame': ev(null),
    'no frame at all': { sender: { id: 7 } },
    'a frame whose url throws': ev({ parent: null, get url() { throw new Error('destroyed'); } }),
    'no sender': { senderFrame: top(good) },
  };
  for (const [what, event] of Object.entries(cases)) {
    assert.equal(isTrustedSender(event, APP), false, what);
  }
  assert.equal(isTrustedSender(ev(top(good)), null), false, 'no main window yet');
  assert.equal(isTrustedSender(null, APP), false);
});

test('handle() checks the sender on every channel, before the lock', () => {
  const body = main.slice(main.indexOf('function handle('), main.indexOf('let mainWindow = null;'));
  assert.match(body, /ipcMain\.handle\(channel, async \(event, \.\.\.args\) =>/);
  const sender = body.indexOf('if (!senderIsTrusted(event))');
  const lock = body.indexOf('if (!allowWhileLocked && lockState.locked)');
  assert.ok(sender > 0 && lock > sender, 'the sender check must come first');
  // Fails closed until main() has loaded the real check.
  assert.match(main, /let senderIsTrusted = \(\) => false;/);
  assert.match(main, /senderIsTrusted = \(event\) => core\.isTrustedSender\(event, mainWindow && mainWindow\.webContents\);/);
  // handle() is the only door: no channel registered around it.
  assert.equal((main.match(/ipcMain\.(handle|on|once|handleOnce)\(/g) || []).length, 1);
});

test('backup:read and backup:apply only open the file picked in the dialog', () => {
  const read = main.slice(main.indexOf("handle('backup:read'"), main.indexOf("handle('backup:apply'"));
  const apply = main.slice(main.indexOf("handle('backup:apply'"), main.indexOf("handle('backup:apply'") + 300);
  assert.match(read, /if \(filePath\) \{\s*target = pickedBackup\(filePath\);/);
  assert.match(read, /target = pickedBackupPath = filePaths\[0\];/);
  assert.match(apply, /fs\.readFile\(pickedBackup\(filePath\), 'utf8'\)/);
  assert.match(main, /if \(!pickedBackupPath \|\| filePath !== pickedBackupPath\)/);
});

test('DevTools exists in dev builds only', () => {
  assert.match(main, /devTools: !app\.isPackaged,/);
  assert.match(main, /\.\.\.\(app\.isPackaged \? \[\] : \[\s*\{ label: 'Toggle Developer Tools'/);
  assert.equal((main.match(/toggleDevTools\(\)/g) || []).length, 1);
});
