// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// i18n.js — TabbySync's own message loader, for every extension page and the
// background worker.
//
// Why not chrome.i18n.getMessage: it always answers in the browser's UI
// language, and neither Chrome nor Firefox lets an extension pick another one
// at runtime. TabbySync has a language picker, so it reads the same
// _locales/<lang>/messages.json files itself. chrome.i18n still handles the
// two places only it can reach: the manifest (name, description, shortcut
// labels) and the store listing, which follow the browser's language.
//
// The choice is "auto" (follow the browser) or a language code, kept in
// localStorage for the pages, which need it before first paint, and mirrored
// to chrome.storage.local for the worker, which has no localStorage.
//
// Loading is asynchronous everywhere (fetch of the extension's own files), so
// every page script starts with `await TabbySyncI18n.ready` and then calls
// apply(), which swaps the English in the markup and mounts the picker. A
// page in another language stays invisible until then, so English never
// flashes. The worker can't await at the top level; its t() answers in
// English for the few milliseconds before `ready` resolves, which is before
// any sync, menu or notification can need it.
//
// Message format is Chrome's: {"key": {"message": "…$1…", "placeholders":
// {...}}}. Keys are matched without case, like chrome.i18n. Plurals are
// separate keys with an Intl.PluralRules suffix: key_one, key_few, key_many,
// key_other (Russian needs all of those; English and German only one/other).
(function () {
  "use strict";

  var LANGUAGES = [
    { code: "en", name: "English" },
    { code: "de", name: "Deutsch" },
    { code: "es", name: "Español" },
    { code: "ru", name: "Русский" },
  ];
  var DEFAULT = "en";
  var KEY = "sl.lang";

  var hasDOM = typeof document !== "undefined";
  var hasLS = (function () { try { return typeof localStorage !== "undefined" && !!localStorage; } catch (e) { return false; } })();
  var dicts = {};
  var current = DEFAULT;
  var listeners = [];

  function supported(code) {
    for (var i = 0; i < LANGUAGES.length; i++) if (LANGUAGES[i].code === code) return LANGUAGES[i].code;
    return null;
  }

  /** "de-AT" → "de", "pt_BR" → "pt-BR" if offered, else "pt". */
  function match(tag) {
    if (!tag) return null;
    tag = String(tag).replace("_", "-");
    var exact = supported(tag);
    if (exact) return exact;
    return supported(tag.split("-")[0].toLowerCase());
  }

  function browserLanguage() {
    var ui = "";
    try { ui = chrome.i18n.getUILanguage(); } catch (e) { /* not an extension context */ }
    if (!ui && typeof navigator !== "undefined") ui = navigator.language;
    return match(ui) || DEFAULT;
  }

  function resolve(pref) {
    return (pref && pref !== "auto" && supported(pref)) || browserLanguage();
  }

  function preference() {
    if (!hasLS) return "auto";
    try { return localStorage.getItem(KEY) || "auto"; } catch (e) { return "auto"; }
  }

  function fileUrl(code) {
    return chrome.runtime.getURL("_locales/" + code.replace("-", "_") + "/messages.json");
  }

  function index(json) {
    var out = {};
    for (var k in json) if (Object.prototype.hasOwnProperty.call(json, k)) out[k.toLowerCase()] = json[k];
    return out;
  }

  function loadAsync(code) {
    if (dicts[code]) return Promise.resolve();
    return fetch(fileUrl(code))
      .then(function (r) { return r.json(); })
      .then(function (json) { dicts[code] = index(json); })
      .catch(function () { dicts[code] = {}; });
  }

  function lookup(key) {
    key = String(key).toLowerCase();
    var d = dicts[current];
    if (d && d[key]) return d[key];
    d = dicts[DEFAULT];
    if (d && d[key]) return d[key];
    return null;
  }

  function format(entry, subs) {
    var msg = entry.message;
    var ph = entry.placeholders;
    if (ph) {
      msg = msg.replace(/\$([a-z0-9_@]+)\$/gi, function (m, name) {
        var p = ph[name] || ph[name.toLowerCase()];
        return p ? p.content : m;
      });
    }
    if (subs != null && !Array.isArray(subs)) subs = [subs];
    return msg.replace(/\$(\$|[1-9])/g, function (m, d) {
      if (d === "$") return "$";
      var v = subs && subs[d - 1];
      return v == null ? "" : String(v);
    });
  }

  /** The message for `key`, in the chosen language, else English, else the key. */
  function t(key, subs) {
    var e = lookup(key);
    return e ? format(e, subs) : String(key);
  }

  function pluralRule(code, n) {
    try { return new Intl.PluralRules(code).select(n); } catch (e) { return n === 1 ? "one" : "other"; }
  }

  /** Plural message: `key_one`, `key_few`, … picked by the language's own
   *  rules. `subs` defaults to [n], so "$1 tabs" needs no second argument. */
  function has(code, key) {
    var d = dicts[code];
    return !!(d && d[key.toLowerCase()]);
  }

  function tn(key, n, subs) {
    if (subs == null) subs = [n];
    var k = key + "_" + pluralRule(current, n);
    if (has(current, k)) return t(k, subs);
    if (has(current, key + "_other")) return t(key + "_other", subs);
    k = key + "_" + pluralRule(DEFAULT, n);
    return t(has(DEFAULT, k) ? k : key + "_other", subs);
  }

  /** BCP 47 tag for Intl and toLocaleString, so dates follow the picker too. */
  function locale() { return current; }

  // ---- pages ---------------------------------------------------------------

  var ATTRS = ["title", "placeholder", "aria-label", "alt"];
  // What a translated message may contain: the inline markup the English has.
  var TAGS = { B: 1, STRONG: 1, I: 1, EM: 1, CODE: 1, KBD: 1, BR: 1, A: 1, SPAN: 1, SMALL: 1, U: 1 };
  var TAG_ATTRS = { href: 1, "class": 1, target: 1, rel: 1, "data-go": 1 };

  /** Rebuilds a message's markup as nodes, keeping only the tags and
   *  attributes above, instead of assigning innerHTML. The messages are our
   *  own bundled files; this keeps a bad translation from being anything more
   *  than a bad translation. */
  function fill(el, html) {
    var doc = new DOMParser().parseFromString("<body>" + html + "</body>", "text/html");
    var copy = function (from, to) {
      for (var n = from.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) { to.appendChild(document.createTextNode(n.nodeValue)); continue; }
        if (n.nodeType !== 1) continue;
        if (!TAGS[n.tagName]) { copy(n, to); continue; }
        var c = document.createElement(n.tagName.toLowerCase());
        for (var i = 0; i < n.attributes.length; i++) {
          var at = n.attributes[i];
          if (!TAG_ATTRS[at.name]) continue;
          if (at.name === "href" && !/^(#|https:\/\/|options\.html)/.test(at.value)) continue;
          c.setAttribute(at.name, at.value);
        }
        copy(n, c);
        to.appendChild(c);
      }
    };
    el.textContent = "";
    copy(doc.body, el);
  }

  var applied = false;

  /** Swap the English in the markup for the chosen language, then show the
   *  page and mount the language picker. English markup is left exactly as
   *  written: the HTML is the English source. */
  function apply(root) {
    root = root || document;
    if (current !== DEFAULT) {
      var els = root.querySelectorAll("[data-i18n],[data-i18n-html],[data-i18n-title],[data-i18n-placeholder],[data-i18n-aria-label],[data-i18n-alt]");
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        var k = el.getAttribute("data-i18n");
        if (k && lookup(k)) el.textContent = t(k);
        k = el.getAttribute("data-i18n-html");
        if (k && lookup(k)) fill(el, t(k));
        for (var a = 0; a < ATTRS.length; a++) {
          k = el.getAttribute("data-i18n-" + ATTRS[a]);
          if (k && lookup(k)) el.setAttribute(ATTRS[a], t(k));
        }
      }
    }
    if (root !== document || applied) return;
    applied = true;
    document.documentElement.lang = current;
    var spots = document.querySelectorAll("[data-sl-lang]");
    for (var j = 0; j < spots.length; j++) mount(spots[j]);
    if (self.TabbySyncTheme && self.TabbySyncTheme.apply) self.TabbySyncTheme.apply();
    show();
  }

  function show() { document.documentElement.style.removeProperty("visibility"); }

  function setLanguage(pref) {
    pref = pref === "auto" ? "auto" : (supported(pref) || "auto");
    try { if (hasLS) localStorage.setItem(KEY, pref); } catch (e) { /* private mode */ }
    var done = Promise.resolve();
    try { done = Promise.resolve(chrome.storage.local.set({ "sl.lang": pref })).catch(function () {}); } catch (e) { /* no storage */ }
    // Every string on a page was rendered once, by code that ran at load;
    // reloading is the one way to be sure none is left in the old language.
    return done.then(function () { if (hasDOM) location.reload(); });
  }

  function onChange(fn) { listeners.push(fn); }

  // ---- the picker ----------------------------------------------------------

  var controls = [];

  function injectStyle() {
    if (document.getElementById("sl-lang-style")) return;
    var css =
      ".sl-lang{position:relative;display:inline-block;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;}" +
      ".sl-lang-btn{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;border-radius:8px;" +
        "background:var(--panel,var(--card,#f3f4f6));color:var(--text,#222);" +
        "border:1px solid var(--line,var(--border,#d9dce1));font-size:12.5px;font-weight:600;line-height:1;cursor:pointer;}" +
      ".sl-lang-btn:hover{border-color:var(--muted,#9aa0a6);}" +
      ".sl-lang-btn.compact{padding:0 8px;}" +
      ".sl-lang-btn .ic{font-size:14px;}" +
      ".sl-lang-btn .cx{font-size:10px;color:var(--muted,#9aa0a6);}" +
      ".sl-lang-menu{position:absolute;right:0;top:calc(100% + 6px);min-width:170px;z-index:2147483000;" +
        "background:var(--panel,var(--card,#fff));border:1px solid var(--line,var(--border,#d9dce1));" +
        "border-radius:11px;box-shadow:0 10px 30px rgba(0,0,0,.22);padding:6px;}" +
      ".sl-lang-menu[hidden]{display:none;}" +
      ".sl-lang-item{display:flex;align-items:center;gap:9px;width:100%;padding:9px 10px;border:0;border-radius:8px;" +
        "background:transparent;color:var(--text,#222);font-size:13px;font-weight:600;cursor:pointer;text-align:left;}" +
      ".sl-lang-item:hover{background:rgba(127,127,127,.14);}" +
      ".sl-lang-item .sub{font-weight:400;color:var(--muted,#9aa0a6);font-size:12px;}" +
      ".sl-lang-item .chk{margin-left:auto;color:var(--accent,var(--bm,#2563eb));visibility:hidden;font-weight:800;}" +
      ".sl-lang-item.active .chk{visibility:visible;}" +
      ".sl-lang-sep{height:1px;margin:4px 6px;background:var(--line,var(--border,#d9dce1));}";
    var s = document.createElement("style");
    s.id = "sl-lang-style";
    s.textContent = css;
    document.head.appendChild(s);
  }

  function nameOf(code) {
    for (var i = 0; i < LANGUAGES.length; i++) if (LANGUAGES[i].code === code) return LANGUAGES[i].name;
    return code;
  }

  function closeAll() {
    controls.forEach(function (c) { c.menu.hidden = true; c.btn.setAttribute("aria-expanded", "false"); });
  }

  function item(pref, label, sub) {
    var it = document.createElement("button");
    it.type = "button";
    it.className = "sl-lang-item";
    it.setAttribute("role", "menuitemradio");
    it.dataset.lang = pref;
    var lb = document.createElement("span");
    lb.textContent = label;
    it.appendChild(lb);
    if (sub) {
      var s = document.createElement("span");
      s.className = "sub";
      s.textContent = sub;
      it.appendChild(s);
    }
    var chk = document.createElement("span");
    chk.className = "chk";
    chk.textContent = "✓";
    it.appendChild(chk);
    var active = preference() === pref;
    it.classList.toggle("active", active);
    it.setAttribute("aria-checked", active ? "true" : "false");
    it.addEventListener("click", function () {
      closeAll();
      if (preference() !== pref) setLanguage(pref);
    });
    return it;
  }

  /** 🌐 + the current language's own name; the menu lists every language by
   *  its own name, so someone who can't read the current one can still find
   *  theirs. No flags: a flag is a country, not a language. */
  function mount(container) {
    if (!container || !hasDOM) return;
    injectStyle();
    var wrap = document.createElement("div");
    wrap.className = "sl-lang";

    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sl-lang-btn";
    btn.setAttribute("aria-haspopup", "true");
    btn.setAttribute("aria-expanded", "false");
    btn.title = t("lang_picker_title");
    btn.setAttribute("aria-label", t("lang_picker_title") + ": " + nameOf(current));
    var icon = document.createElement("span"); icon.className = "ic"; icon.textContent = "🌐";
    var label = document.createElement("span"); label.className = "lbl"; label.textContent = nameOf(current);
    var caret = document.createElement("span"); caret.className = "cx"; caret.textContent = "▾";
    btn.append(icon, label, caret);
    // The popup is narrow: there the button is the globe alone.
    if (container.hasAttribute("data-compact")) { label.hidden = true; caret.hidden = true; btn.classList.add("compact"); }

    var menu = document.createElement("div");
    menu.className = "sl-lang-menu";
    menu.setAttribute("role", "menu");
    menu.hidden = true;
    menu.appendChild(item("auto", t("lang_auto"), nameOf(browserLanguage())));
    var sep = document.createElement("div");
    sep.className = "sl-lang-sep";
    sep.setAttribute("role", "presentation");
    menu.appendChild(sep);
    LANGUAGES.forEach(function (l) { menu.appendChild(item(l.code, l.name)); });

    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      var willOpen = menu.hidden;
      closeAll();
      if (self.TabbySyncTheme && self.TabbySyncTheme.close) self.TabbySyncTheme.close();
      menu.hidden = !willOpen;
      btn.setAttribute("aria-expanded", willOpen ? "true" : "false");
    });

    wrap.append(btn, menu);
    container.appendChild(wrap);
    controls.push({ btn: btn, menu: menu });
  }

  // ---- start ---------------------------------------------------------------

  var ready;
  if (hasDOM) {
    current = resolve(preference());
    if (current !== DEFAULT) {
      document.documentElement.style.visibility = "hidden";
      // Never leave a page blank because a script failed before apply().
      setTimeout(show, 1500);
    }
    ready = Promise.all([loadAsync(DEFAULT), current !== DEFAULT ? loadAsync(current) : null]).then(function () {});

    // The worker reads its own copy. Put it back if something cleared it
    // (the "Delete everything" reset wipes chrome.storage, not localStorage).
    try {
      var pref = preference();
      Promise.resolve(chrome.storage.local.get(KEY)).then(function (o) {
        if (((o && o[KEY]) || "auto") !== pref) {
          var put = {}; put[KEY] = pref;
          return chrome.storage.local.set(put);
        }
      }).catch(function () {});
    } catch (e) { /* not an extension page */ }

    // Another page changed the language: this one is now in the old one.
    window.addEventListener("storage", function (e) { if (e.key === KEY) location.reload(); });
    document.addEventListener("click", closeAll);
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeAll(); });
  } else {
    // The background worker.
    var readPref = function () {
      try {
        return Promise.resolve(chrome.storage.local.get(KEY))
          .then(function (o) { return (o && o[KEY]) || "auto"; })
          .catch(function () { return "auto"; });
      } catch (e) { return Promise.resolve("auto"); }
    };
    var switchTo = function (pref) {
      var code = resolve(pref);
      return Promise.all([loadAsync(DEFAULT), loadAsync(code)]).then(function () {
        var changed = code !== current;
        current = code;
        return changed;
      });
    };
    ready = readPref().then(switchTo).then(function () {});
    try {
      chrome.storage.onChanged.addListener(function (changes, area) {
        if (area !== "local" || !changes[KEY]) return;
        switchTo(changes[KEY].newValue || "auto").then(function (changed) {
          if (changed) listeners.forEach(function (fn) { try { fn(current); } catch (e) { /* keep going */ } });
        });
      });
    } catch (e) { /* not an extension context */ }
  }

  self.TabbySyncI18n = {
    LANGUAGES: LANGUAGES,
    t: t,
    tn: tn,
    has: function (key) { return !!lookup(key); },
    locale: locale,
    lang: function () { return current; },
    preference: preference,
    setLanguage: setLanguage,
    apply: apply,
    mount: mount,
    close: closeAll,
    onChange: onChange,
    ready: ready,
  };
})();
