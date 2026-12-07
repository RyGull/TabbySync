// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// lock-message.js — the extension's "locked copy" errors, in this app's words.
//
// The vendored engines word these for the extension, where the password is
// typed under "Password lock" on its settings page. Here it is the profile's
// encryption passphrase, so the two flagged errors are reworded. Matched by
// flag (needPass / badPass), never by text, so a wording change in the
// extension can't quietly break this.

/** Runs `read` (a remote read), rewording a locked-copy error for this app. */
export async function inAppWords(read, what) {
  try {
    return await read();
  } catch (e) {
    throw reword(e, what);
  }
}

export function reword(e, what) {
  if (!(e && (e.needPass || e.badPass))) return e;
  const x = new Error(e.needPass
    ? `This profile's ${what} are locked with a password. Add it as the profile's encryption passphrase (Edit profile) to open them.`
    : `This profile's encryption passphrase doesn't open its ${what}. Use the same one as on your other computers — the locked copy is unchanged.`);
  x.needPass = !!e.needPass;
  x.badPass = !!e.badPass;
  return x;
}
