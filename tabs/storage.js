// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

/*
 * TabbySync — tabs engine: storage + server-sync layer (single-list model).
 *
 * One stash list per extension install (i.e. per browser profile). The list is
 * stored in chrome.storage.local and mirrored to a remote JSON file via
 * shared/providers.js, which abstracts over whichever backend is configured
 * (a self-hosted endpoint, a GitHub Gist, or a JSONBin.io bin).
 *
 * Cross-machine model: you replicate your browser profiles (Work, Multimedia, …)
 * across computers with your browser's sync. In each browser profile you set a "sync key"
 * once (e.g. "work"); the list then syncs to a file named after it. The same-named
 * profile on another computer uses the same key -> same file -> shared list.
 *
 * Merges use per-group updatedAt (last-write-wins) plus tombstones so deletes
 * propagate instead of resurrecting.
 *
 * Part of TabbySync: provider/server URL/token/sync name/passphrase come from
 * the SHARED config (self.TabbySyncConfig); tab files are namespaced
 * "tabs-<name>" so they share one destination + token with the bookmarks
 * engine. Loaded as a <script> in pages and imported for its side effect in
 * the module worker, so everything hangs off the global `TabbySync`.
 */
(function () {
  "use strict";

  // Words for people, in the language they chose (shared/i18n.js), where it
  // is loaded. The Control Panel and the tests load this file without it, and
  // get the English here, which is also the English in _locales/en.
  function tr(key, en, subs) {
    var I = self.TabbySyncI18n;
    if (I) return I.t(key, subs);
    if (subs != null && !Array.isArray(subs)) subs = [subs];
    return en.replace(/\$([1-9])/g, function (m, d) { return subs && subs[d - 1] != null ? String(subs[d - 1]) : ""; });
  }

  var STATE_KEY = "sl.tab.state";
  var ETAG_KEY = "sl.tab.etag";
  var pushTimer = null;

  function shared() { return self.TabbySyncConfig; }
  function providers() { return self.TabbySyncProviders; }

  function uid() {
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }

  // Report tab-sync status to the shared toolbar badge. TabbySync has one
  // action shared with the bookmarks engine, so we don't drive the icon here —
  // we hand our state to the badge coordinator, which shows the worst of both.
  //   "ok" (green), "err" (red), "neutral"/anything else (cleared).
  function setBadge(status) {
    try {
      var kind = status === "ok" ? "ok" : status === "err" ? "error" : "none";
      if (self.TabbySyncStatus) self.TabbySyncStatus.report("tabs", kind);
    } catch (e) { /* not available in this context */ }
  }

  function slugify(name) {
    return (
      (name || "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
    );
  }

  var TRASH_MAX = 200;
  var TRASH_TTL_DAYS_DEFAULT = 30;
  // days -> ms, falling back to the default for anything not a positive
  // number (undefined when a caller has no settings loaded yet, 0/NaN from
  // bad storage). Options clamps to >=1 on save; this clamps again so a
  // corrupt or pre-this-feature value can never make trash live forever.
  function trashTtlMs(days) {
    var d = Number(days);
    return (isFinite(d) && d > 0 ? d : TRASH_TTL_DAYS_DEFAULT) * 24 * 3600 * 1000;
  }

  function emptyState() {
    return { version: 1, groups: [], deleted: {}, trash: [], trashDeleted: {}, updatedAt: 0 };
  }

  // ---- local state ---------------------------------------------------------

  function getState() {
    return chrome.storage.local.get(STATE_KEY).then(function (r) {
      var s = r[STATE_KEY];
      if (!s || !Array.isArray(s.groups)) return emptyState();
      if (!s.deleted) s.deleted = {};
      if (!Array.isArray(s.trash)) s.trash = [];
      if (!s.trashDeleted) s.trashDeleted = {};
      return s;
    });
  }

  function saveState(state, opts) {
    opts = opts || {};
    state.updatedAt = Date.now();
    var o = {}; o[STATE_KEY] = state;
    return chrome.storage.local.set(o).then(function () {
      if (!opts.skipPush) schedulePush();
      return state;
    });
  }

  // ---- group helpers -------------------------------------------------------

  function makeGroup(tabs, name) {
    var now = Date.now();
    return {
      id: uid(), createdAt: now, updatedAt: now, name: name || "", locked: false, pinned: false,
      tabs: tabs.map(function (t) {
        return { url: t.url, title: t.title || t.url, favIconUrl: t.favIconUrl || "" };
      })
    };
  }

  function addGroup(state, tabs, name) {
    if (!tabs || !tabs.length) return state;
    state.groups.unshift(makeGroup(tabs, name));
    return state;
  }

  function touchGroup(g) { g.updatedAt = Date.now(); }

  // Filter a batch of tabs about to be stashed, per the dedupe mode:
  //   "allow" -> keep everything
  //   "group" -> drop repeats within this batch only
  //   "all"   -> also drop any URL already present anywhere in the list
  function dedupeTabsForStash(state, tabs, mode) {
    if (!mode || mode === "allow") return tabs.slice();
    var seen = {};
    if (mode === "all") {
      state.groups.forEach(function (g) {
        g.tabs.forEach(function (t) { seen[t.url] = true; });
      });
    }
    var out = [];
    tabs.forEach(function (t) {
      if (seen[t.url]) return;
      seen[t.url] = true;
      out.push(t);
    });
    return out;
  }

  // Turn the "never save tabs from these sites" textarea into a clean list of
  // hostnames: split on newline OR comma, trim, drop a leading "www.", drop
  // any scheme/path someone pastes by accident (a full URL still works — only
  // its hostname is kept), lowercase, drop empties.
  function parseBlocklist(text) {
    return (text || "").split(/[\n,]+/).map(function (line) {
      line = line.trim();
      if (!line) return "";
      // Accept a bare domain ("example.com") or a full URL
      // ("https://example.com/x") — only the hostname is ever matched.
      if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(line)) line = "http://" + line;
      try { return new URL(line).hostname.replace(/^www\./, "").toLowerCase(); }
      catch (e) { return ""; }
    }).filter(Boolean);
  }

  // True if the tab's URL's hostname is the blocklist entry, or a subdomain
  // of it ("mail.example.com" is blocked by an "example.com" entry) — never
  // a bare substring match, which would also catch "notexample.com".
  function isBlockedUrl(url, blocklist) {
    if (!blocklist || !blocklist.length) return false;
    var host;
    try { host = new URL(url).hostname.replace(/^www\./, "").toLowerCase(); }
    catch (e) { return false; }
    return blocklist.some(function (entry) {
      return host === entry || host.slice(-(entry.length + 1)) === "." + entry;
    });
  }

  function filterBlocked(tabs, blocklist) {
    if (!blocklist || !blocklist.length) return tabs.slice();
    return tabs.filter(function (t) { return !isBlockedUrl(t.url, blocklist); });
  }

  // One-shot cleanup: remove duplicate URLs already in the list, keeping the
  // first occurrence (top = newest). Locked groups are left untouched but their
  // URLs win, so duplicates of a locked tab are removed from unlocked groups.
  function removeDuplicates(state) {
    var seen = {};
    state.groups.forEach(function (g) {
      if (g.locked) g.tabs.forEach(function (t) { seen[t.url] = true; });
    });
    state.groups.forEach(function (g) {
      if (g.locked) return;
      var before = g.tabs.length;
      g.tabs = g.tabs.filter(function (t) {
        if (seen[t.url]) return false;
        seen[t.url] = true;
        return true;
      });
      if (g.tabs.length !== before) touchGroup(g);
    });
    for (var i = state.groups.length - 1; i >= 0; i--) {
      if (!state.groups[i].tabs.length && !state.groups[i].locked) {
        state.deleted[state.groups[i].id] = Date.now();
        state.groups.splice(i, 1);
      }
    }
    return state;
  }

  function removeGroup(state, groupId) {
    var idx = state.groups.findIndex(function (g) { return g.id === groupId; });
    if (idx >= 0) {
      state.groups.splice(idx, 1);
      state.deleted[groupId] = Date.now();
    }
    return state;
  }

  // ---- settings ------------------------------------------------------------

  // Read the tabs engine's settings out of TabbySync's shared config. Server
  // URL / token / sync name / passphrase are shared with the bookmarks engine;
  // syncEnabled mirrors the tabs feature toggle, so turning the feature off
  // stops the poll and the server writes.
  function getSettings() {
    return shared().getConfig().then(function (c) {
      return {
        syncEnabled: c.tabs.enabled,
        baseUrl: c.serverUrl,
        token: c.token,
        syncKey: c.syncName,             // shared profile name, e.g. "work"
        syncName: c.syncName,            // same value, name expected by shared/providers.js
        // local-only, cosmetic label for providers with no functional sync
        // name of their own (currently JSONBin) — see shared/config.js
        profileLabel: c.profileLabel,
        customUrl: "",                    // (no per-engine override in TabbySync)
        // which sync backend the fields above apply to (see shared/providers.js)
        provider: c.provider,
        gistId: c.gistId,
        jsonbinTabsId: c.jsonbinTabsId,
        jsonbinBookmarksId: c.jsonbinBookmarksId,
        autoSyncMinutes: typeof c.tabs.intervalMin === "number" ? c.tabs.intervalMin : 5,
        // duplicate handling when stashing: "allow" | "group" | "all"
        dedupe: c.tabs.dedupe,
        // open restored lists into a native browser tab group
        restoreAsGroup: c.tabs.restoreAsGroup,
        // remove links from the list when restoring them (default off = keep)
        removeOnRestore: c.tabs.removeOnRestore,
        // keep the tab-list tab pinned
        pinList: c.tabs.pinList,
        // end-to-end encryption passphrase (shared; never sent to the server)
        passphrase: c.passphrase,
        // passphrase for encrypted backup files (local only, file use only)
        backupPass: c.tabs.backupPass,
        // desktop notification when a sync fails (default off)
        notifyErrors: c.tabs.notifyErrors,
        // newline/comma-separated hosts "Save Tabs" leaves alone entirely
        blocklist: c.tabs.blocklist,
        // ask before saving + closing more than this many tabs (0 = never ask)
        stashWarnAt: c.tabs.stashWarnAt,
        // how long a deleted list stays in "Recently deleted"
        trashDays: c.tabs.trashDays
      };
    });
  }

  // Map a tab-shaped patch back onto the shared config keys.
  function setSettings(patch) {
    var out = {};
    if ("baseUrl" in patch) out.serverUrl = patch.baseUrl;
    if ("token" in patch) out.token = patch.token;
    if ("syncKey" in patch) out.syncName = patch.syncKey;
    if ("syncName" in patch) out.syncName = patch.syncName;
    if ("passphrase" in patch) out.passphrase = patch.passphrase;
    if ("provider" in patch) out.provider = patch.provider;
    if ("gistId" in patch) out.gistId = patch.gistId;
    if ("jsonbinTabsId" in patch) out.jsonbinTabsId = patch.jsonbinTabsId;
    if ("jsonbinBookmarksId" in patch) out.jsonbinBookmarksId = patch.jsonbinBookmarksId;
    var tabs = {};
    if ("syncEnabled" in patch) tabs.enabled = patch.syncEnabled;
    if ("autoSyncMinutes" in patch) tabs.intervalMin = patch.autoSyncMinutes;
    if ("dedupe" in patch) tabs.dedupe = patch.dedupe;
    if ("restoreAsGroup" in patch) tabs.restoreAsGroup = patch.restoreAsGroup;
    if ("backupPass" in patch) tabs.backupPass = patch.backupPass;
    if ("removeOnRestore" in patch) tabs.removeOnRestore = patch.removeOnRestore;
    if ("pinList" in patch) tabs.pinList = patch.pinList;
    if ("notifyErrors" in patch) tabs.notifyErrors = patch.notifyErrors;
    if ("blocklist" in patch) tabs.blocklist = patch.blocklist;
    if ("stashWarnAt" in patch) tabs.stashWarnAt = patch.stashWarnAt;
    if ("trashDays" in patch) tabs.trashDays = patch.trashDays;
    out.tabs = tabs;
    return shared().setConfig(out).then(function () { return getSettings(); });
  }

  // ---- encryption (AES-256-GCM, key from passphrase via PBKDF2) ------------
  // The passphrase never leaves the device. Each saved file carries its own
  // random salt + IV, so any device that knows the passphrase can decrypt it.
  // What this version writes, per OWASP's current figure for
  // PBKDF2-HMAC-SHA256. Safe to raise on its own: every envelope records its
  // own `iter`, and every released reader derives with that, not with this.
  var PBKDF2_ITERS = 600000;
  // What a reader accepts from a file's `iter` — the file comes from the sync
  // destination, so without a ceiling anyone who can write there can make
  // every device spend minutes deriving a key. Same bounds as
  // bookmarks/lib/crypto.js. Nothing TabbySync wrote is below 200,000.
  var MIN_ITERS = 100000;
  var MAX_ITERS = 2000000;
  function checkedIters(iter) {
    if (typeof iter === "number" && iter % 1 === 0 && iter >= MIN_ITERS && iter <= MAX_ITERS) return iter;
    var e = new Error(tr("sync_bad_kdf", "This encrypted file asks for an unusual key setting ($1" +
      " PBKDF2 rounds) and was not opened. TabbySync never writes that, so the file was not made by " +
      "TabbySync or has been altered.", String(iter).slice(0, 20)));
    e.code = "KDF_REFUSED";
    throw e;
  }

  function b64(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
  function ub64(str) {
    var bin = atob(str);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  function deriveKey(passphrase, salt, iters) {
    var enc = new TextEncoder();
    return crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"])
      .then(function (baseKey) {
        return crypto.subtle.deriveKey(
          { name: "PBKDF2", salt: salt, iterations: iters || PBKDF2_ITERS, hash: "SHA-256" },
          baseKey, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      });
  }

  function encryptString(passphrase, plaintext) {
    var salt = crypto.getRandomValues(new Uint8Array(16));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return deriveKey(passphrase, salt, PBKDF2_ITERS).then(function (key) {
      return crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key,
        new TextEncoder().encode(plaintext));
    }).then(function (ctBuf) {
      return {
        app: "TabbySync", enc: "v1", cipher: "AES-GCM", kdf: "PBKDF2-SHA256",
        iter: PBKDF2_ITERS, salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(ctBuf))
      };
    });
  }

  function decryptEnvelope(passphrase, env) {
    var iters;
    try { iters = env.iter === undefined ? 200000 : checkedIters(env.iter); }
    catch (e) { return Promise.reject(e); }
    var salt = ub64(env.salt), iv = ub64(env.iv), ct = ub64(env.ct);
    return deriveKey(passphrase, salt, iters).then(function (key) {
      return crypto.subtle.decrypt({ name: "AES-GCM", iv: iv }, key, ct);
    }).then(function (ptBuf) {
      return new TextDecoder().decode(ptBuf);
    });
  }

  function isEncrypted(obj) { return obj && obj.enc === "v1" && obj.ct; }

  // Same words as bookmarks/lib/sync.js — test/encryption-downgrade.test.js
  // holds the two together.
  var PLAINTEXT_REFUSED_MESSAGE = "Not read: the synced copy is not encrypted, but the password lock is on here. If you turned the lock off on another computer, turn it off here too. If you didn't, someone else may have written that file — save your password lock again in Options to replace it with an encrypted copy of this browser's data.";

  // ---- remote transport ------------------------------------------------------

  // Files are namespaced "tabs-<name>.json" so they share one destination +
  // token with the bookmarks engine ("bookmarks-<name>.json") without
  // colliding, regardless of which provider (self-hosted / Gist / JSONBin —
  // see shared/providers.js) that destination actually is.
  function remoteFileName(settings) {
    // Shared with the bookmarks engine's sanitizer so the same sync name
    // always produces the same filename-safe form on both sides, and
    // defensively re-sanitized here regardless of how syncKey got set.
    return "tabs-" + shared().sanitizeSyncName(settings.syncKey || "") + ".json";
  }

  function serialize(settings, state) {
    return JSON.stringify({
      app: "TabbySync",
      version: 1,
      key: settings.syncKey || "",
      updatedAt: state.updatedAt || Date.now(),
      deleted: state.deleted || {},
      trash: state.trash || [],
      trashDeleted: state.trashDeleted || {},
      groups: state.groups
    });
  }

  // Deterministic 32-bit hash (FNV-1a), used only as a stable id fallback
  // below — not for anything security-sensitive.
  function fnv1a(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return h.toString(36);
  }

  function parse(text) {
    var d = JSON.parse(text);
    var groups = d.groups || [];
    return {
      version: 1,
      updatedAt: d.updatedAt || 0,
      deleted: d.deleted || {},
      trash: Array.isArray(d.trash) ? d.trash : [],
      trashDeleted: d.trashDeleted || {},
      groups: groups.map(function (g) {
        // A group written by this extension always carries its own id —
        // makeGroup() sets one at creation and it's preserved verbatim on
        // every save/serialize. This fallback exists only for a genuinely
        // malformed or pre-id-scheme legacy entry, and it MUST be
        // deterministic: a fallback like uid()/Date.now() mints a fresh,
        // different value every single time the exact same file is parsed,
        // which breaks mergeStates' whole premise that a group's id
        // identifies "the same group" across pulls — the group would look
        // brand new on every sync, never stop needing a push, and the
        // state would never converge (every sync sees a "conflict",
        // indefinitely, even with only one device ever writing).
        var id = g.id || ("legacy-" + fnv1a(JSON.stringify({ name: g.name || "", tabs: (g.tabs || []).map(function (t) { return t.url; }) })));
        var createdAt = g.createdAt || 0; // not Date.now() — same determinism reasoning
        return {
          id: id,
          createdAt: createdAt,
          updatedAt: g.updatedAt || createdAt,
          name: g.name || "",
          locked: !!g.locked,
          pinned: !!g.pinned,
          order: (typeof g.order === "number") ? g.order : undefined,
          tabs: (g.tabs || []).map(function (t) {
            return { url: t.url, title: t.title || t.url, favIconUrl: t.favIconUrl || "" };
          })
        };
      })
    };
  }

  function getEtag() {
    return chrome.storage.local.get(ETAG_KEY).then(function (r) { return r[ETAG_KEY] || ""; });
  }
  function setEtag(etag) {
    var o = {}; o[ETAG_KEY] = etag || "";
    return chrome.storage.local.set(o);
  }

  function pullRemote(settings) {
    if (!providers().isConfigured(settings)) return Promise.resolve(null);
    return providers().get(settings, remoteFileName(settings)).then(function (r) {
      var text = (r && r.text != null) ? r.text.trim() : "";
      var etag = (r && r.etag) || "";
      if (!text) return null;
      var obj = null;
      try { obj = JSON.parse(text); } catch (e) { obj = null; }
      if (isEncrypted(obj)) {
        if (!settings.passphrase) {
          var e1 = new Error(tr("sync_tabs_need_pass", "Your synced tab lists are locked with a password. Type it under Password lock in Options to open them."));
          e1.needPass = true; throw e1;
        }
        return decryptEnvelope(settings.passphrase, obj)
          .then(function (json) { return { state: parse(json), etag: etag, encrypted: true }; })
          .catch(function (err) {
            if (err && (err.needPass || err.code === "KDF_REFUSED")) throw err;
            var e2 = new Error(tr("sync_tabs_bad_pass", "Wrong password: it doesn't open your synced tab lists. Use the one from your other computers. The locked copy is unchanged."));
            e2.badPass = true; throw e2;
          });
      }
      // A plaintext file while the password lock is on is refused, not
      // merged. AES-GCM only protects what it is asked to decrypt: accepting
      // plaintext here would let anyone who can write to the destination
      // (the server, GitHub, JSONBin, a leaked token) skip the encryption
      // entirely and inject whatever lists and URLs they like, which this
      // device would then merge in and re-encrypt as if they were its own.
      // Turning the lock on or off never reads through here — Options syncs
      // with the old passphrase first, then overwrites (pushLocalOverwrite).
      if (settings.passphrase) {
        var e3 = new Error(tr("sync_plaintext_refused", PLAINTEXT_REFUSED_MESSAGE));
        e3.plaintextRefused = true; throw e3;
      }
      return { state: parse(text), etag: etag, encrypted: false };
    });
  }

  function pushRemote(settings, state, etag) {
    if (!providers().isConfigured(settings)) return Promise.reject(new Error(tr("sync_tabs_no_destination", "No sync destination configured — pick one in Options.")));
    var bodyPromise = settings.passphrase
      ? encryptString(settings.passphrase, serialize(settings, state))
          .then(function (env) { return JSON.stringify(env); })
      : Promise.resolve(serialize(settings, state));

    return bodyPromise.then(function (body) {
      return providers().put(settings, remoteFileName(settings), body, etag);
    });
  }

  // ---- merge ---------------------------------------------------------------

  // A group's sort weight: explicit `order` if set, else newest-first fallback.
  function orderVal(g) {
    return (typeof g.order === "number") ? g.order : -g.createdAt;
  }
  // Pinned groups first; within each section by order; stable by createdAt.
  function compareGroups(a, b) {
    var pa = a.pinned ? 0 : 1, pb = b.pinned ? 0 : 1;
    if (pa !== pb) return pa - pb;
    var oa = orderVal(a), ob = orderVal(b);
    if (oa !== ob) return oa - ob;
    return b.createdAt - a.createdAt;
  }

  function mergeStates(local, remote, trashDays) {
    if (!remote) return { state: local, changed: false };
    var deleted = {};
    [local.deleted || {}, remote.deleted || {}].forEach(function (map) {
      Object.keys(map).forEach(function (id) {
        deleted[id] = Math.max(deleted[id] || 0, map[id]);
      });
    });
    var byId = {};
    function consider(g) {
      var prev = byId[g.id];
      if (!prev || g.updatedAt >= prev.updatedAt) byId[g.id] = g;
    }
    (local.groups || []).forEach(consider);
    (remote.groups || []).forEach(consider);

    var groups = [];
    Object.keys(byId).forEach(function (id) {
      var g = byId[id];
      var delTs = deleted[id];
      if (delTs && delTs >= g.updatedAt) return;
      groups.push(g);
    });
    groups.sort(compareGroups);

    // merge trash: union by tid, drop tombstoned, prune by age + cap
    var trashDeleted = {};
    [local.trashDeleted || {}, remote.trashDeleted || {}].forEach(function (map) {
      Object.keys(map).forEach(function (id) {
        trashDeleted[id] = Math.max(trashDeleted[id] || 0, map[id]);
      });
    });
    var trashById = {};
    (local.trash || []).concat(remote.trash || []).forEach(function (e) {
      if (e && e.tid && !trashById[e.tid]) trashById[e.tid] = e;
    });
    var cutoff = Date.now() - trashTtlMs(trashDays);
    var trash = Object.keys(trashById).map(function (k) { return trashById[k]; })
      .filter(function (e) { return !trashDeleted[e.tid]; })
      .filter(function (e) { return e.deletedAt >= cutoff; })
      .sort(function (a, b) { return b.deletedAt - a.deletedAt; })
      .slice(0, TRASH_MAX);
    Object.keys(trashDeleted).forEach(function (id) {
      if (trashDeleted[id] < cutoff) delete trashDeleted[id];
    });

    var merged = {
      version: 1, groups: groups, deleted: deleted,
      trash: trash, trashDeleted: trashDeleted,
      updatedAt: Math.max(local.updatedAt || 0, remote.updatedAt || 0)
    };
    var changed =
      JSON.stringify(stripVolatile(merged)) !== JSON.stringify(stripVolatile(local));
    return { state: merged, changed: changed };
  }

  function stripVolatile(state) {
    return {
      groups: (state.groups || []).map(function (g) {
        return {
          id: g.id, name: g.name, locked: g.locked,
          pinned: !!g.pinned, order: (typeof g.order === "number" ? g.order : null),
          tabs: g.tabs
        };
      }),
      trash: (state.trash || []).map(function (e) { return e.tid + "@" + e.deletedAt; }),
      trashDeleted: Object.keys(state.trashDeleted || {}).sort()
    };
  }
  function remoteDiffers(local, remote) {
    return JSON.stringify(stripVolatile(local)) !== JSON.stringify(stripVolatile(remote));
  }

  // ---- sync ----------------------------------------------------------------

  // Last sync outcome, so the popup can surface an error (mirrors the bookmarks
  // engine). Stored under its own key; changes here don't trigger a re-sync.
  var STATUS_KEY = "sl.tab.status";
  // `transient` marks an error that fixes itself (offline, a Wi-Fi sign-in
  // page; see shared/providers.js), so the next real error still notifies.
  // `since` is when the current run of failures began: it stays put while
  // retries keep failing, so a message the popup was told "Got it" about
  // stays dismissed until something new happens. `okAt` is the last sync
  // that worked; `at` is only the last attempt, failed or not.
  function setSyncStatus(status, error, transient) {
    return getSyncStatus().then(function (prev) {
      var now = Date.now();
      var o = {};
      o[STATUS_KEY] = {
        status: status,
        error: error || "",
        transient: !!transient,
        at: now,
        since: status === "error" ? ((prev.status === "error" && prev.since) || now) : 0,
        okAt: status === "ok" ? now : (prev.okAt || (prev.status === "ok" ? prev.at : 0)),
      };
      return chrome.storage.local.set(o);
    });
  }
  function getSyncStatus() {
    return chrome.storage.local.get(STATUS_KEY).then(function (r) {
      return r[STATUS_KEY] || { status: "never synced", error: "", at: 0 };
    });
  }

  // ---- per-device view state ----------------------------------------------

  // Which lists are collapsed on the tab-list page. Deliberately NOT part of
  // the synced state: whether a list is folded up is about the window in
  // front of you, not about the tabs themselves, and pushing it would make
  // every collapse on one machine a remote write that re-renders the page on
  // every other one. Its own local key, so a change here never trips the
  // state/settings watchers that trigger a reload or a sync.
  var UI_KEY = "sl.tab.ui";

  function getUiState() {
    return chrome.storage.local.get(UI_KEY).then(function (r) {
      var u = r[UI_KEY];
      return { collapsed: (u && Array.isArray(u.collapsed)) ? u.collapsed : [] };
    });
  }

  // `liveIds`, when given, prunes ids for lists that no longer exist — without
  // it this key would grow forever, remembering the fold state of every list
  // ever deleted.
  function saveUiState(ui, liveIds) {
    var collapsed = (ui && Array.isArray(ui.collapsed)) ? ui.collapsed : [];
    if (Array.isArray(liveIds)) {
      collapsed = collapsed.filter(function (id) { return liveIds.indexOf(id) >= 0; });
    }
    var o = {}; o[UI_KEY] = { collapsed: collapsed };
    return chrome.storage.local.set(o);
  }

  // Serialize calls so at most one doSync is ever actually talking to the
  // server at a time — without this, two triggers close together (a
  // manual click and schedulePush's own debounced auto-push, or two
  // automatic triggers) can each open their own doSync, and since even an
  // encrypted no-op write changes the file's bytes (fresh salt/IV every
  // time), any such overlap 412s: this extension racing against its own
  // writes, no second device involved at all.
  //
  // This queues rather than shares: an earlier version of this code made
  // an overlapping call return the ALREADY-RUNNING call's promise, which
  // broke manual "Sync now" — a click would just inherit whatever
  // automatic attempt happened to already be in flight instead of getting
  // its own attempt. Queuing instead means every call still gets its own
  // complete, independent doSync — settings and local state read fresh
  // at the moment it actually starts — just run one at a time rather than
  // overlapping.
  var syncQueue = Promise.resolve();
  function syncNow(force) {
    var result = syncQueue.then(function () {
      return getSettings().then(function (settings) {
        if (!settings.syncEnabled && !force) { setBadge("neutral"); return getState(); }
        if (!providers().isConfigured(settings)) { setBadge("neutral"); return getState(); }
        return doSync(settings, 0).then(function (st) {
          setBadge("ok");
          setSyncStatus("ok", "");
          return st;
        }).catch(function (e) {
          setBadge("err");
          var message = e && (e.message || String(e));
          var transient = !!(e && e.transient);
          // Snapshot BEFORE overwriting — only notify the transition into
          // error, never every retry of one that's already failing.
          var notified = settings.notifyErrors
            ? getSyncStatus().then(function (prev) {
                var N = self.TabbySyncNotify;
                if (N && N.shouldNotify(prev.status === "error", prev.transient, transient)) {
                  N.syncError("Tabs", message);
                }
              })
            : Promise.resolve();
          return notified.then(function () { return setSyncStatus("error", message, transient); })
            .then(function () { throw e; });
        });
      });
    });
    // Keep the queue moving regardless of this link's outcome — a failed
    // sync must not jam every sync after it. Swallowed here only for
    // sequencing; the real rejection is still delivered below.
    syncQueue = result.then(function () {}, function () {});
    return result;
  }

  function doSync(settings, attempt) {
    return Promise.all([getState(), pullRemote(settings)]).then(function (r) {
      var initialLocal = r[0];
      var pulled = r[1];
      var remote = pulled ? pulled.state : null;
      var etag = pulled ? pulled.etag : "";
      var afterPull = mergeStates(initialLocal, remote, settings.trashDays).state;

      // Re-read local storage right before writing. Pulling from the server
      // can take a while (network round trip), and in that window this same
      // page (or another open tab, or the background worker's own sync) may
      // have saved a newer local change — e.g. a delete that added a trash
      // entry. Merging the freshest local state against what we just pulled
      // folds any such change back in, instead of this write silently
      // clobbering it with the stale snapshot we started with.
      return getState().then(function (freshLocal) {
        var m = mergeStates(freshLocal, afterPull, settings.trashDays);

        var saveIfChanged = m.changed
          ? saveState(m.state, { skipPush: true })
          : Promise.resolve(m.state);

        return saveIfChanged.then(function () {
          // Force a re-write if the file's encryption state doesn't match our
          // current setting (e.g. we just turned encryption on or off).
          var wantEnc = !!settings.passphrase;
          var remoteEnc = pulled ? !!pulled.encrypted : false;
          var encMismatch = !!remote && remoteEnc !== wantEnc;
          var needPush = !remote || m.changed || remoteDiffers(m.state, remote) || encMismatch;
          if (!needPush) return setEtag(etag).then(function () { return m.state; });
          return pushRemote(settings, m.state, etag)
            .then(function (res) { return setEtag(res.etag).then(function () { return m.state; }); })
            .catch(function (e) {
              if (e.conflict && attempt < 1) return doSync(settings, attempt + 1);
              throw e;
            });
        });
      });
    });
  }

  // Overwrite the server file with our current local state, no pull/merge and
  // no If-Match. Used for encryption transitions (turn on/off, change phrase),
  // where reading the old remote may be impossible with the new passphrase.
  function pushLocalOverwrite() {
    return Promise.all([getSettings(), getState()]).then(function (r) {
      var settings = r[0], state = r[1];
      if (!providers().isConfigured(settings)) return state;
      return pushRemote(settings, state, "").then(function (res) {
        return setEtag(res.etag).then(function () { return state; });
      });
    });
  }

  function testConnection(settings) {
    if (!providers().isConfigured(settings)) return Promise.reject(new Error(tr("sync_tabs_not_configured", "Not configured yet — pick a sync method in Options.")));
    return providers().get(settings, remoteFileName(settings))
      .then(function (r) { return { status: (r && r.text != null) ? 200 : 404, ok: true }; })
      .catch(function (e) { return { status: 0, ok: false, error: e && e.message }; });
  }

  function schedulePush() {
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(function () {
      pushTimer = null;
      getSettings().then(function (settings) {
        if (!settings.syncEnabled || !providers().isConfigured(settings)) return;
        return syncNow().catch(function (e) {
          console.warn("[TabbySync] sync failed:", e && e.message);
        });
      });
    }, 1500);
  }

  // ---- trash (recovery history, part of synced state) ----------------------
  // Deleted groups/tabs are copied into state.trash so they can be restored.
  // Removals are tombstoned in state.trashDeleted so they don't resurrect on
  // sync. Both are capped by count and age.
  function pruneTrash(state, trashDays) {
    var cutoff = Date.now() - trashTtlMs(trashDays);
    state.trash = (state.trash || [])
      .filter(function (e) { return !state.trashDeleted[e.tid]; })
      .filter(function (e) { return e.deletedAt >= cutoff; })
      .sort(function (a, b) { return b.deletedAt - a.deletedAt; })
      .slice(0, TRASH_MAX);
    Object.keys(state.trashDeleted || {}).forEach(function (id) {
      if (state.trashDeleted[id] < cutoff) delete state.trashDeleted[id];
    });
    return state;
  }
  // entries: [{ kind:"group"|"tab", name, sourceName?, tabs:[...] }]
  function trashAdd(state, entries, trashDays) {
    if (!entries || !entries.length) return state;
    if (!state.trash) state.trash = [];
    if (!state.trashDeleted) state.trashDeleted = {};
    var now = Date.now();
    entries.forEach(function (e) {
      state.trash.unshift({
        tid: uid(), deletedAt: now,
        kind: e.kind || "group",
        name: e.name || "",
        sourceName: e.sourceName || "",
        tabs: (e.tabs || []).map(function (t) {
          return { url: t.url, title: t.title || t.url, favIconUrl: t.favIconUrl || "" };
        })
      });
    });
    return pruneTrash(state, trashDays);
  }
  function trashRemove(state, tid) {
    if (!state.trashDeleted) state.trashDeleted = {};
    state.trash = (state.trash || []).filter(function (x) { return x.tid !== tid; });
    state.trashDeleted[tid] = Date.now();
    return state;
  }
  function trashEmpty(state) {
    if (!state.trashDeleted) state.trashDeleted = {};
    (state.trash || []).forEach(function (x) { state.trashDeleted[x.tid] = Date.now(); });
    state.trash = [];
    return state;
  }

  // ---- import / export -----------------------------------------------------

  function exportJSON(settings, state) {
    return JSON.stringify(
      {
        app: "TabbySync", version: 1,
        key: (settings && settings.syncKey) || "",
        exportedAt: new Date().toISOString(),
        groups: state.groups
      },
      null, 2
    );
  }

  function importFromJSON(state, text) {
    var data = JSON.parse(text);
    var incoming = data.groups || data;
    if (!Array.isArray(incoming)) throw new Error(tr("sync_no_groups", "No groups found in file"));
    incoming.forEach(function (g) {
      var now = Date.now();
      state.groups.unshift({
        id: uid(), createdAt: g.createdAt || now, updatedAt: now,
        name: g.name || "", locked: !!g.locked, pinned: !!g.pinned,
        tabs: (g.tabs || []).map(function (t) {
          return { url: t.url, title: t.title || t.url, favIconUrl: t.favIconUrl || "" };
        })
      });
    });
    return state;
  }

  // Backup string: encrypted envelope when a passphrase is set, else plain JSON.
  function makeBackup(settings, state) {
    var plaintext = exportJSON(settings, state);
    if (settings && settings.passphrase) {
      return encryptString(settings.passphrase, plaintext).then(function (env) {
        return JSON.stringify(env, null, 2);
      });
    }
    return Promise.resolve(plaintext);
  }

  // Import a backup (plain JSON, encrypted envelope, or a URL list) into state.
  function importBackup(state, text, settings) {
    var trimmed = (text || "").trim();
    var obj = null;
    try { obj = JSON.parse(trimmed); } catch (e) { obj = null; }
    if (isEncrypted(obj)) {
      if (!settings || !settings.passphrase) {
        return Promise.reject(new Error(tr("sync_backup_needs_pass", "This backup is encrypted — set your passphrase in Options first.")));
      }
      return decryptEnvelope(settings.passphrase, obj)
        .then(function (json) { return importFromJSON(state, json); })
        .catch(function (err) {
          if (err && (err.code === "KDF_REFUSED" || /passphrase/i.test(err.message))) throw err;
          throw new Error(tr("sync_backup_bad_pass", "Wrong passphrase for this backup."));
        });
    }
    if (trimmed[0] === "{" || trimmed[0] === "[") return Promise.resolve(importFromJSON(state, trimmed));
    return Promise.resolve(importFromText(state, trimmed));
  }

  // Merge groups into state without creating duplicate links (matched by URL).
  // Existing links win; imported duplicates are skipped. Nothing is removed.
  function importMergeGroups(state, groups) {
    var seen = {};
    state.groups.forEach(function (g) { g.tabs.forEach(function (t) { seen[t.url] = true; }); });
    var added = 0, skipped = 0, newGroups = 0;
    // iterate reversed so the first imported group ends up on top
    (groups || []).slice().reverse().forEach(function (g) {
      var tabs = [];
      (g.tabs || []).forEach(function (t) {
        if (!t || !t.url) return;
        if (seen[t.url]) { skipped++; return; }
        seen[t.url] = true;
        tabs.push({ url: t.url, title: t.title || t.url, favIconUrl: t.favIconUrl || "" });
      });
      if (tabs.length) {
        state.groups.unshift({
          id: uid(), createdAt: g.createdAt || Date.now(), updatedAt: Date.now(),
          name: g.name || "", locked: !!g.locked, pinned: !!g.pinned, tabs: tabs
        });
        added += tabs.length; newGroups++;
      }
    });
    return { added: added, skipped: skipped, groups: newGroups };
  }

  function importMergeText(state, text) {
    var trimmed = (text || "").trim();
    var groups = [];
    var obj = null;
    try { obj = JSON.parse(trimmed); } catch (e) { obj = null; }
    if (obj) {
      groups = obj.groups || (Array.isArray(obj) ? obj : []);
    } else {
      // Plain URL list. One or more BLANK LINES split it into separate groups;
      // each block of consecutive URL lines becomes its own group.
      trimmed.split(/\r?\n[ \t]*\r?\n+/).forEach(function (block) {
        var tabs = [];
        block.split(/\r?\n/).forEach(function (line) {
          line = line.trim(); if (!line) return;
          var p = line.split("|");
          var url = p[0].trim(); var title = p.slice(1).join("|").trim();
          if (/^(https?|file|chrome):/i.test(url)) tabs.push({ url: url, title: title || url });
        });
        if (tabs.length) groups.push({ name: "", tabs: tabs });
      });
    }
    return importMergeGroups(state, groups);
  }

  // Merge-import a backup file: plain JSON, encrypted envelope, or URL list.
  function importBackupMerge(state, text, passphrase) {
    var trimmed = (text || "").trim();
    var obj = null;
    try { obj = JSON.parse(trimmed); } catch (e) { obj = null; }
    if (isEncrypted(obj)) {
      if (!passphrase) {
        return Promise.reject(new Error(tr("sync_backup_needs_backup_pass", "This backup is encrypted — enter the backup passphrase and use “Import encrypted backup”.")));
      }
      return decryptEnvelope(passphrase, obj)
        .then(function (json) { return importMergeText(state, json); })
        .catch(function (e) {
          if (e && (e.code === "KDF_REFUSED" || /passphrase|encrypted/i.test(e.message))) throw e;
          throw new Error(tr("sync_backup_bad_pass", "Wrong passphrase for this backup."));
        });
    }
    return Promise.resolve(importMergeText(state, trimmed));
  }

  function importFromText(state, text) {
    // One or more BLANK LINES split the pasted list into separate groups; each
    // block of consecutive URL lines becomes its own group (added top-first).
    var blocks = (text || "").replace(/^\s+|\s+$/g, "").split(/\r?\n[ \t]*\r?\n+/);
    blocks.slice().reverse().forEach(function (block) {
      var tabs = [];
      block.split(/\r?\n/).forEach(function (line) {
        line = line.trim();
        if (!line) return;
        var parts = line.split("|");
        var url = parts[0].trim();
        var title = parts.slice(1).join("|").trim();
        if (/^https?:\/\//i.test(url) || /^chrome/i.test(url) || /^file:/i.test(url)) {
          tabs.push({ url: url, title: title || url, favIconUrl: "" });
        }
      });
      if (tabs.length) addGroup(state, tabs, "");
    });
    return state;
  }

  // ---- what a list may make the browser do ---------------------------------
  //
  // A tab list arrives from the sync destination, and anyone who can write
  // there (the server, GitHub, JSONBin, whoever holds the token — or, with
  // the password lock off, anyone at all on a leaky server) decides what is
  // in it. Two things in it are acted on without anyone choosing a link:
  //
  //  * Restoring opens every URL in a list. A script or inline-document URL
  //    is not a page anyone saved — it is code or content written by whoever
  //    wrote the file — so those are never opened. Everything a browser tab
  //    can really hold (web pages, file:, chrome:, about:) still is.
  //  * Each row shows a favicon by loading favIconUrl. Only https: and inline
  //    data:image/ icons are loaded; anything else (http:, file:, a local
  //    network address over another scheme) falls back to the grey square.
  var NEVER_OPEN = /^(?:javascript|data|vbscript|blob):$/;

  function openableUrl(url) {
    if (typeof url !== "string" || !url) return false;
    var u;
    // The URL parser strips the tabs, newlines and leading spaces that
    // browsers also ignore, so "java\tscript:" is caught as itself.
    try { u = new URL(url); } catch (e) { return false; }
    return !NEVER_OPEN.test(u.protocol);
  }

  function displayableFavicon(url) {
    if (typeof url !== "string" || !url) return "";
    if (/^data:image\/(?:png|x-icon|vnd\.microsoft\.icon|gif|jpeg|webp|svg\+xml)[;,]/i.test(url)) return url;
    try { return new URL(url).protocol === "https:" ? url : ""; } catch (e) { return ""; }
  }

  var TabbySync = {
    STATE_KEY: STATE_KEY,
    STATUS_KEY: STATUS_KEY,
    UI_KEY: UI_KEY,
    emptyState: emptyState,
    uid: uid,
    slugify: slugify,
    getState: getState,
    saveState: saveState,
    addGroup: addGroup,
    makeGroup: makeGroup,
    touchGroup: touchGroup,
    removeGroup: removeGroup,
    compareGroups: compareGroups,
    orderVal: orderVal,
    dedupeTabsForStash: dedupeTabsForStash,
    parseBlocklist: parseBlocklist,
    isBlockedUrl: isBlockedUrl,
    filterBlocked: filterBlocked,
    removeDuplicates: removeDuplicates,
    getSettings: getSettings,
    setSettings: setSettings,
    pullRemote: pullRemote,
    pushRemote: pushRemote,
    mergeStates: mergeStates,
    syncNow: syncNow,
    getSyncStatus: getSyncStatus,
    getUiState: getUiState,
    saveUiState: saveUiState,
    pushLocalOverwrite: pushLocalOverwrite,
    testConnection: testConnection,
    schedulePush: schedulePush,
    exportJSON: exportJSON,
    importFromJSON: importFromJSON,
    importFromText: importFromText,
    makeBackup: makeBackup,
    importBackup: importBackup,
    importBackupMerge: importBackupMerge,
    importMergeText: importMergeText,
    pruneTrash: pruneTrash,
    trashAdd: trashAdd,
    trashRemove: trashRemove,
    trashEmpty: trashEmpty,
    encryptString: encryptString,
    decryptEnvelope: decryptEnvelope,
    isEncrypted: isEncrypted,
    openableUrl: openableUrl,
    displayableFavicon: displayableFavicon
  };

  if (typeof self !== "undefined") self.TabbySync = TabbySync;
  if (typeof window !== "undefined") window.TabbySync = TabbySync;
  if (typeof module !== "undefined" && module.exports) module.exports = TabbySync;
})();
