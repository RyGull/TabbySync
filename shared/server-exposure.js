// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// server-exposure.js — is a self-hosted tabbysync.php folder giving away
// what it is supposed to protect?
//
// Two ways it can, both outside anything a new bundle can fix on its own:
//
//   * INSTALL.txt. Bundles before 1.7.0 wrote the access code into it, and
//     it is uploaded into the same web folder as the script, where nothing
//     stopped the server handing it out. Everyone who uploaded one of those
//     is still serving their token until they delete the file — a fresh
//     bundle only helps people who download it.
//   * data/*.json. The folder is protected by .htaccess alone, which nginx,
//     Caddy and IIS ignore, as does Apache with AllowOverride None. There the
//     synced files are readable by anyone who guesses the sync name.
//
// So ask the server the way a stranger would: plain GETs with no token and no
// cookies, to the URLs the generated bundle's layout puts those files at.
// Only the configured server is contacted, and nothing is sent to it but the
// request itself. A request that fails, is refused or returns something that
// isn't ours counts as "not exposed" — this reports what it can prove, never
// a guess.
//
// Classic IIFE -> self.TabbySyncServerExposure, like the rest of shared/.
(function () {
  "use strict";

  // The URLs to probe, or null when the server isn't the generated
  // tabbysync.php (any other endpoint has its own layout, which this can't
  // know anything about).
  function probeUrls(serverUrl, syncName) {
    var u;
    try { u = new URL(serverUrl); } catch (e) { return null; }
    if (!/^https?:$/.test(u.protocol) || !/\.php$/i.test(u.pathname)) return null;
    var dir = new URL(".", u);
    return {
      install: new URL("INSTALL.txt", dir).href,
      data: syncName
        ? ["bookmarks-", "tabs-"].map(function (p) {
            return new URL("data/" + encodeURIComponent(p + syncName + ".json"), dir).href;
          })
        : [],
    };
  }

  // One of the two engines' files, plain or encrypted — not a host's generic
  // JSON error page.
  function looksLikeSyncFile(text) {
    var j;
    try { j = JSON.parse(text); } catch (e) { return false; }
    if (!j || typeof j !== "object") return false;
    if (j.app === "TabbySync") return true;                          // tabs, plain or encrypted
    if (j.enc === true && typeof j.ct === "string") return true;     // bookmarks, encrypted
    return j.type === "folder" && Array.isArray(j.children);         // bookmarks, plain
  }

  // GET with no token and no cookies. Resolves to the body when the server
  // answered 2xx, or null for anything else, a network error included.
  function anonymousGet(fetchFn, url) {
    return Promise.resolve()
      .then(function () {
        return fetchFn(url, { method: "GET", cache: "no-store", credentials: "omit" });
      })
      .then(function (res) { return res && res.ok ? res.text() : null; })
      .catch(function () { return null; });
  }

  // { checked, installLeaksToken, readableData: [url, ...] }
  function checkServerExposure(opts, fetchFn) {
    fetchFn = fetchFn || fetch;
    var urls = probeUrls(opts.serverUrl, opts.syncName);
    if (!urls) return Promise.resolve({ checked: false, installLeaksToken: false, readableData: [] });
    var token = opts.token || "";
    return Promise.all([
      anonymousGet(fetchFn, urls.install),
      Promise.all(urls.data.map(function (u) { return anonymousGet(fetchFn, u); })),
    ]).then(function (r) {
      var installText = r[0];
      var dataTexts = r[1];
      return {
        checked: true,
        // Only the token itself proves the leak. A host that answers every
        // missing file with a 200 page must not trigger "rotate your token".
        installLeaksToken: !!(token && installText && installText.indexOf(token) !== -1),
        readableData: urls.data.filter(function (u, i) {
          return dataTexts[i] != null && looksLikeSyncFile(dataTexts[i]);
        }),
      };
    });
  }

  // Plain-language warnings for a result, most urgent first. Empty when
  // there is nothing to say.
  // In the language the user chose (shared/i18n.js); English without it.
  function tr(key, en, subs) {
    var I = self.TabbySyncI18n;
    if (I) return I.t(key, subs);
    if (subs != null && !Array.isArray(subs)) subs = [subs];
    return en.replace(/\$([1-9])/g, function (m, d) { return subs && subs[d - 1] != null ? String(subs[d - 1]) : ""; });
  }

  function describe(result, serverUrl) {
    var out = [];
    if (!result || !result.checked) return out;
    var urls = probeUrls(serverUrl, "") || { install: "INSTALL.txt" };
    if (result.installLeaksToken) {
      out.push(tr("exposure_token", "Your access code is public: $1 can be opened by anyone and " +
        "contains it. Delete INSTALL.txt from your server, then make a new access code " +
        "(Options → “Don't have that file yet?” → Make a new one), upload the new file " +
        "and use the new code on every computer. The old one may already have been read.", urls.install));
    }
    if (result.readableData.length) {
      out.push(tr("exposure_data", "Your synced data can be read without the access code: $1. " +
        "Your web server is ignoring the .htaccess guard " +
        "(nginx, Caddy and IIS always do). Block the data/ folder in your server's own " +
        "configuration, and turn on the password lock so the files are unreadable even if " +
        "they are fetched.", result.readableData.join(", ")));
    }
    return out;
  }

  // For the background worker: check whatever self-hosted server is saved,
  // and raise a notification for anything found. Used once after an update,
  // so people who never reopen Options still hear about it.
  function checkConfiguredServer(fetchFn) {
    var SL = self.TabbySyncConfig;
    return SL.getConfig().then(function (c) {
      if (c.provider !== "custom" || !c.serverUrl || !c.customToken) return null;
      return checkServerExposure({
        serverUrl: c.serverUrl,
        token: c.customToken,
        syncName: SL.sanitizeSyncName(c.customSyncName || ""),
      }, fetchFn).then(function (result) {
        var warnings = describe(result, c.serverUrl);
        if (warnings.length) {
          console.warn("[TabbySync] " + warnings.join(" "));
          notify(result.installLeaksToken
            ? tr("exposure_token_title", "TabbySync — your access code is public")
            : tr("exposure_data_title", "TabbySync — your synced data is public"), warnings[0]);
        }
        return result;
      });
    });
  }

  function notify(title, message) {
    if (!(self.chrome && chrome.notifications && chrome.notifications.create)) return;
    try {
      chrome.notifications.create("tabbysync-server-exposure-" + Date.now(), {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
        title: title,
        message: message,
      }, function () { void chrome.runtime.lastError; });
    } catch (e) { /* notifications unavailable in this context — not fatal */ }
  }

  self.TabbySyncServerExposure = {
    probeUrls: probeUrls,
    looksLikeSyncFile: looksLikeSyncFile,
    checkServerExposure: checkServerExposure,
    describe: describe,
    checkConfiguredServer: checkConfiguredServer,
  };
})();
