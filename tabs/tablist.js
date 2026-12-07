// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

/* TabbySync — tab-list page (single list per install). */
(function () {
  "use strict";

  var state = TabbySync.emptyState();
  var settings = null;

  var listEl = document.getElementById("list");
  var statusEl = document.getElementById("status-block");
  var suppressReload = false;
  var searchQuery = "";
  var countsOverride = null; // set while a search is active; null shows the normal tab/group counts
  // Ids of the lists folded up right now. Held as a Set for the rendering
  // path and written back to chrome.storage.local (see persistUi) so the page
  // opens the way you left it — the whole point of folding a long page up.
  var collapsed = new Set();

  // ---- utilities -----------------------------------------------------------

  function hostname(url) {
    try { return new URL(url).hostname.replace(/^www\./, ""); }
    catch (e) { return ""; }
  }
  function formatDate(ts) {
    var d = new Date(ts);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) +
      " · " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  function totals() {
    var tabs = 0;
    state.groups.forEach(function (g) { tabs += g.tabs.length; });
    return { tabs: tabs, groups: state.groups.length };
  }
  function groupById(id) { return state.groups.find(function (g) { return g.id === id; }); }
  function sortedGroups() { return state.groups.slice().sort(TabbySync.compareGroups); }

  // ---- persistence ---------------------------------------------------------

  function persist() {
    suppressReload = true;
    // Local save only — this always succeeds almost instantly, so it isn't
    // meaningful "sync" status. The status block reflects the real remote
    // sync outcome instead (see renderStatusBlock), which lands a moment
    // later via the debounced background push.
    TabbySync.saveState(state).catch(function () {})
      .finally(function () { setTimeout(function () { suppressReload = false; }, 200); });
  }

  // Fold state is per-device and never synced, so it saves on its own rather
  // than riding along with persist() — collapsing a list is not an edit to
  // the list, and shouldn't queue a push to the server.
  function persistUi() {
    var live = state.groups.map(function (g) { return g.id; });
    TabbySync.saveUiState({ collapsed: Array.from(collapsed) }, live).catch(function () {});
  }

  function isCollapsed(gid) { return collapsed.has(gid); }

  function toggleCollapsed(gid) {
    if (collapsed.has(gid)) collapsed.delete(gid); else collapsed.add(gid);
    persistUi();
    render();
  }

  // True when every list is already folded, which is what the toolbar button
  // reads off to decide whether it says Collapse all or Expand all.
  function allCollapsed() {
    return state.groups.length > 0 && state.groups.every(function (g) { return collapsed.has(g.id); });
  }

  function setAllCollapsed(on) {
    collapsed = new Set(on ? state.groups.map(function (g) { return g.id; }) : []);
    persistUi();
    render();
  }

  function syncFoldAllButton() {
    var b = document.getElementById("fold-all");
    if (!b) return;
    b.disabled = !state.groups.length;
    var fold = !allCollapsed();
    b.textContent = fold ? "Collapse all" : "Expand all";
    b.title = fold
      ? "Fold every list up so you can see them all at once"
      : "Open every list back up";
  }

  // ---- status block (profile / encryption / sync status) -------------------

  function encryptionOn() { return !!(settings && settings.passphrase); }
  function profileLabel() {
    if (settings && settings.syncKey) return settings.syncKey;
    // No functional sync name (e.g. JSONBin, which has one profile per key)
    // — prefer the cosmetic profile label the user set for it, then fall
    // back to naming the sync method instead of showing a blank name.
    if (settings && settings.profileLabel) return settings.profileLabel;
    try { return self.TabbySyncProviders.providerMeta(settings && settings.provider).label; }
    catch (e) { return "Profile"; }
  }
  function countsLabel() {
    var t = totals();
    return t.tabs === 0 ? "no lists yet" :
      t.tabs + " tab" + (t.tabs === 1 ? "" : "s") + " in " +
      t.groups + " list" + (t.groups === 1 ? "" : "s");
  }

  // Where the data goes, named the way the settings page asks the question.
  var DEST_NAME = { custom: "your website", gist: "your GitHub", jsonbin: "free storage" };
  function destName() {
    try { return DEST_NAME[settings && settings.provider] || DEST_NAME.custom; }
    catch (e) { return DEST_NAME.custom; }
  }
  function isSyncConfigured() {
    try { return !!(settings && self.TabbySyncProviders && self.TabbySyncProviders.isConfigured(settings)); }
    catch (e) { return false; }
  }
  function setCountsDisplay(text) {
    var c = statusEl && statusEl.querySelector(".status-count");
    if (c) c.textContent = text;
  }
  // Rebuilds the whole status block from the real, persisted sync status
  // (TabbySync.getSyncStatus()) plus current settings — not from whether the
  // last local edit merely saved, which is a different (and always-succeeds)
  // thing.
  function renderStatusBlock() {
    if (!statusEl) return;
    TabbySync.getSyncStatus().then(function (st) {
      // Before any sync is set up the lists live only in this browser, and
      // the band must say so — "Saved to your website" with no website set up
      // reads as if the data were already safe somewhere else.
      var configured = isSyncConfigured();
      var kind = st.status === "ok" ? "ok" : st.status === "error" ? "err" : "setup";
      var headline = !configured && st.status !== "error" ? "Not syncing yet."
        : st.status === "ok" ? "Everything is saved."
          : st.status === "error" ? "The last save didn't work."
            : "Nothing has been saved yet.";

      statusEl.className = "band " + kind;
      statusEl.title = (st.status === "error" && st.error) ? st.error : "";
      statusEl.innerHTML = "";
      statusEl.appendChild(el("span", "band-mark",
        st.status === "ok" ? "✓" : st.status === "error" ? "!" : "·"));

      var text = el("span", "band-text");
      text.appendChild(el("span", "band-line1", headline));

      // Line two is the detail, assembled from what is actually true: where
      // it goes, what it is shared as, whether it is locked, and when it last
      // went. An error puts the reason here instead — a page that says
      // something failed and not why is just an unhappy face.
      var line2 = el("span", "band-line2");
      if (st.status === "error" && st.error) {
        line2.textContent = st.error;
      } else if (!configured) {
        line2.appendChild(document.createTextNode(
          "Your lists are only on this computer until you choose where to keep them. "));
        var setup = el("a", "band-link", "Set up sync →");
        setup.href = chrome.runtime.getURL("options.html?wizard=1");
        setup.target = "_blank";
        line2.appendChild(setup);
      } else {
        var bits = ["Saved to " + destName()];
        if (settings && settings.syncKey) bits.push("shared as “" + settings.syncKey + "”");
        bits.push(encryptionOn() ? "password lock on" : "no password lock");
        if (st.at) bits.push("last synced " + formatDate(st.at));
        line2.textContent = bits.join(" · ");
      }
      text.appendChild(line2);
      statusEl.appendChild(text);

      var count = el("span", "band-count", countsOverride != null ? countsOverride : countsLabel());
      count.className = "band-count status-count";
      statusEl.appendChild(count);
    });
  }
  // Immediate feedback for a manually-triggered sync; renderStatusBlock()
  // (called once the request settles) replaces it with the real outcome.
  function setSyncBusy(on) {
    if (!statusEl) return;
    if (!on) { renderStatusBlock(); return; }
    statusEl.classList.add("busy");
    var line = statusEl.querySelector(".band-line1");
    if (line) line.textContent = "Saving…";
  }

  // ---- actions -------------------------------------------------------------

  // ---- opening a lot of tabs at once ---------------------------------------
  //
  // "Reopen everything" against a few hundred saved tabs will try to open a
  // few hundred tabs, which is enough to take a machine down — reported by
  // someone who nearly lost theirs to a single click. Three things guard it
  // now: it asks before opening more than a handful, it offers to open only
  // the first few, and whatever you choose is opened in small batches you can
  // stop partway.
  var BULK_WARN_AT = 15;   // open up to this many without asking
  var BULK_FIRST_N = 25;   // what "just some of them" means
  var BATCH_SIZE = 5;      // tabs created per tick
  var BATCH_PAUSE = 140;   // ms between ticks — keeps the browser answering

  var bulkOverlay = document.getElementById("bulk-overlay");
  var bulkStop = false;

  /**
   * Asks how many to open. Resolves with a limit (a number), or null if the
   * answer was "don't". Anything at or under BULK_WARN_AT skips the question.
   */
  function askHowMany(total, what) {
    if (total <= BULK_WARN_AT) return Promise.resolve(total);
    return new Promise(function (resolve) {
      var some = Math.min(BULK_FIRST_N, total);
      document.getElementById("bulk-title").textContent = "Open " + total + " tabs?";
      document.getElementById("bulk-msg").textContent =
        what + " would open " + total + " tabs at once. That is enough to make most " +
        "browsers crawl, and can run the machine out of memory. Nothing is removed from " +
        "your lists either way.";
      document.getElementById("bulk-some").textContent = "Open the first " + some;
      document.getElementById("bulk-all").textContent = "Open all " + total;
      document.getElementById("bulk-choices").hidden = false;
      document.getElementById("bulk-progress").hidden = true;
      bulkOverlay.classList.add("show");

      function done(value) {
        document.getElementById("bulk-some").onclick = null;
        document.getElementById("bulk-all").onclick = null;
        document.getElementById("bulk-cancel").onclick = null;
        resolve(value);
      }
      document.getElementById("bulk-some").onclick = function () { done(some); };
      document.getElementById("bulk-all").onclick = function () { done(total); };
      document.getElementById("bulk-cancel").onclick = function () {
        bulkOverlay.classList.remove("show");
        done(null);
      };
    });
  }

  /** Creates tabs a few at a time, so the browser stays usable and Stop works. */
  function createInBatches(urls, onTab) {
    urls = urls.filter(TabbySync.openableUrl);
    bulkStop = false;
    var showProgress = urls.length > BULK_WARN_AT;
    if (showProgress) {
      document.getElementById("bulk-choices").hidden = true;
      document.getElementById("bulk-progress").hidden = false;
      document.getElementById("bulk-stop").onclick = function () { bulkStop = true; };
      bulkOverlay.classList.add("show");
    }
    var i = 0;
    return new Promise(function (resolve) {
      (function tick() {
        if (bulkStop || i >= urls.length) {
          bulkOverlay.classList.remove("show");
          resolve({ opened: i, stopped: bulkStop });
          return;
        }
        var end = Math.min(i + BATCH_SIZE, urls.length);
        for (; i < end; i++) {
          try {
            var created = chrome.tabs.create({ url: urls[i], active: false });
            if (onTab && created && typeof created.then === "function") created.then(onTab, function () {});
          } catch (e) { /* one bad URL shouldn't stop the rest */ }
        }
        if (showProgress) {
          document.getElementById("bulk-count").textContent =
            "Opened " + i + " of " + urls.length + "…";
        }
        setTimeout(tick, BATCH_PAUSE);
      })();
    });
  }

  // ---- "save and close N tabs?" ---------------------------------------------
  //
  // Shown when the background worker's stash() is about to save+close more
  // tabs than the configured threshold (Options > Tabs > More options,
  // "Ask before saving & closing more than ___ tabs"). Triggered by the URL
  // this page was opened/updated with (?confirmId=...&count=...) rather than
  // a live runtime message — a freshly created tab's script hasn't
  // necessarily run yet by the time the background worker would want to
  // send one, so reading it from the page's own URL on load has no such
  // race. The answer goes back as a runtime message the background worker
  // is already listening for (tabs/background-core.js's resolveStashConfirm()).
  var stashConfirmOverlay = document.getElementById("stash-confirm-overlay");

  function maybeShowStashConfirm() {
    var params = new URLSearchParams(location.search);
    var confirmId = params.get("confirmId");
    if (!confirmId) return;
    var count = parseInt(params.get("count"), 10) || 0;

    // Clear it immediately so a manual reload of this tab doesn't re-ask a
    // question that's already been answered.
    history.replaceState(null, "", location.pathname);

    document.getElementById("stash-confirm-title").textContent = "Save and close " + count + " tabs?";
    document.getElementById("stash-confirm-msg").textContent =
      "This saves " + count + " tabs from that window as a new list, then closes them.";
    document.getElementById("stash-confirm-remember").checked = false;
    stashConfirmOverlay.classList.add("show");

    function respond(proceed) {
      stashConfirmOverlay.classList.remove("show");
      var remember = document.getElementById("stash-confirm-remember").checked;
      document.getElementById("stash-confirm-save").onclick = null;
      document.getElementById("stash-confirm-cancel").onclick = null;
      Promise.resolve(chrome.runtime.sendMessage({
        type: "sl-stash-confirm-result", confirmId: confirmId, proceed: proceed, remember: remember
      })).catch(function () {});
    }
    document.getElementById("stash-confirm-save").onclick = function () { respond(true); };
    document.getElementById("stash-confirm-cancel").onclick = function () { respond(false); };
  }

  function openTabs(urls, active) {
    urls.filter(TabbySync.openableUrl).forEach(function (url, i) {
      try { chrome.tabs.create({ url: url, active: !!active && i === 0 }); } catch (e) {}
    });
  }

  // Open one link in a background tab, keeping focus on the tab-list page.
  function openBackground(url) {
    if (!TabbySync.openableUrl(url)) return;
    try { chrome.tabs.create({ url: url, active: false }); } catch (e) {}
  }

  // Open the URLs and put them in a native browser tab group named `title`.
  // Falls back to plain tabs if the tabGroups API isn't available.
  // Resolves with { opened, stopped } like createInBatches, so every restore
  // path can tell a finished restore from one that was stopped partway.
  function openTabsGrouped(urls, title, color) {
    if (!urls.length) return Promise.resolve({ opened: 0, stopped: false });
    if (!chrome.tabs || !chrome.tabs.group) return createInBatches(urls);

    var ids = [];
    return createInBatches(urls, function (tab) {
      if (tab && typeof tab.id === "number") ids.push(tab.id);
    }).then(function (res) {
      if (!ids.length) return res;
      try {
        chrome.tabs.group({ tabIds: ids }, function (groupId) {
          if (chrome.runtime.lastError || groupId == null) return;
          if (chrome.tabGroups && chrome.tabGroups.update) {
            var props = {};
            if (title) props.title = title.slice(0, 60);
            if (color) props.color = color;
            if (Object.keys(props).length) {
              try { chrome.tabGroups.update(groupId, props, function () { void chrome.runtime.lastError; }); }
              catch (e) {}
            }
          }
        });
      } catch (e) { /* grouping unsupported on this browser */ }
      return res;
    });
  }

  function groupLabel(g) { return g.name || formatDate(g.createdAt); }
  // Whether restoring should also remove the link(s) from the list.
  // Default OFF (restoring keeps the link); toggled in the toolbar / Options.
  function removeOnRestore() { return !!(settings && settings.removeOnRestore); }
  // How long "Recently deleted" keeps a deleted list, for the copy that says
  // so — Options > Tabs > More options, defaulting to 30 like the trash
  // pruning itself (TabbySync.trashAdd's own default) does before load.
  function trashDaysLabel() {
    var n = settings && settings.trashDays;
    return (typeof n === "number" && n > 0 ? n : 30);
  }

  // After a tab has been opened (restored), remove it from the list if the
  // "remove after restore" setting is on and its group isn't locked.
  function removeTabAfterRestore(gid, index) {
    var g = groupById(gid); if (!g || g.locked) return;
    if (!removeOnRestore()) return;
    g.tabs.splice(index, 1); TabbySync.touchGroup(g);
    if (!g.tabs.length) TabbySync.removeGroup(state, gid);
    persist(); render();
  }

  function restoreTab(gid, index) {
    var g = groupById(gid); if (!g) return;
    var tab = g.tabs[index]; if (!tab) return;
    if (!TabbySync.openableUrl(tab.url)) return; // never opened, so never "restored" either
    openTabs([tab.url], true);
    removeTabAfterRestore(gid, index);
  }
  // asGroupOverride: true = force tab group, false = force loose tabs,
  // undefined = use the Options default.
  function restoreGroup(gid, asGroupOverride) {
    var g = groupById(gid); if (!g) return;
    var urls = g.tabs.map(function (t) { return t.url; });
    var asGroup = typeof asGroupOverride === "boolean"
      ? asGroupOverride
      : !!(settings && settings.restoreAsGroup);

    return askHowMany(urls.length, "Reopening this list").then(function (limit) {
      if (!limit) return;
      var take = urls.slice(0, limit);
      if (asGroup) return openTabsGrouped(take, groupLabel(g)).then(function (r) { finish(r); });
      return createInBatches(take).then(finish);
    });

    // Only clear the list when everything in it actually opened: a stopped or
    // partial restore that deleted the list anyway would lose the rest.
    function finish(res) {
      var complete = res && !res.stopped && res.opened === urls.length;
      if (complete && !g.locked && removeOnRestore()) {
        TabbySync.removeGroup(state, gid); persist(); render();
      }
    }
  }
  function copyTab(t) { return { url: t.url, title: t.title || t.url, favIconUrl: t.favIconUrl || "" }; }
  function groupLabelSafe(g) { return g.name || formatDate(g.createdAt); }

  function deleteTab(gid, index) {
    var g = groupById(gid); if (!g || g.locked) return; // locked groups are protected
    var tab = g.tabs[index];
    if (tab) TabbySync.trashAdd(state, [{ kind: "tab", name: tab.title || tab.url, sourceName: groupLabelSafe(g), tabs: [copyTab(tab)] }], settings && settings.trashDays);
    g.tabs.splice(index, 1); TabbySync.touchGroup(g);
    if (!g.tabs.length) TabbySync.removeGroup(state, gid);
    persist(); render();
  }
  function deleteGroup(gid) {
    var g = groupById(gid); if (!g || g.locked) return; // must unlock first
    TabbySync.trashAdd(state, [{ kind: "group", name: groupLabelSafe(g), tabs: g.tabs.map(copyTab) }], settings && settings.trashDays);
    TabbySync.removeGroup(state, gid); persist(); render();
  }
  function toggleLock(gid) {
    var g = groupById(gid); if (!g) return;
    g.locked = !g.locked; TabbySync.touchGroup(g); persist(); render();
  }
  function togglePin(gid) {
    var g = groupById(gid); if (!g) return;
    g.pinned = !g.pinned;
    // place it at the top of the section it just joined
    var minOrder = 0;
    state.groups.forEach(function (x) {
      if (x.id !== gid && !!x.pinned === !!g.pinned) minOrder = Math.min(minOrder, TabbySync.orderVal(x));
    });
    g.order = minOrder - 1;
    TabbySync.touchGroup(g); persist(); render();
  }
  function renameGroup(gid, name) {
    var g = groupById(gid); if (!g) return;
    if (g.name === name) return;
    g.name = name; TabbySync.touchGroup(g); persist();
  }
  function restoreAll() {
    if (!state.groups.length) return;
    var groups = sortedGroups();
    var total = 0;
    groups.forEach(function (g) { total += g.tabs.length; });

    return askHowMany(total, "Reopening everything").then(function (limit) {
      if (!limit) return;

      var asGroup = !!(settings && settings.restoreAsGroup);
      if (asGroup) {
        // Whole lists at a time, so each one still arrives as its own browser
        // tab group; stop once the limit is reached rather than splitting one.
        var colors = ["blue", "green", "red", "yellow", "purple", "cyan", "orange", "pink"];
        var budget = limit, opened = 0, i = 0;
        return (function next() {
          if (i >= groups.length || budget <= 0 || bulkStop) {
            return Promise.resolve({ opened: opened, stopped: bulkStop });
          }
          var g = groups[i], take = g.tabs.slice(0, budget).map(function (t) { return t.url; });
          i++; budget -= take.length; opened += take.length;
          return openTabsGrouped(take, groupLabel(g), colors[(i - 1) % colors.length]).then(next);
        })().then(finish);
      }

      var urls = [];
      groups.forEach(function (g) { g.tabs.forEach(function (t) { urls.push(t.url); }); });
      return createInBatches(urls.slice(0, limit)).then(finish);
    });

    // Same rule as one list: clear only what fully opened. Anything less and
    // the lists stay exactly as they were.
    function finish(res) {
      var complete = res && !res.stopped && res.opened === total;
      if (!complete || !removeOnRestore()) return;
      var keep = state.groups.filter(function (g) { return g.locked; });
      state.groups.forEach(function (g) { if (!g.locked) state.deleted[g.id] = Date.now(); });
      state.groups = keep;
      persist(); render();
    }
  }
  function deleteAllUnlocked() {
    var unlocked = state.groups.filter(function (g) { return !g.locked; });
    if (!unlocked.length) return;
    if (!confirm("Delete all " + unlocked.length + " unlocked list" + (unlocked.length === 1 ? "" : "s") +
      "? Locked lists are kept, and you can get these back from “Recently deleted” for " + trashDaysLabel() + " days.")) return;
    TabbySync.trashAdd(state, unlocked.map(function (g) {
      return { kind: "group", name: groupLabelSafe(g), tabs: g.tabs.map(copyTab) };
    }), settings && settings.trashDays);
    var locked = state.groups.filter(function (g) { return g.locked; });
    state.groups.forEach(function (g) { if (!g.locked) state.deleted[g.id] = Date.now(); });
    state.groups = locked;
    persist(); render();
  }

  // ---- drag & drop ---------------------------------------------------------

  var dragCtx = null;       // dragging a single tab
  var dragGroupCtx = null;  // dragging a whole group

  function onGroupDragStart(e, gid) {
    dragGroupCtx = { gid: gid };
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", "group"); } catch (x) {}
    e.stopPropagation();
  }

  function onDragStart(e) {
    var li = e.target.closest("li.tab"); if (!li) return;
    dragCtx = { gid: li.dataset.gid, idx: parseInt(li.dataset.idx, 10) };
    li.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", "tab"); } catch (x) {}
  }
  function clearDropMarks() {
    document.querySelectorAll(".drop-before,.drop-after")
      .forEach(function (n) { n.classList.remove("drop-before", "drop-after"); });
  }

  // Reorder a whole group (and move it between the pinned/unpinned sections).
  function onGroupDrop(e) {
    var targetEl = e.target.closest(".group");
    clearDropMarks();
    var moved = groupById(dragGroupCtx.gid);
    dragGroupCtx = null;
    if (!moved || !targetEl) { return; }
    var target = groupById(targetEl.dataset.gid);
    if (!target || target.id === moved.id) { render(); return; }

    var rect = targetEl.getBoundingClientRect();
    var below = e.clientY > rect.top + rect.height / 2;
    moved.pinned = !!target.pinned; // adopt the section you dropped into

    var section = sortedGroups().filter(function (g) {
      return !!g.pinned === !!target.pinned && g.id !== moved.id;
    });
    var ti = section.findIndex(function (g) { return g.id === target.id; });
    var insertAt = ti + (below ? 1 : 0);
    section.splice(insertAt, 0, moved);
    section.forEach(function (g, i) {
      if (g.order !== i) { g.order = i; TabbySync.touchGroup(g); }
    });
    persist(); render();
  }

  function onDragOver(e) {
    if (dragGroupCtx) {
      e.preventDefault(); e.dataTransfer.dropEffect = "move";
      clearDropMarks();
      var gel = e.target.closest(".group");
      if (gel && gel.dataset.gid !== dragGroupCtx.gid) {
        var r = gel.getBoundingClientRect();
        gel.classList.add(e.clientY > r.top + r.height / 2 ? "drop-after" : "drop-before");
      }
      return;
    }
    if (!dragCtx) return;
    e.preventDefault(); e.dataTransfer.dropEffect = "move";
    clearDropMarks();
    var li = e.target.closest("li.tab");
    if (li) {
      var rect = li.getBoundingClientRect();
      li.classList.add(e.clientY > rect.top + rect.height / 2 ? "drop-after" : "drop-before");
    }
  }
  function onDrop(e) {
    if (dragGroupCtx) { e.preventDefault(); onGroupDrop(e); return; }
    if (!dragCtx) return;
    e.preventDefault();
    var targetLi = e.target.closest("li.tab");
    var targetGroupEl = e.target.closest(".group");
    clearDropMarks();
    var src = groupById(dragCtx.gid);
    if (!src) { dragCtx = null; return; }
    var moving = src.tabs[dragCtx.idx];
    if (!moving) { dragCtx = null; return; }

    var destGid, destIndex;
    if (targetLi) {
      destGid = targetLi.dataset.gid;
      destIndex = parseInt(targetLi.dataset.idx, 10);
      var rect = targetLi.getBoundingClientRect();
      if (e.clientY > rect.top + rect.height / 2) destIndex += 1;
    } else if (targetGroupEl) {
      destGid = targetGroupEl.dataset.gid;
      var dg = groupById(destGid);
      destIndex = dg ? dg.tabs.length : 0;
    } else { dragCtx = null; return; }

    var dest = groupById(destGid);
    if (!dest) { dragCtx = null; return; }
    // Locked lists: reorder within the same list only — no moving links across
    // a locked boundary (in or out).
    if (dest.id !== src.id && (src.locked || dest.locked)) { dragCtx = null; return; }

    src.tabs.splice(dragCtx.idx, 1);
    if (destGid === dragCtx.gid && destIndex > dragCtx.idx) destIndex -= 1;
    dest.tabs.splice(destIndex, 0, moving);
    TabbySync.touchGroup(src); TabbySync.touchGroup(dest);
    if (!src.tabs.length) TabbySync.removeGroup(state, src.id);
    dragCtx = null; persist(); render();
  }
  function onDragEnd() {
    dragCtx = null; dragGroupCtx = null; clearDropMarks();
    document.querySelectorAll(".dragging").forEach(function (n) { n.classList.remove("dragging"); });
  }

  // ---- rendering -----------------------------------------------------------

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function render() {
    countsOverride = null;
    setCountsDisplay(countsLabel());
    syncFoldAllButton();

    listEl.innerHTML = "";
    if (!state.groups.length) {
      var empty = el("div", "empty");
      empty.appendChild(el("h2", null, "No saved tabs yet"));
      var p = el("p");
      // Name the button as it actually reads in the popup — an instruction
      // that names a button nobody can find is worse than no instruction.
      // The same goes for the shortcut: it's read from the browser, so it's
      // the one that actually works here, and left out if there isn't one.
      p.appendChild(document.createTextNode("Click the TabbySync icon in your toolbar and choose "));
      p.appendChild(el("b", null, "Save Tabs"));
      var keys = el("span", "shortcut-keys");
      p.appendChild(keys);
      p.appendChild(document.createTextNode(
        ". The tabs in that window close and land here, ready to reopen on any of your computers."));
      self.TabbySyncBrowserHelp.saveAllShortcut().then(function (shortcut) {
        if (!shortcut) return;
        keys.appendChild(document.createTextNode(", or press "));
        var k = el("span");
        self.TabbySyncBrowserHelp.renderKeys(k, shortcut);
        keys.appendChild(k);
      });
      empty.appendChild(p);
      listEl.appendChild(empty);
      return;
    }

    var groups = sortedGroups();
    var pinned = groups.filter(function (g) { return g.pinned; });
    var rest = groups.filter(function (g) { return !g.pinned; });

    if (pinned.length) {
      listEl.appendChild(sectionLabel("📌 Pinned to the top"));
      pinned.forEach(function (g) { listEl.appendChild(renderGroup(g)); });
      if (rest.length) listEl.appendChild(sectionLabel("Your lists"));
    }
    rest.forEach(function (g) { listEl.appendChild(renderGroup(g)); });
    applyFilter();
  }

  // Live search: hide tabs/groups that don't match the query (title, URL, or
  // group name). Filters the DOM in place so tab indices stay valid.
  function applyFilter() {
    var q = searchQuery.trim().toLowerCase();
    var groups = listEl.querySelectorAll(".group");
    var labels = listEl.querySelectorAll(".section-label");
    if (!q) {
      labels.forEach(function (l) { l.hidden = false; });
      groups.forEach(function (g) {
        g.hidden = false;
        setSearchOpen(g, false);
        g.querySelectorAll("li.tab").forEach(function (t) { t.hidden = false; });
      });
      countsOverride = null;
      setCountsDisplay(countsLabel());
      return;
    }
    labels.forEach(function (l) { l.hidden = true; });
    var shown = 0;
    groups.forEach(function (g) {
      var nameMatch = (g.dataset.name || "").indexOf(q) >= 0;
      var any = false;
      g.querySelectorAll("li.tab").forEach(function (t) {
        var vis = nameMatch || (t.dataset.search || "").indexOf(q) >= 0;
        t.hidden = !vis;
        if (vis) { any = true; shown++; }
      });
      g.hidden = !any;
      // A folded list with matches in it has to open, or searching a page
      // you have tidied away returns nothing you can see. This overrides the
      // fold for the duration of the search only — it never writes to the
      // saved fold state, so clearing the box puts everything back.
      setSearchOpen(g, any);
    });
    countsOverride = shown + " match" + (shown === 1 ? "" : "es") +
      " for “" + searchQuery.trim() + "”";
    setCountsDisplay(countsOverride);
  }

  // Opens (or releases) a folded list for the duration of a search, keeping
  // the twisty telling the truth about what is on screen.
  function setSearchOpen(groupEl, on) {
    groupEl.classList.toggle("search-open", !!on);
    if (!groupEl.classList.contains("collapsed")) return;
    var t = groupEl.querySelector(".twisty");
    if (!t) return;
    t.textContent = on ? "\u25be" : "\u25b8";
    t.setAttribute("aria-expanded", on ? "true" : "false");
  }

  function sectionLabel(text) {
    var d = el("div", "section-label", text);
    return d;
  }

  function renderGroup(g) {
    var folded = isCollapsed(g.id);
    var group = el("div", "group" + (g.locked ? " locked" : "") + (g.pinned ? " pinned" : "") +
      (folded ? " collapsed" : ""));
    group.dataset.gid = g.id;
    group.dataset.name = (g.name || "").toLowerCase();

    var head = el("div", "group-head");

    // Fold toggle. A real <button> rather than a styled span so it is
    // reachable by keyboard and announced as a control, and so its state
    // travels in aria-expanded instead of only in the arrow's shape.
    var twisty = el("button", "twisty", folded ? "\u25b8" : "\u25be");
    twisty.type = "button";
    twisty.title = folded ? "Open this list" : "Fold this list up";
    twisty.setAttribute("aria-expanded", folded ? "false" : "true");
    twisty.setAttribute("aria-label", (folded ? "Open" : "Fold up") + " " + groupLabelSafe(g));
    twisty.addEventListener("click", function (e) { e.stopPropagation(); toggleCollapsed(g.id); });
    head.appendChild(twisty);

    // group drag handle (reorder whole group)
    var ghandle = el("span", "group-handle", "⠿");
    ghandle.title = "Drag to move this list up or down";
    ghandle.draggable = true;
    ghandle.addEventListener("dragstart", function (e) { onGroupDragStart(e, g.id); });
    ghandle.addEventListener("dragend", onDragEnd);
    head.appendChild(ghandle);

    // pin toggle
    var pin = el("span", "pin" + (g.pinned ? " on" : ""), "📌");
    pin.title = g.pinned ? "Unpin this list" : "Pin this list to the top";
    pin.addEventListener("click", function () { togglePin(g.id); });
    head.appendChild(pin);

    var star = el("span", "star" + (g.locked ? " on" : ""), g.locked ? "🔒" : "🔓");
    star.title = g.locked
      ? "Locked, so it can't be deleted by accident — click to unlock"
      : "Lock this list so it can't be deleted by accident";
    star.addEventListener("click", function () { toggleLock(g.id); });
    head.appendChild(star);

    // The name comes before the buttons now: it is what the list *is*, and
    // reading "Restore · Restore as group · Export · Delete" before finding
    // out which list you are looking at is backwards.
    var name = el("input", "group-name");
    name.value = g.name || "";
    name.placeholder = "Name this list…";
    name.title = "Give this list a name you'll recognise";
    name.addEventListener("change", function () { renameGroup(g.id, name.value.trim()); });
    name.addEventListener("keydown", function (e) { if (e.key === "Enter") name.blur(); });
    head.appendChild(name);

    // The count is dead space on the header row and reads as part of the
    // list's identity, so it folds too — the twisty is small, and people
    // aim at the words.
    var meta = el("span", "group-meta",
      g.tabs.length + " tab" + (g.tabs.length === 1 ? "" : "s") + " · " + formatDate(g.createdAt));
    meta.title = folded ? "Open this list" : "Fold this list up";
    meta.addEventListener("click", function () { toggleCollapsed(g.id); });
    head.appendChild(meta);

    if (g.locked) head.appendChild(el("span", "lock-note", "Locked"));

    var restore = el("button", "gbtn restore", "Reopen");
    restore.title = "Reopen these tabs" + (removeOnRestore() && !g.locked
      ? " and clear this list" : " and keep this list");
    restore.addEventListener("click", function () { restoreGroup(g.id, false); });
    head.appendChild(restore);

    // Everything rarer folds into one menu, so a list is two visible controls
    // instead of five. Same actions, same handlers.
    var menu = el("details", "gmenu");
    var sum = el("summary", "gbtn more");
    sum.textContent = "⋯";
    sum.title = "More for this list";
    menu.appendChild(sum);
    var body = el("div", "gmenu-body");

    var asGroup = el("button", "menu-item", "Reopen as a browser tab group");
    asGroup.addEventListener("click", function () { menu.open = false; restoreGroup(g.id, true); });
    body.appendChild(asGroup);

    var exp = el("button", "menu-item", "Save a backup of this list…");
    exp.addEventListener("click", function () { menu.open = false; openExportScope(g.id); });
    body.appendChild(exp);

    if (!g.locked) {
      var del = el("button", "menu-item danger", "Delete this list");
      del.title = "Deleted lists stay in “Recently deleted” for " + trashDaysLabel() + " days";
      del.addEventListener("click", function () { menu.open = false; deleteGroup(g.id); });
      body.appendChild(del);
    }

    menu.appendChild(body);
    head.appendChild(menu);
    group.appendChild(head);

    var ul = el("ul", "tabs");
    g.tabs.forEach(function (tab, i) { ul.appendChild(renderTab(g, tab, i)); });
    group.appendChild(ul);

    group.addEventListener("dragover", onDragOver);
    group.addEventListener("drop", onDrop);
    return group;
  }

  function renderTab(g, tab, index) {
    var li = el("li", "tab");
    li.dataset.gid = g.id;
    li.dataset.idx = String(index);
    li.dataset.search = ((tab.title || "") + " " + (tab.url || "")).toLowerCase();
    li.draggable = true; // reordering allowed; locked lists only reorder in place

    var dh = el("span", "drag-handle", "⠿");
    dh.title = "Drag to move this link";
    li.appendChild(dh);

    if (!g.locked) {
      var close = el("span", "close", "✕");
      close.title = "Remove this link from the list";
      close.addEventListener("click", function (e) { e.stopPropagation(); deleteTab(g.id, index); });
      li.appendChild(close);
    } else {
      // keep alignment where the ✕ would be (no per-tab delete on locked lists)
      li.appendChild(el("span", "close-placeholder"));
    }

    var fav = el("img", "fav");
    // Set before src. No Referer, so a favicon host can't see that the
    // request came from a TabbySync page (or which install); lazy, so opening
    // a long list only fetches the icons actually on screen, not one request
    // per saved tab to every site in it.
    fav.referrerPolicy = "no-referrer";
    fav.loading = "lazy";
    fav.decoding = "async";
    fav.src = TabbySync.displayableFavicon(tab.favIconUrl) || faviconFallback();
    fav.addEventListener("error", function () { fav.src = faviconFallback(); });
    li.appendChild(fav);

    var a = el("a", "title", tab.title || tab.url);
    if (TabbySync.openableUrl(tab.url)) {
      a.href = tab.url;
      a.title = tab.url + (removeOnRestore() && !g.locked
        ? "  (opens in a background tab; removed from the list, like Restore)"
        : "  (opens in a background tab; stays in the list)");
      a.addEventListener("click", function (e) {
        // Left click with no modifiers: open in background, keep list open so
        // several can be launched in a row (the link itself is removed below
        // if "remove after restore" is on).
        if (e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
          e.preventDefault();
          openBackground(tab.url);
        }
        // Any left-click variant counts as a restore — including ctrl/cmd/
        // shift-click, which falls through to the browser's own handling of
        // the href. Defer the removal so that native navigation (which relies
        // on the anchor still being in the document) isn't disrupted by the
        // re-render it triggers.
        setTimeout(function () { removeTabAfterRestore(g.id, index); }, 0);
      });
      // Middle-click also opens the link (native browser behavior) and should
      // count as a restore too.
      a.addEventListener("auxclick", function (e) {
        if (e.button === 1) setTimeout(function () { removeTabAfterRestore(g.id, index); }, 0);
      });
    } else {
      // No href and no handlers: a ctrl or middle-click would otherwise hand
      // it to the browser's own navigation, around the check, and "remove
      // after restore" would drop it from the list unopened.
      a.title = tab.url + "  (not opened: script and inline-document links are never restored)";
    }
    li.appendChild(a);

    li.appendChild(el("span", "host", hostname(tab.url)));

    li.addEventListener("dragstart", onDragStart);
    li.addEventListener("dragover", onDragOver);
    li.addEventListener("drop", onDrop);
    li.addEventListener("dragend", onDragEnd);
    return li;
  }

  function faviconFallback() {
    return "data:image/svg+xml;utf8," + encodeURIComponent(
      "<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16'>" +
      "<rect width='16' height='16' rx='3' fill='#c7c7c7'/></svg>");
  }

  // ---- modal (import / export) --------------------------------------------

  var overlay = document.getElementById("overlay");
  var modalTitle = document.getElementById("modal-title");
  var modalHelp = document.getElementById("modal-help");
  var modalText = document.getElementById("modal-text");
  var modalPrimary = document.getElementById("modal-primary");
  var modalEncryptRow = document.getElementById("modal-encrypt-row");
  var modalEncrypt = document.getElementById("modal-encrypt");

  var modalSecondary = document.getElementById("modal-secondary");
  var modalFile = document.getElementById("modal-file");

  function exportObject(groups) {
    return {
      app: "TabbySync", version: 1,
      exportedAt: new Date().toISOString(),
      key: (settings && settings.syncKey) || "",
      groups: groups
    };
  }

  function todayStamp() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }

  // Saves text as a file through the browser's own download, so it lands
  // wherever downloads go (or asks, if the browser is set to ask). No
  // "downloads" permission needed: this is an ordinary link click.
  function saveFile(filename, text) {
    var url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    var a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  function flashButton(btn, label, done) {
    btn.textContent = done;
    setTimeout(function () { btn.textContent = label; }, 1200);
  }

  // scope: "all" for the whole profile, or a group id for a single list.
  function openExportScope(scope) {
    var groups, titleName, baseName;
    if (scope === "all") {
      groups = sortedGroups();
      titleName = "all your lists";
      baseName = "tabbysync-tabs-" + (TabbySync.slugify(settings && settings.syncKey) || "lists");
    } else {
      var g = groupById(scope);
      if (!g) return;
      groups = [g];
      titleName = "“" + (g.name || formatDate(g.createdAt)) + "”";
      baseName = "tabbysync-list-" + (TabbySync.slugify(g.name) || "list");
    }
    var plaintext = JSON.stringify(exportObject(groups), null, 2);
    var hasPass = !!(settings && settings.passphrase);
    // What the buttons save or copy: the text as it will finally be, so a
    // click during "Encrypting…" waits for the envelope instead of saving
    // the placeholder.
    var ready = Promise.resolve(plaintext);
    var encrypted = false;

    modalTitle.textContent = "Backup of " + titleName;
    modalText.readOnly = true;
    modalPrimary.textContent = "Save file";
    modalPrimary.onclick = function () {
      ready.then(function (text) {
        saveFile(baseName + "-" + todayStamp() + (encrypted ? ".enc.json" : ".json"), text);
        flashButton(modalPrimary, "Save file", "Saved");
      });
    };
    modalSecondary.style.display = "";
    modalSecondary.textContent = "Copy";
    modalSecondary.onclick = function () {
      ready.then(function (text) {
        modalText.select();
        navigator.clipboard.writeText(text).catch(function () { document.execCommand("copy"); });
        flashButton(modalSecondary, "Copy", "Copied!");
      });
    };

    function renderText() {
      if (hasPass && modalEncrypt.checked) {
        encrypted = true;
        modalHelp.textContent = "Encrypted with your passphrase — restoring it needs the same passphrase.";
        modalText.value = "Encrypting…";
        ready = TabbySync.encryptString(settings.passphrase, plaintext).then(function (env) {
          var text = JSON.stringify(env, null, 2);
          modalText.value = text;
          return text;
        });
      } else {
        encrypted = false;
        modalHelp.textContent = scope === "all"
          ? "Every list, as a file you can keep. Restore it here or in another profile with “Restore from a backup…”."
          : "This one list, as a file. In another profile, use “Restore from a backup…” and open it — or copy and paste it.";
        modalText.value = plaintext;
        ready = Promise.resolve(plaintext);
      }
    }

    if (hasPass) {
      modalEncryptRow.style.display = "flex";
      // default: encrypt full backups, but plain text for single-list transfers
      modalEncrypt.checked = (scope === "all");
      modalEncrypt.onchange = renderText;
    } else {
      modalEncryptRow.style.display = "none";
    }
    renderText();
    overlay.classList.add("show");
  }

  // Backups are a few hundred KB at most; anything far bigger is not one,
  // and reading it all into a textarea would only hang the page.
  var MAX_IMPORT_BYTES = 20 * 1024 * 1024;

  function openImport() {
    modalTitle.textContent = "Restore from a backup";
    modalEncryptRow.style.display = "none";
    var help = "Open a backup file, or paste one (or a plain list of URLs, one per line, optionally 'url | title'; " +
      "a blank line starts a new list). The lists are added to the top of this profile.";
    modalHelp.textContent = help;
    modalText.value = ""; modalText.readOnly = false;

    function runImport(text) {
      text = (text || "").trim();
      if (!text) return;
      TabbySync.importBackup(state, text, settings).then(function () {
        persist(); render();
        overlay.classList.remove("show");
      }).catch(function (e) { modalHelp.textContent = "Could not restore: " + e.message; });
    }

    modalPrimary.textContent = "Open a file…";
    modalPrimary.onclick = function () {
      modalFile.value = "";
      modalFile.click();
    };
    modalFile.onchange = function () {
      var file = modalFile.files && modalFile.files[0];
      if (!file) return;
      if (file.size > MAX_IMPORT_BYTES) {
        modalHelp.textContent = "That file is too big to be a TabbySync backup.";
        return;
      }
      file.text().then(function (text) {
        modalText.value = text;
        runImport(text);
      }, function () { modalHelp.textContent = "Could not read that file."; });
    };
    modalSecondary.style.display = "";
    modalSecondary.textContent = "Restore pasted text";
    modalSecondary.onclick = function () {
      if (!modalText.value.trim()) { modalHelp.textContent = help + " Nothing has been pasted yet."; return; }
      runImport(modalText.value);
    };
    overlay.classList.add("show");
  }

  document.getElementById("modal-close").addEventListener("click", function () {
    overlay.classList.remove("show");
  });
  overlay.addEventListener("click", function (e) { if (e.target === overlay) overlay.classList.remove("show"); });

  // ---- "recently deleted" panel --------------------------------------------

  var trashOverlay = document.getElementById("trash-overlay");
  var trashListEl = document.getElementById("trash-list");
  var trashHelp = document.getElementById("trash-help");

  function relTime(ts) {
    var s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return "just now";
    var m = Math.floor(s / 60); if (m < 60) return m + " min ago";
    var h = Math.floor(m / 60); if (h < 24) return h + " hr ago";
    var d = Math.floor(h / 24); if (d < 30) return d + " day" + (d === 1 ? "" : "s") + " ago";
    return new Date(ts).toLocaleDateString();
  }

  function renderTrashList() {
    var list = (state.trash || []).slice();
    trashListEl.innerHTML = "";
    trashHelp.textContent = list.length
      ? "Anything you delete is kept here for " + trashDaysLabel() + " days, on every computer you share with. Putting one back adds it to your lists again."
      : "";
    if (!list.length) {
      trashListEl.appendChild(el("div", "trash-empty-note", "Nothing has been deleted recently."));
    } else {
      list.forEach(function (entry) { trashListEl.appendChild(renderTrashEntry(entry)); });
    }
  }

  function openTrash() {
    renderTrashList();
    trashOverlay.classList.add("show");
  }

  function renderTrashEntry(entry) {
    var row = el("div", "trash-entry");
    row.appendChild(el("span", "trash-kind", entry.kind === "tab" ? "link" : "list"));

    var info = el("div", "trash-info");
    var nm = entry.name || (entry.tabs[0] && entry.tabs[0].url) || "(untitled)";
    info.appendChild(el("div", "trash-name", nm));
    var count = entry.tabs.length + " link" + (entry.tabs.length === 1 ? "" : "s");
    var src = entry.kind === "tab" && entry.sourceName ? " · from " + entry.sourceName : "";
    info.appendChild(el("div", "trash-meta", count + " · deleted " + relTime(entry.deletedAt) + src));
    row.appendChild(info);

    var actions = el("div", "trash-actions");
    var restore = el("button", "btn", "Restore");
    restore.addEventListener("click", function () { restoreFromTrash(entry); });
    var rm = el("button", "btn ghost", "Remove");
    rm.title = "Delete this permanently";
    rm.addEventListener("click", function () {
      TabbySync.trashRemove(state, entry.tid); persist(); renderTrashList();
    });
    actions.appendChild(restore); actions.appendChild(rm);
    row.appendChild(actions);
    return row;
  }

  function restoreFromTrash(entry) {
    TabbySync.addGroup(state, entry.tabs, entry.kind === "tab" ? "" : entry.name);
    TabbySync.trashRemove(state, entry.tid);
    persist(); render(); renderTrashList();
  }

  document.getElementById("trash-close").addEventListener("click", function () {
    trashOverlay.classList.remove("show");
  });
  trashOverlay.addEventListener("click", function (e) {
    if (e.target === trashOverlay) trashOverlay.classList.remove("show");
  });
  document.getElementById("trash-empty").addEventListener("click", function () {
    if (!confirm("Permanently delete everything in “Recently deleted”? This can't be undone.")) return;
    TabbySync.trashEmpty(state); persist(); renderTrashList();
  });

  // ---- toolbar wiring ------------------------------------------------------

  // A <details> menu stays open until something closes it; clicking anywhere
  // else is what every other menu in a browser does.
  document.addEventListener("click", function (e) {
    document.querySelectorAll("details.menu[open], details.gmenu[open]").forEach(function (d) {
      if (!d.contains(e.target)) d.open = false;
    });
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    document.querySelectorAll("details.menu[open], details.gmenu[open]").forEach(function (d) { d.open = false; });
    // Escape out of the "open this many tabs?" question, and stop a run in
    // progress — the same key does the safe thing in both states.
    if (bulkOverlay.classList.contains("show")) {
      bulkStop = true;
      var cancel = document.getElementById("bulk-cancel");
      if (cancel && cancel.onclick) cancel.onclick();
      bulkOverlay.classList.remove("show");
    }
    // Escape out of "save and close N tabs?" the same way Cancel does —
    // when in doubt, don't close tabs nobody confirmed closing.
    if (stashConfirmOverlay.classList.contains("show")) {
      var stashCancel = document.getElementById("stash-confirm-cancel");
      if (stashCancel && stashCancel.onclick) stashCancel.onclick();
    }
  });
  stashConfirmOverlay.addEventListener("click", function (e) {
    if (e.target !== stashConfirmOverlay) return;
    var stashCancel = document.getElementById("stash-confirm-cancel");
    if (stashCancel && stashCancel.onclick) stashCancel.onclick();
  });
  bulkOverlay.addEventListener("click", function (e) {
    if (e.target !== bulkOverlay) return;
    bulkStop = true;
    var cancel = document.getElementById("bulk-cancel");
    if (cancel && cancel.onclick) cancel.onclick();
    bulkOverlay.classList.remove("show");
  });
  // Closing the More menu after picking something out of it, so the page
  // isn't left with a menu hanging over what just happened.
  document.querySelectorAll("#more-menu .menu-item").forEach(function (b) {
    b.addEventListener("click", function () { document.getElementById("more-menu").open = false; });
  });

  document.getElementById("search").addEventListener("input", function (e) {
    searchQuery = e.target.value || "";
    applyFilter();
  });
  document.getElementById("restore-all").addEventListener("click", restoreAll);
  document.getElementById("fold-all").addEventListener("click", function () {
    setAllCollapsed(!allCollapsed());
  });
  document.getElementById("delete-all").addEventListener("click", deleteAllUnlocked);
  document.getElementById("export").addEventListener("click", function () { openExportScope("all"); });
  document.getElementById("import").addEventListener("click", openImport);
  document.getElementById("trash-link").addEventListener("click", openTrash);
  document.getElementById("options-link").addEventListener("click", function () {
    chrome.runtime.openOptionsPage();
  });
  // The Windows desktop app. Only rendered on Windows, next to Sync Tabs in
  // the header. Wording and URL: shared/desktop-app.js.
  (function () {
    var app = self.TabbySyncDesktopApp;
    if (!app || !app.isWindows()) return;
    var text = document.getElementById("desktop-link-text");
    text.textContent = "🖥️ " + app.NAME;
    text.title = app.TAGLINE;
    document.getElementById("desktop-link-btn").addEventListener("click", function () { app.open(); });
    document.getElementById("desktop-link").hidden = false;
  })();
  document.getElementById("sync-now").addEventListener("click", function () {
    setSyncBusy(true);
    chrome.runtime.sendMessage({ type: "tabbysync-sync" }).then(function () {
      reload();
    }).catch(function () { renderStatusBlock(); });
  });
  document.getElementById("remove-on-restore").addEventListener("change", function (e) {
    var on = e.target.checked;
    if (settings) settings.removeOnRestore = on;
    TabbySync.setSettings({ removeOnRestore: on });
  });

  // ---- load / live updates -------------------------------------------------

  function reload() {
    return Promise.all([TabbySync.getState(), TabbySync.getSettings(), TabbySync.getUiState()]).then(function (r) {
      state = r[0]; settings = r[1];
      collapsed = new Set(r[2].collapsed);
      var rr = document.getElementById("remove-on-restore");
      if (rr) rr.checked = !!settings.removeOnRestore;
      render();
      renderStatusBlock();
      if (trashOverlay.classList.contains("show")) renderTrashList();
    });
  }

  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area !== "local") return;
    if (changes[TabbySync.STATE_KEY] && !suppressReload) { reload(); return; }
    // The real sync outcome can change from elsewhere (the background alarm,
    // another open copy of this page) — keep the status block live.
    if (changes[TabbySync.STATUS_KEY]) { renderStatusBlock(); }
    // Reload if any tab-relevant setting changed (shared config keys).
    var K = self.TabbySyncConfig.KEYS;
    if ([K.tabRestoreGroup, K.tabDedupe, K.syncName, K.gistToken, K.gistSyncName, K.jsonbinToken,
      K.profileLabel, K.passphrase, K.tabRemoveOnRestore, K.provider].some(function (k) {
      return k in changes;
    })) { reload(); }
  });

  chrome.runtime.onMessage.addListener(function (msg) {
    if (msg && msg.type === "tabbysync-refresh") reload();
  });

  // Just render what's already stored — syncing stays on the "Sync Tabs"
  // button and the background timer, not on opening this page.
  reload();
  maybeShowStashConfirm();
})();
