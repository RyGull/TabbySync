// update-error.js — what the Updates popup says when a check or download
// fails. electron-updater's own message carries the request, every response
// header and a stack trace; that belongs in the log, not on screen.
'use strict';

/** @param {(Error & { code?: string, statusCode?: number })|null|undefined} err */
export function updateErrorMessage(err) {
  const code = String((err && err.code) || '');
  const text = String((err && err.message) || '');
  // The release exists but the build hasn't attached its files yet, which is
  // true for several minutes after every release is published.
  if (code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND') {
    return 'A new version was just published, but its files aren’t ready yet. Try again in about 10 minutes.';
  }
  if (/net::ERR_/.test(text) || /^(?:ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN)/.test(code)) {
    return 'Couldn’t reach GitHub to update. Check your internet connection and try again.';
  }
  const status = (err && err.statusCode) || (/^HTTP_ERROR_(\d{3})$/.exec(code) || [])[1];
  if (status) return `GitHub couldn’t provide the update (error ${status}). Try again later.`;
  return `The update didn’t work${code ? ` (${code})` : ''}. Try again later, or use “Copy download link” to get it yourself.`;
}
