// ipc-sender.js — who is allowed to call the main process.
//
// Every IPC channel in main.cjs can read or change profiles, tokens,
// bookmarks and saved tabs. The only code meant to call them is the app's own
// page, renderer/index.html, loaded from disk into the main window's top
// frame. Navigation away from it and new windows are already refused, but the
// handlers themselves never checked, so anything that did end up running in
// a frame of that window — an iframe a future change adds, a page some bug
// lets the window navigate to — would get the same access as the app.
//
// Electron's own security checklist ("Validate the sender of all IPC
// messages") asks for exactly this. Checked: it came from the main window,
// from its top frame, and that frame is showing a local renderer/index.html.

/**
 * @param {{ sender?: { id?: number }, senderFrame?: { parent?: unknown, url?: string } | null }} event
 * @param {{ id?: number } | null | undefined} appContents  the main window's webContents
 * @returns {boolean}
 */
export function isTrustedSender(event, appContents) {
  if (!event || !appContents || !event.sender) return false;
  if (event.sender.id !== appContents.id) return false;
  let frame;
  let url;
  try {
    // senderFrame is null once the frame has navigated or been destroyed,
    // and reading a destroyed frame's properties can throw.
    frame = event.senderFrame;
    if (!frame || frame.parent) return false;
    url = new URL(frame.url);
  } catch {
    return false;
  }
  return url.protocol === 'file:' && url.pathname.endsWith('/renderer/index.html');
}
