// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// browser-help.js — the instructions that differ between Chrome and Firefox,
// written once so every page says the same thing.
//
// Telling a Firefox user to open chrome://extensions/shortcuts sends them to
// a page that doesn't exist, and a shortcut hard-coded in the copy is wrong
// for anyone who changed it. So: which browser this is, where its shortcut
// settings live, what the shortcut actually is right now, and how to pin the
// toolbar icon (both browsers hide new extensions behind a puzzle-piece
// button, which is where people lose them).
//
// Classic IIFE -> self.TabbySyncBrowserHelp, like the rest of shared/.
(function () {
  "use strict";

  // The extension's own URL scheme is the one thing that can't be faked or
  // polyfilled: moz-extension:// on Firefox, chrome-extension:// on Chrome and
  // every Chromium browser (Edge, Brave, Opera, Vivaldi).
  function isFirefox() {
    try { return chrome.runtime.getURL("").indexOf("moz-extension:") === 0; }
    catch (e) { return false; }
  }

  // In the language the page chose (shared/i18n.js), English without it.
  function tr(key, en) { return self.TabbySyncI18n ? self.TabbySyncI18n.t(key) : en; }

  function shortcutsPlace() {
    return isFirefox()
      ? tr("help_shortcuts_firefox", "about:addons → the ⚙ gear → Manage Extension Shortcuts")
      : "chrome://extensions/shortcuts";
  }

  function pinSteps() {
    return isFirefox()
      ? tr("help_pin_firefox", "Click the puzzle-piece (Extensions) button in the toolbar, then the ⚙ gear next to TabbySync, " +
        "and choose “Pin to Toolbar”.")
      : tr("help_pin_chrome", "Click the puzzle-piece (Extensions) icon at the top right of the browser, then the pin next " +
        "to TabbySync.");
  }

  // "Alt+Shift+O" as the browser has it now, or "" if the user removed it.
  // Falls back to the manifest's default only when the browser can't say.
  var DEFAULT_SAVE_ALL = "Alt+Shift+O";
  function saveAllShortcut() {
    if (!(self.chrome && chrome.commands && chrome.commands.getAll)) return Promise.resolve(DEFAULT_SAVE_ALL);
    return Promise.resolve()
      .then(function () { return chrome.commands.getAll(); })
      .then(function (cmds) {
        var c = (cmds || []).filter(function (x) { return x && x.name === "send-all-tabs"; })[0];
        return c ? (c.shortcut || "") : DEFAULT_SAVE_ALL;
      })
      .catch(function () { return DEFAULT_SAVE_ALL; });
  }

  // Fills `host` with <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd>, built
  // with textContent rather than markup.
  function renderKeys(host, shortcut) {
    host.textContent = "";
    String(shortcut || "").split("+").filter(Boolean).forEach(function (key, i) {
      if (i) host.appendChild(document.createTextNode("+"));
      var k = document.createElement("kbd");
      k.textContent = key;
      host.appendChild(k);
    });
  }

  self.TabbySyncBrowserHelp = {
    isFirefox: isFirefox,
    shortcutsPlace: shortcutsPlace,
    pinSteps: pinSteps,
    saveAllShortcut: saveAllShortcut,
    renderKeys: renderKeys,
    DEFAULT_SAVE_ALL: DEFAULT_SAVE_ALL,
  };
})();
