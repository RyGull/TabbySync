// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// background.js — TabbySync's shared service worker (MV3, module type).
//
// It hosts BOTH engines behind one toolbar action and one options page:
//   1. shared config     — single source of truth for the storage keys
//   2. shared status      — one combined toolbar badge
//   3. tabs engine        — storage.js (globals) + its worker logic
//   4. bookmarks engine   — its worker logic (ES modules under ./bookmarks)
//
// Order matters: the shared globals must be installed before the engines run,
// and browser-compat must come before all of them — it decides what `chrome`
// means on Firefox.
import './shared/browser-compat.js';
import './shared/i18n.js';         // sets self.TabbySyncI18n (menus, notifications, messages)
import './shared/config.js';       // sets self.TabbySyncConfig
import './shared/status.js';       // sets self.TabbySyncStatus
import './shared/providers.js';    // sets self.TabbySyncProviders
import './shared/notify.js';       // sets self.TabbySyncNotify
import './shared/server-exposure.js'; // sets self.TabbySyncServerExposure
import './tabs/storage.js';        // sets self.TabbySync
import './tabs/background-core.js';
import './bookmarks/background-core.js';

// After an update, look once at the saved self-hosted server the way a
// stranger would: bundles before 1.7.0 wrote the access code into an
// INSTALL.txt the web server hands out, and a fresh bundle only helps people
// who download one. See shared/server-exposure.js. Registered here, at the top
// level, so the worker sees the event that woke it.
//
// On a first install, open the guided setup. Otherwise nothing appears at
// all: both browsers file a new extension under a puzzle-piece menu, and
// someone who doesn't know to look there never finds it. welcome=1 adds the
// "pin the icon" tip at the top of that page.
chrome.runtime.onInstalled.addListener((details) => {
  if (details && details.reason === 'update') {
    self.TabbySyncServerExposure.checkConfiguredServer().catch(() => {});
  }
  if (details && details.reason === 'install') {
    Promise.resolve()
      .then(() => chrome.tabs.create({ url: chrome.runtime.getURL('options.html?wizard=1&welcome=1') }))
      .catch(() => {});
  }
});
