// update-error.test.js — the Updates popup never shows a raw updater error.
import test from 'node:test';
import assert from 'node:assert/strict';
import { updateErrorMessage } from '../src/core/update-error.js';

const RAW = 'Cannot find latest.yml in the latest release artifacts (https://github.com/x/latest.yml): HttpError: 404 "method: GET"\nHeaders: {"server":"github.com"}\n    at createHttpError (C:\\Program Files\\app.asar\\httpExecutor.js:53:12)';
const err = (message, props) => Object.assign(new Error(message), props);

test('a release whose files are still being built says to wait', () => {
  assert.match(updateErrorMessage(err(RAW, { code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' })), /files aren’t ready yet/);
});

test('no connection says so', () => {
  assert.match(updateErrorMessage(err('net::ERR_INTERNET_DISCONNECTED')), /internet connection/);
  assert.match(updateErrorMessage(err('getaddrinfo ENOTFOUND github.com', { code: 'ENOTFOUND' })), /internet connection/);
});

test('an HTTP failure keeps its number', () => {
  assert.match(updateErrorMessage(err(RAW, { statusCode: 503, code: 'HTTP_ERROR_503' })), /error 503/);
});

test('nothing raw is ever shown, whatever the error', () => {
  for (const e of [null, undefined, err(RAW), err(RAW, { code: 'ERR_UPDATER_NO_CHECKSUM' }), err(RAW, { statusCode: 500 })]) {
    const shown = updateErrorMessage(e);
    assert.ok(shown.length < 160, shown);
    assert.doesNotMatch(shown, /Headers|app\.asar|https?:|\n/);
  }
});
