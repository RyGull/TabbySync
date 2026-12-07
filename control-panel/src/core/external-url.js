// external-url.js — the one rule for what the Control Panel hands to the OS.
//
// shell.openExternal() is not "open in the browser". On Windows it is
// ShellExecute: a file:// path runs the program it names, a UNC path fetches
// and runs one from another machine, and every registered protocol handler
// (search-ms:, ms-msdt:, ms-officecmd: and whatever else is installed) is
// one link away. The URLs this app opens are bookmark and tab URLs read from
// the sync destination, which means anyone who can write to that file —
// the server, GitHub, JSONBin, or whoever holds the token — decides what a
// double-click launches.
//
// So only web links get through. mailto: is allowed for the one place the app
// needs it (the contact address in About/Privacy), and only as a bare address:
// a query string is how a mailto: link asks some mail clients to attach a
// local file.
//
// Returns the normalized href to open, so what reaches the OS is exactly what
// was checked, rather than the raw string a different parser might read
// differently.
'use strict';

const WEB_SCHEMES = new Set(['http:', 'https:']);

export function checkExternalUrl(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return { ok: false, reason: 'There is no link to open.' };

  let u;
  try {
    u = new URL(text);
  } catch {
    return { ok: false, reason: 'That is not a web address, so it was not opened.' };
  }

  if (WEB_SCHEMES.has(u.protocol)) return { ok: true, url: u.href };
  if (u.protocol === 'mailto:' && !u.search && !u.hash) return { ok: true, url: u.href };

  return {
    ok: false,
    reason: `Only web links (http:// and https://) are opened from the Control Panel. ` +
      `This one starts with "${u.protocol}", so it was not opened.`,
  };
}
