# Changelog

Notable changes to TabbySync. The privacy policy commits to noting material
changes here, so anything affecting what data is touched, where it goes, or who
can see it belongs in this file.

Versions before 1.3.0 predate this changelog; their history is in the git log.

### Control Panel, not released yet

- **A failed update check is explained in one sentence.** The Updates popup
  showed the raw error, headers and all. A release whose files are still
  being built, the usual reason, now says to try again in about 10 minutes.

### Control Panel 1.7.3 — 2026-12-28

- **Control Panel: a failed sync no longer fills the window with the same
  message.** Error messages stayed until clicked, with nothing on them to say
  so, and every profile opened added two more. A message now has a × to close
  it, goes away by itself after 12 seconds (not while the pointer is on it),
  and is never shown twice at once.
- **Control Panel: sync requests now go out the way the extension's do.** The
  app used Node's networking, which calls itself "node", and a firewall in
  front of a self-hosted server can refuse that while letting the browser
  through. It now uses Chromium's, which names Chrome and the app, and which
  follows the system proxy settings. No cookies are stored or sent. Being
  offline is now explained in plain words in the app too.

## 1.7.0 — 2026-12-07

- **Fixed: joining a second computer to a locked profile could empty it.**
  Saving the password lock on a new computer wrote that computer's own
  bookmarks and tab lists over the server copy — even when the copy was
  locked and the new computer had never been able to read it. A new browser
  has nothing yet, so the server was emptied, and the first computer then
  deleted its own bookmarks to match. The server copy is now read first:
  - Locked, and the password opens it: this computer joins and merges.
    Nothing is overwritten.
  - Locked, and the password doesn't open it: refused, nothing is written,
    and it says the locked copy is still there, safe. Each further wrong try
    says more — check Caps Lock, then where to read the password on a
    computer that still syncs.
  - "Turn the lock off" is refused the same way when this computer's
    password can't open the copy, instead of replacing it.
  - A password change or turning the lock on only overwrites after a sync
    that worked.
  The lock step says when the server already holds a locked copy, and the
  Bookmarks count reads "not synced yet" until the first sync instead of
  "0 bookmarks".
- **Start fresh, when nobody has the password.** From the third wrong
  password (or when turning the lock off is refused), the message first
  says how to read or change the password on a computer that still syncs,
  then offers **Start fresh**. It replaces the locked copy with this
  browser's bookmarks and tab lists, locked with a new password or none,
  and keeps the address, access code and profile name. It warns that the
  old copy is gone for good, suggests a backup on any other computer first,
  and only runs once `REPLACE` is typed. On GitHub it says instead that the
  old copy can still be found in the gist's revision history, though still
  locked with the old password.
- **A computer joining a copy it couldn't read keeps all its bookmarks.**
  Typing the password for a copy locked elsewhere — a changed password, or
  one that was started fresh — now merges like a first sync: everything on
  both sides is kept and nothing is deleted. Before, anything this
  computer had last synced that wasn't in the new copy was taken as deleted
  on another computer, and removed here too.
- **Tab backups are real files now.** "Save a backup…" on the tab list (for
  every list, or one list from its ⋯ menu) saves a `.json` file to your
  downloads, or `.enc.json` when it's locked with your password. "Restore
  from a backup…" opens one. Copying the text and pasting it in still works.
- **The popup's buttons are always shown.** Save Tabs, My Tabs, Sync Tabs,
  Sync Bookmarks and each card's on/off switch used to appear only while the
  pointer was over a card, with nothing to say they were there, and a
  touchscreen couldn't reach them at all. The switch is now in the card's
  header and the buttons along its bottom. The popup is also wider (380px,
  was 320px), so messages wrap to fewer lines. The popup still never scrolls:
  if messages would make it taller than the 600px browsers allow, it leaves
  out the Windows app card, then a card's "Saved" line and subtitle, then
  the profile row, before shortening any message.
- **The settings page is in sections.** A list on the left — Sync,
  Bookmarks, Tabs, Notifications & shortcuts, Backups, Advanced — and one
  section at a time, instead of one long page with options folded behind
  "More options". No option was removed. Each setting is one row, what it
  does on the left and its control on the right, and every checkbox is now a
  switch.
  - Sync opens with what's saved: where it syncs, the profile name, the
    files, whether the password lock is on, and "Check it works". Changing
    the destination is folded away underneath once it's set up.
  - Backups has one password box for every kind of backup file, with a
    switch for a different password for each. Bookmarks and Tabs each have
    one "Save a backup" and one "Restore…": the file is locked when there's a
    password and plain otherwise, and Restore works out which kind of file
    it was given. The backup password is remembered the way the tab one
    always was, on this computer only, and goes into a settings backup only
    inside a locked file.
  - Guided setup works the same, one step at a time. Refreshing the page
    during it now comes back to the same step instead of dropping you on the
    full settings page, and the "keep TabbySync where you can see it" tip
    stays until you click Done.
  - Setting up a second computer on your own website no longer pushes you
    to make the server file again. "Already uploaded it from another
    computer?" skips that step and says where the existing access code is;
    making a new file would have come with a different code the server
    rejects. The access code box has a Show button, so it can be read off a
    computer that already works.
- **Easier to get started.**
  - Installing TabbySync now opens the guided setup, with a tip on pinning
    its icon to the toolbar (both browsers hide new extensions behind a
    puzzle-piece button).
  - Guided setup starts with one question, "Do you have your own website?".
    "No" starts you on a free GitHub account with the password lock switched
    on; skipping the lock there asks first.
  - The tab list says "Not syncing yet", with a link to set it up, until sync
    is set up. It used to say "Saved to your website" before any website
    was chosen.
  - A new password lock is typed twice, and there's a Show button. There's
    no reset, so a typo used to mean a lock nobody could open.
  - Shortcut help shows the shortcut actually set, and on Firefox points to
    Firefox's shortcut settings instead of a Chrome page.
  - The field for the name shared between computers is called "Profile
    name" everywhere, including `INSTALL.txt`, instead of also "sync name"
    and "group name". `INSTALL.txt` also uses the buttons' real names now.
  - Back and Next are full-size buttons right under the guided-setup card,
    at its left and right edges, and stay on screen on tall steps. The small
    red arrows at the bottom of the window are gone.
- **Sync errors in plain words, and no notifications for being offline.**
  - With the internet off, a sync said "Failed to fetch" (Chrome) or
    "NetworkError when attempting to fetch resource." (Firefox). It now says
    you're offline, or that it couldn't reach your website, GitHub or
    JSONBin, and that it will try again by itself.
  - When Wi-Fi answers with its sign-in page, or a router or host answers
    with an error page, a sync said "Unexpected token '<', "<!DOCTYPE "... is
    not valid JSON". With the password lock on, it said someone may have
    written the synced copy. It now says it got a web page instead of your
    data, and that nothing was changed. Anything that isn't a JSON object is
    turned away before either engine reads it.
  - Neither of those sends a desktop notification any more, since both fix
    themselves. The popup still shows the message. A real error that comes
    after one of them still sends a notification.
  - Server errors say who had the problem, for example "GitHub had a problem
    on its end… (error 502)", instead of "GitHub GET failed (HTTP 502)". A
    refused access code for your own website now says to check it against
    the one in `tabbysync.php`.
  - In the popup, a sync message now spans the card instead of being
    squeezed into a narrow column. It's amber when it will fix itself, like
    being offline, and red when something needs a look. The × in its
    corner hides it until there's a different problem, or a new one after
    a sync that worked. The dot stays red until a sync works. When both cards have the
    same problem, the tabs card says "Same problem as Bookmarks."
  - The tabs card's "Last sync" shows the last sync that worked. It used to
    show the last attempt, so a day offline read as "Last sync: just now".

Security fixes from an audit of the extension, the self-hosting bundle and the
Control Panel.

- **The self-hosting bundle no longer writes your access code into
  `INSTALL.txt`.** That file is uploaded into the same web folder as
  `tabbysync.php`, and nothing stopped the web server handing it out, so the
  token was readable by anyone who requested `/tabbysync/INSTALL.txt`. The
  token now lives only in `tabbysync.php` (which PHP runs rather than serves)
  and in Options, and the bundle's `.htaccess` refuses every file in that
  folder except the script. **If you uploaded an earlier bundle, delete
  `INSTALL.txt` from your server and generate a new token** — the old one may
  already have been read.
- **With the password lock on, an unencrypted synced file is now refused
  instead of merged.** Both engines used to accept plain JSON even with a
  passphrase set, so anyone able to write to the sync destination — the
  server, GitHub, JSONBin, or whoever held the token — could skip the
  encryption and plant tab lists and bookmarks (including `javascript:`
  bookmarklets) that every device then merged and re-encrypted as its own.
  Turning the lock on or off is unaffected: Options syncs with the old
  passphrase and then overwrites the remote copy without reading it. If you
  see the new "Not read: the synced copy is not encrypted" error, either turn
  the lock off here as well (if you turned it off on another computer), or
  save the password lock again to replace the remote copy.
- **Control Panel: links are only opened if they are web links.** Opening a
  bookmark or saved tab passed its URL straight to the operating system, which
  on Windows will run a `file://` or network-share path, or launch any
  registered protocol handler. Only `http://`, `https://` and a plain
  `mailto:` address are opened now; anything else shows why it was refused.
- **Self-hosted servers are now checked for exposure** — by "Check it works",
  and once in the background after each update so that people who never
  reopen Options are told too. TabbySync asks your own server, with no access
  code and no cookies, for the `INSTALL.txt` and `data/` files next to
  `tabbysync.php`. If an old `INSTALL.txt` still holds your access code, or
  your web server ignores the `.htaccess` guard (nginx, Caddy and IIS always
  do) and serves your synced files to anyone, you get a warning saying what
  to do. Nothing goes anywhere except to the server you configured, and the
  privacy policy's host-access and notifications entries now say so.
- **Stronger password lock for saved tab lists, and a ceiling on what a file
  can ask for.** Tab lists are now encrypted with 600,000 PBKDF2 rounds
  (was 200,000), the current OWASP figure; older files still open, and
  devices that haven't updated yet can read the new ones. Every encrypted
  file now has its round count checked before a key is derived: a synced
  file asking for billions of rounds — which would freeze the browser's
  background worker — is refused, with an error that says so instead of
  "wrong passphrase". Bookmarks and settings backups learn to read a round
  count here but keep writing 200,000 for one more release, because versions
  before this one can't read anything else.
- **Smaller hardening.**
  - Restoring a settings backup that points at a different server, but carries
    no access code of its own, now clears the saved one instead of sending it
    to that server, and says so before you confirm. The backup's server
    address also gets the same checks as one typed into Options.
  - An access code that isn't plain letters, digits, `-` and `_` is refused
    when the server file is generated, rather than written into the PHP.
  - The generated `tabbysync.php` matches file names with `\z` instead of
    `$`, so a name ending in a newline can no longer slip through.
  - Gist and JSONBin IDs are checked before they go into a request URL.
  - Control Panel: PIN attempts are checked one at a time, so firing many at
    once can no longer get more guesses than the lockout allows.
  - Restoring a saved tab list never opens `javascript:`, `data:`,
    `vbscript:` or `blob:` links. Those aren't pages anyone saved; they're
    code or content written by whoever wrote the synced file. They stay in
    the list but can't be clicked. Favicons are only loaded from
    `https:` addresses or inline images, so a synced list can't make the page
    fetch arbitrary other addresses when it opens. They're requested without
    a Referer, and only for the rows on screen, so opening a long list no
    longer contacts every site in it at once.
  - Control Panel: the main process only answers the app's own page, in its
    own window, and the backup import only reads the file you picked in its
    dialog. Developer Tools are no longer available in installed copies.
  - Control Panel build: electron-builder 26, which clears the critical and
    most high-severity advisories in the build tooling. None of them shipped
    inside the app.
- **Control Panel 1.7.2** ships the Control Panel changes above, and is
  built on this release's sync engine. A profile whose bookmarks or tab
  lists are locked with a password it doesn't have now says so in the app's
  own words ("add it as the profile's encryption passphrase") instead of
  pointing at the extension's settings page. Like before, the app never
  writes to a copy it couldn't read.

## 1.6.18 — 2026-09-20

- **Gave the popup's "Sync Tabs" button the tab card's orange border**, so it
  reads as one of the three grouped tab actions (alongside "Save Tabs" and
  "My Tabs") instead of a plain default button that happened to be sitting
  next to them. Kept its default text color rather than also taking
  accent's orange text, so it stays visually distinct from "My Tabs" —
  grouped, not duplicated.

## 1.6.17 — 2026-09-20

- **Surfaced the encrypted settings-backup feature during setup, where it was
  previously unreachable.** `shared/settings-backup.js` already exported
  every credential (access code, sync name, password-lock passphrase) sealed
  with a passphrase, and could restore them in one step — but its whole card
  is in the wizard's `SIDELINED_IDS`, hidden until Finish, so there was no
  way to use it while actually setting up a second computer. Added two entry
  points around the existing logic instead of a second implementation of it:
  step 1 now has a "Restore your backup instead" box with its own passphrase
  field and file picker (`restoreSettingsFile()` in `options.js`, shared with
  the original restore button), and the final "You're all set" step explains
  the feature and adds a button that finishes the wizard, scrolls to the
  backup card, and focuses its passphrase field.

## 1.6.16 — 2026-09-20

- Renamed JSONBin's "Name for this computer" field to "Profile Name", to
  read consistently with the same label already used for the custom/GitHub
  Gist field. It remains a different, purely cosmetic per-computer field
  under the hood — JSONBin has no named profile to identify, since it keys
  everything off the API key alone.
- Matched its placeholder text with the other Profile Name field's style:
  both now show `e.g. Home, Work`, replacing "e.g. Home laptop, Work" and a
  bare "work".

## 1.6.15 — 2026-09-20

- **Fixed the browser's current tabs being pushed to a newly configured sync
  destination before Tabs sync was ever turned on, or before a password lock
  was set.** "Save and connect" unconditionally sent a `tabbysync-sync`
  message; its handler (`tabs/background-core.js`) calls `syncNow(true)`,
  and `force=true` skips the `settings.syncEnabled` check entirely — unlike
  bookmarks, whose own `isConfigured()` already requires `bookmarks.enabled`
  before a sync can run. That meant clicking "Save and connect" could sync
  your open tabs immediately, ahead of the "What should it keep in sync?"
  step that turns Tabs on, and ahead of the password-lock step before it.
  Gated both nudges on the engine's own enabled flag in `options.js`, the
  same pattern `applyPassphrase()` already used correctly elsewhere on the
  same page.
- Renamed "Name for this group of computers" to "Profile Name" (custom /
  GitHub Gist providers).
- Step 2's four self-hosting actions (make the file, upload it, fill in the
  code, save) now show as numbered orange circles instead of a plain
  browser "1." marker, so they read as steps to follow rather than prose.

## 1.6.14 — 2026-09-20

- **Fixed the guided setup asking for the self-hosted server's web address
  and access code before the file that creates them existed.** Step 1
  (`serverCard`) required a successful "Save and connect" — access code
  included — before "Next" would advance, but that code is only generated in
  step 2 (`selfhostCard`), whose own instructions said to scroll back up to
  step 1 once you had it. In wizard mode this was worse than an
  inconvenience: step 1 could not be passed at all until you already had
  values only step 2 produces. Restructured the flow so `selfhostCard`
  (generate the file, get its access code) now runs before a new
  `serverFieldsCard` (the URL/token/name fields and Save/Connect) — choosing
  a destination always advances immediately, and by the time Save is
  required, the access code is already filled in and only the uploaded URL
  is left to add. No step requires going backward.

## 1.6.13 — 2026-09-19

- **Duplicate detection missed the extension's own Options page** — two tabs
  both titled "TabbySync — Options" could end up saved as two separate
  entries even with duplicate checking on. Root cause: the popup's "Walk me
  through it" button opens `options.html?wizard=1`, and nothing ever
  dropped that query string from the tab's address afterward, so that tab's
  URL stayed `options.html?wizard=1` for its whole life — permanently
  different, character for character, from the plain `options.html` that
  `chrome.runtime.openOptionsPage()` (the gear icon, "Settings," etc.)
  opens. Every URL-exact-match check (Save Tabs' "don't save it twice,"
  "Clean up duplicates I already saved") is blind to two URLs that only
  differ by a query string, however identical the pages look. Fixed by
  clearing `?wizard=1` from the visible URL once it's done its job
  (`history.replaceState`, the same pattern already used for the saved-tabs
  page's own transient `?confirmId=` query) — a wizard tab now settles back
  to the exact same URL as any other Options tab. Verified against a real
  loaded copy of the extension in Chromium: the tab's URL cleans up to
  `options.html` and the wizard still renders and works.

## 1.6.12 — 2026-09-19

- **"Don't save it twice" only checked the tabs in the save you were doing
  right now, not anything saved before it** — so the same URL, saved in two
  separate Save Tabs actions, was saved twice despite that setting. Worse,
  the setting's real default (in `shared/config.js`) was actually "off"
  (`""`, resolved to "allow" — no dedup at all) until Options was opened
  once, which is where the *displayed* default of "Don't save it twice" was
  actually written to storage; anyone who saved tabs from the popup without
  ever opening Options got no deduping at all, contradicting what the
  dropdown showed.
  - The default is now applied where settings are read
    (`shared/config.js`'s `getConfig()`), not as a side effect of opening
    Options, so it holds from first install.
  - The default itself changed to checking every list already saved (was:
    only the tabs in the current save). "Don't save it twice" now means
    that; the batch-only behavior is still available, relabeled "Don't save
    it twice in the same action," for anyone who wants it. An install that
    already had a choice saved keeps it — nothing changes underneath an
    explicit choice.

## 1.6.11 — 2026-09-19

- **Fixed "Save Tabs" landing on a broken `…tablist.html[object Object]`
  URL** — a regression from 1.6.10's in-page modal change, and not
  limited to the confirmation prompt: it broke the saved-tabs page for
  every stash, confirmed or not. `openOrFocusList()` learned an optional
  query-string argument in 1.6.10, and `saved.then(openOrFocusList)`
  — a pre-existing line, written back when the function took no
  arguments — started forwarding whatever `saveState()` resolves with
  (the whole tab-state object) as that argument; `LIST_URL + object`
  stringifies to `...[object Object]`. Fixed by wrapping it in a plain
  function that calls `openOrFocusList()` with no arguments, which is
  what that line always meant to do.

## 1.6.10 — 2026-09-19

- **The "save and close many tabs?" prompt is now a modal on the saved-tabs
  page, not a separate OS window.** The window version always carried the
  browser's own plain title bar (no way to remove it via the extension
  APIs) and needed manual centering/sizing math that still left blank
  space depending on the platform. Replaced it with the same
  overlay/modal pattern this page already uses for its "Reopen 15+ tabs?"
  warning — a proper backdrop, a centered card with a short entrance
  animation, no native chrome, no empty space. Works from every trigger
  (popup, keyboard shortcut, right-click menu) the same way the window
  did: the saved-tabs page is already where every stash lands once it's
  done, so it's always available to ask in — the background worker opens/
  focuses it with the question encoded in its URL rather than messaging a
  possibly-not-yet-loaded tab, and the page shows the modal on load. Still
  falls back to a notification if the page itself can't be reached.

## 1.6.9 — 2026-09-19

- **Fixed the "save and close many tabs?" popup window scrolling and
  opening off-center.** `chrome.windows.create`'s width/height are the
  OUTER window size, title bar included — asking for exactly the
  content's own height (210px) left no room for the title bar, so the
  page scrolled. Sized the window generously past the measured content
  height instead, and stopped forcing the page itself to a fixed
  height so a size mismatch shows as blank space, never a scrollbar.
  Chrome has no "center window" option, so it's now centered by
  computing the midpoint of the last-focused browser window and
  passing that as `left`/`top` — falls back to Chrome's own default
  placement if that computation isn't available for some reason,
  rather than failing to open at all.

## 1.6.8 — 2026-09-19

- **Added a Home link to the popup's footer**, to the left of Privacy
  Policy, opening tabbysync.com in a new tab — same click-gated pattern
  as the existing Donate/Feedback links (nothing about your setup, your
  bookmarks or your tabs travels with it; it's an ordinary page load).
  Refined `test/privacy-policy.test.js`'s "reaches no server operated by
  its developer" check to match what it actually claims: no *automatic*
  reach to the developer's own domain (a fetch, a redirect, an embedded
  resource) rather than banning the string outright, since a link a
  person chooses to click was never the thing that test was written to
  catch — the existing PayPal/GitHub/JSONBin links already got this
  exact treatment.

## 1.6.7 — 2026-09-19

- **The "save and close a lot of tabs at once?" prompt is now its own small
  popup window, on by default (15+ tabs).** It used to be a desktop
  notification only; answering it now never means leaving the browser for
  the OS notification tray — a real extension window opens with the same
  Save & close / Cancel choice, works from the popup, the keyboard
  shortcut, and the right-click menu alike, and falls back to the
  notification only if the window itself can't open. It carries its own
  "Don't ask me again" checkbox, which turns the prompt off (same as
  setting it to 0 in Options) without having to leave the dialog.

## 1.6.6 — 2026-09-19

- **Fixed two Options fields silently saving something other than what was
  typed.** Bookmarks' "check for changes every ___ minutes" treated a typed
  `0` the same as an empty field and saved 5 instead of clamping to the
  field's own minimum of 1; Tabs' interval field had no floor at all, so a
  typed negative number saved as-is (harmless — the background poll already
  treats anything ≤0 as "off" — but the field could show a negative number
  indefinitely). Both now clamp correctly and write the clamped value back
  into the field, so what's on screen always matches what's active.
- **New: desktop notifications when a sync fails**, off by default, one
  toggle each under Bookmarks/Tabs > More options. Fires once when a sync
  transitions into failing, not on every retry of one that's already down —
  for when the popup isn't open to show the error dot. Needs the new
  `notifications` permission (disclosed in the privacy policy).
- **New: a "never save tabs from these sites" list for Tabs.** A
  newline/comma-separated list of domains (subdomains included); a tab on
  one of them is left exactly as it is by "Save Tabs" — not saved, not
  closed.
- **New: "ask before saving & closing more than N tabs at once."** 0 (the
  default) never asks. When it fires, the confirmation is a notification
  with Save & close / Cancel buttons rather than a dialog, so it works the
  same whether "Save Tabs" was triggered from the popup, the keyboard
  shortcut, or the right-click menu — none of which is guaranteed to have a
  page open to show a dialog in.
- **New: "Recently deleted" retention is now a setting** (Tabs > More
  options, default 30 days, same as before) instead of a hardcoded number —
  the saved-tabs page's own copy about it now reads the real value too.

## 1.6.5 — 2026-09-19

- **The popup's logo is now a menu, and its two cards only show their
  buttons on hover.** Every card used to carry its buttons and its
  enable toggle at all times; a card now shows just its status until
  you hover it (or tab to it with a keyboard), at which point the
  toggle and that card's buttons float in over a light blur — the same
  blur-then-float move the fresh-install prompt already used. The logo
  doubles as a second way to reach the same actions: click it — a
  ring traces its outline, spinning blue into orange and back (only
  the gradient's angle animates, so the ring itself stays put) to mark
  it as live — for a dropdown grouped by section. Both paths trigger
  the same buttons, so there is nothing to keep in sync beyond
  disabled state.
- **Renamed the popup and saved-tabs-page buttons to say what they
  do.** "Sync now" is now "Sync Bookmarks" on the bookmarks card and
  "Sync Tabs" on the tabs card, "Save my tabs" is "Save Tabs", "My
  lists" is "My Tabs", and the popup's "Shared as" is "My Profile".
  Carried into the saved-tabs page's own Sync button, its empty-state
  instructions, and the README.
- **The Advanced and delete options section reads as dangerous before
  you touch it, not just after.** Its border and heading used to turn
  red only once opened; both are red at rest now, so the one section
  on the options page that can permanently delete synced data looks
  the part before anything is clicked.
- **The Windows Control Panel promo moved into the popup**, from a
  bare bottom bar to its own card with a tagline, using the room the
  cards' now-hidden buttons freed up above the profile footer. Still
  reads its name, tagline and URL from shared/desktop-app.js, same as
  the other two entry points.

## 1.6.4 — 2026-09-10

- **Fixed `store/paste/14-amo-reviewer-notes.txt` going over AMO's 3000-
  character cap on Notes to Reviewer.** The previous update added a
  paragraph explaining the one skipped test without checking the length —
  it landed at 3258 characters and AMO silently truncated it mid-sentence
  on submission. Trimmed back to 2912 (compressed the explanation to one
  line, tightened the test-sync paragraph without dropping either method
  it describes) and corrected `00-READ-ME.txt`'s character counts for the
  files that changed this session.

## 1.6.3 — 2026-09-10

- **The reCAPTCHA-key test now runs from a source-code archive, not just a
  git checkout.** It shells out to `git ls-files` to know which files are
  actually committed — `scripts/package.sh source` builds AMO's source
  upload with `git archive`, which has no `.git` directory, so that call
  had nothing to read and failed the test outright (caught while verifying
  this exact upload works before submitting it). It now skips there instead
  of failing, since "tracked by git" has no meaningful answer without one.

## 1.6.2 — 2026-09-10

- Updated the stale test count and zip filename in
  `store/paste/14-amo-reviewer-notes.txt`'s rebuild instructions (187 → 223
  tests, `-1.3.15-` → `-1.6.1-`) ahead of an AMO source-code submission.

## 1.6.1 — 2026-09-10

**Docs and marketing catch up to guided setup.**

- The marketing site, README and Chrome Web Store copy now mention guided
  setup as an install option, alongside a new screenshot of it
  (`scripts/screenshots.mjs` gained a `wizard` page, captured with storage
  cleared so it shows a fresh install rather than an already-configured one).
- Every other screenshot on the site and in the README was regenerated —
  they had gone stale across this session's popup, tab-list and Options
  layout changes (the header reorganizations, the popup's two-column header,
  the Control Panel card moving to the top of Options, and more).

## 1.6.0 — 2026-09-10

- **Guided setup's "You're all set" screen throws confetti.** A brief burst
  across the whole page when the last step finishes, in the same colors the
  rest of the page already uses. Plain CSS and DOM, cleared out afterward —
  nothing lingers, nothing pulled in from outside.

## 1.5.3 — 2026-09-10

- **The guided setup hint arrows are bigger and bolder** — easier to notice
  on a first visit.

## 1.5.2 — 2026-09-10

- **Guided setup's Back/Next bar points at itself.** Two small curved red
  arrows above the bar, pointing down at the step count and at Next — the
  two things worth noticing there on a first visit.

## 1.5.1 — 2026-09-10

- **Fixed low-contrast text on the popup's "Not set up yet" prompt.** "Takes
  about two minutes" sat directly on the blurred cards behind it with no
  backing of its own, so its color depended on whatever happened to be
  blurred at that spot — sometimes a card's own accent color, sometimes a
  toggle track — and was hard to read either way. Both lines now sit on a
  small solid card instead.

## 1.5.0 — 2026-09-10

**Guided setup, and a tidier popup and Options page.**

- **Guided setup.** A fresh install's popup now shows the bookmarks/tabs
  cards blurred behind two buttons instead of a text banner: **Walk me
  through it**, or **Set up manually**. Manual opens Options exactly as
  before. Guided opens the same page in a step-by-step mode that shows one
  of the existing four setup steps at a time behind a Back/Next bar — same
  fields, same save and test buttons underneath, so there is exactly one
  place that knows how to save a destination, not a second simplified copy
  of it. It skips the self-hosting step for anyone who didn't pick "My own
  website", and ends on a "You're all set" screen that points at the rest
  of the page (password lock, backups, the Control Panel app on Windows)
  rather than implying that's finished too.
- **The saved-tabs page and Options both make more of their header.** Sync
  now and the Windows Control Panel mention moved out of the saved-tabs
  page's **More** menu and into the header next to the theme picker, the
  Control Panel one now a label plus its own Download button (and, on
  Options, moved up to sit right under the sync status). The Options header
  also drops its redundant "Settings" label.
- **The popup's header is two columns** — the logo on the left, **Options**
  on the right — instead of a logo row on top of a second row for the same
  two things, and drops the sync-method line between them, so the whole
  popup fits without scrolling. The bookmarks card's duplicate **Options**
  button by its own Sync button is gone; the one in the header was always
  the same page.
- **The Control Panel card shows a real screenshot of the app**, swapped
  for light or dark to match the page's own theme, instead of one fixed
  picture.

## 1.4.0 — 2026-09-10

**TabbySync is on Firefox, and your settings can finally be backed up.**

- **The Firefox add-on is published.** Same extension, same file format, same
  server: a bookmark saved from Firefox and one saved from Chrome land in the
  same file under the same sync name. One codebase builds both — only the
  manifest differs. Firefox 140 or newer, which is where Mozilla's built-in
  data-collection consent screen landed.
- **Back up your settings.** Options grows a **Back up these settings**
  section. Until now the saved-tabs page could export your tab *lists*, but
  every setting — the server address, the access code, the sync name, the
  password lock — lived only in this browser's storage and nowhere else. That
  survives a store update, but it does not survive the extension's identity
  changing: a browser treats a hand-loaded copy and the store copy as two
  different extensions with separate storage, so replacing one with the other
  reads as a fresh install and every credential has to be retyped. Nothing was
  ever lost from your sync destination when that happened — a first sync with
  no merge base merges rather than deletes — but retyping a bearer token is
  not a recovery plan.

  Two shapes, and the difference matters. **Save settings** leaves your access
  code and password lock out of the file entirely: safe to email yourself, and
  you re-enter those two afterwards. **Save settings and credentials** carries
  everything and is therefore *always* encrypted with a passphrase you choose
  (AES-256-GCM, the same scheme used for your synced data). There is no third
  option, and no way to write a working access code to a file in the clear.

  Saved tab lists are deliberately not included — they have their own backup
  on the saved-tabs page, they are already synced, and restoring a stale copy
  over a live sync could resurrect lists you deleted on another machine.
  Restoring is a partial write: anything the file does not mention is left
  alone, so a credential-free backup restored onto a working install never
  blanks a credential that install already has.

  **On privacy:** this is the first thing in TabbySync that can write your
  credentials to a file. It happens only when you ask for it, the file goes
  where you choose on your own computer, nothing is uploaded, and the
  credential-carrying shape cannot be written unencrypted.
- **The Windows Control Panel is mentioned in the extension.** It has existed
  for a while and the extension never said so. It is now in the saved-tabs
  **More** menu, behind one row in the popup, and as a card at the bottom of
  Options — shown only on Windows, since that is the only place it runs.

**Control Panel 1.7.1.**

- **1.7.0 broke the lock, and 1.7.1 is mostly here to undo that.** If you had
  set a PIN, 1.7.0 stopped telling the app you were still using it, so it
  locked itself after the idle time whatever you were doing — and then failed
  to draw the lock screen, leaving a window that looked open and answered
  every click with "TabbySync Control Panel is locked". Restarting and
  entering the PIN was the only way on. Nothing was lost and nothing on your
  sync destination was touched; it was a wiring mistake in the layer between
  the window and the app, added while Windows Hello was being built. Installs
  with no PIN set were never affected. Update to 1.7.1.

- **Importing an encrypted backup did nothing.** Exporting worked, and so did
  importing an unencrypted backup. But a backup exported *with* credentials
  asked for its passphrase, accepted it, closed the dialog — and then imported
  nothing at all. No error, no message, nothing in the log. The dialog's
  "cancelled" signal also fired on the way out of the success path, and it won
  the race against the result. Only encrypted backups went through that
  dialog, which is why the plain ones kept working and hid it. Fixed, with a
  test that fails if the two steps are ever put back in the wrong order.
- **Windows Hello.** Unlock with a fingerprint, face or Hello PIN instead of
  typing the app's PIN. Turn it on in **Options → Security**. Once it is on it
  asks by itself — at launch, and when you come back to a locked window. Not
  when you press **Lock now**, which you meant, and not again after you
  dismiss it, because a prompt you cannot get past is worse than a click.

  Be clear about what this is: a faster way through the same lock, not a
  stronger one. Windows Hello confirms it is you; it does not encrypt
  anything, and your profiles are protected at rest exactly as before, by
  Windows itself, tied to your Windows account. What it buys is not typing
  four digits.

  Your PIN stays set, always. Hello cannot be turned on without one, turning
  the PIN off turns Hello off with it, and the lock screen always shows the
  PIN box underneath. A fingerprint reader that dies, a driver update, or a
  policy change must never be the thing that locks you out of every profile
  you have — so it never can be.
- **Test builds, if you want them.** **Options → Updates → Which builds to
  accept** can be set to include pre-releases, so a fix can be tried before it
  goes out to everyone. Off by default, and switching back to stable never
  rolls you backwards.

## 1.3.16 — 2026-09-08

**Recently deleted is back on the toolbar, and long pages fold up.**

- **"Recently deleted" is a toolbar button again.** 1.3.15's tidy-up moved it
  into the **More** menu, and a menu is the wrong place for the thing you
  reach for when you have just deleted the wrong list — you are already
  flustered, and it is one more click and one more guess about which menu.
  It sits next to **Reopen everything** now, where it used to be. Nothing
  behind it changed: same 30-day window, same restore, same permanent delete.
- **Lists collapse.** Every list has a ▾ on the left that folds it up to its
  header row, and the count next to the name does the same thing for anyone
  aiming at the words rather than the arrow. **Collapse all** on the toolbar
  does the lot, and turns into **Expand all** once everything is folded. A
  page holding a dozen saved lists was several screens of scrolling to get
  from the first to the second; now it can be one screen.
- **Which lists are folded is remembered.** It survives closing the page, and
  the browser. Deliberately *not* synced: whether a list is folded is about
  the window in front of you rather than about the tabs, so it lives in its
  own local key (`sl.tab.ui`) that never leaves the machine and never
  triggers a sync. Nothing new is sent anywhere, which is why this doesn't
  change what the privacy policy says.
- **Searching still finds things inside folded lists.** A query opens any
  folded list that matches for as long as the query is in the box, then puts
  it back exactly as it was — a search that silently skipped everything you
  had tidied away would be worse than no search.

**Control Panel 1.6.0.** The Saved tabs panel could already fold lists, but
forgot which were open the moment you switched profiles or closed the app.
Now it remembers, per profile, in the app's own `settings.json` (never in the
synced tab data, for the same reason as above), and gets the same
**Expand all** / **Collapse all** toolbar button. Two new features alongside
it:

- **A PIN lock.** First launch offers to set a 4–12 digit PIN. Once set, the
  app asks for it at every start, after however many idle minutes you choose,
  and whenever you pick **Lock now** (`Ctrl+L`, or the tray menu). Reloading
  or restarting always relocks regardless of the idle setting. Change it,
  change the timeout, or turn it off in **Options → Security**.

  The lock is enforced in the app's main process, not by the screen you see:
  while locked, every IPC channel refuses except the four the lock screen
  itself needs, so a locked app hands out no profile, credential, bookmark or
  saved tab however it is asked. The PIN is stored as a salted `scrypt` hash
  in its own `security.json` that **fails closed** — a damaged file leaves the
  app locked and names the file to delete, rather than quietly unlocking it —
  and wrong attempts are counted on disk with an escalating delay, so
  relaunching the app doesn't reset the count.

  What it is not: encryption. Your profiles sit in the app's data folder
  under your Windows account either way, and the DPAPI protection on the
  credentials inside them is tied to that account rather than to the PIN, so
  anyone already signed in as you can still read them with the app closed.
  This stops the person who sits down at your unlocked desk; it is not a
  defence against someone who has your Windows login. The setup screen,
  Options and the in-app privacy policy all say so in as many words.

- **Export and import everything.** **Options → Backup** writes every profile
  and every app setting to one file. *Without credentials* omits all tokens
  and sync passphrases — safe to keep anywhere, at the cost of re-entering
  them after restoring. *Everything, including credentials* is always sealed
  with a passphrase, using the same AES-256-GCM/PBKDF2 envelope the extension
  uses for its own backups. There is no third option: nothing in this app
  writes a live token to a file in the clear.

  Importing shows what is in the file first — profile count, names, whether
  it carries credentials, when it was written — then asks. **Add** brings
  them in alongside what you have, with fresh ids, changing no settings.
  **Replace** deletes every profile in the app and restores the file exactly,
  settings included, behind a second confirmation. Neither touches anything
  on your sync servers.

The in-app privacy policy now covers both: what `security.json` holds (a salt
and a hash, never the PIN), what an export contains in each of its two shapes,
and the plain statement that the PIN locks the window rather than the files.

## 1.3.15 — 2026-09-06

**What AMO rejected, and what it warned about.** 1.3.14 was refused at upload
for a missing manifest key; the warnings alongside it were worth acting on too.

- **`data_collection_permissions` is now declared.** Since November 2025 every
  new Firefox add-on must state what data leaves the browser, and Mozilla
  defines that as "any data collected, used, transferred, shared, or handled
  outside the add-on or the local browser" — which is what syncing *is*. So
  TabbySync declares `bookmarksInfo` and `browsingActivity` as required.
  Nothing is optional and `technicalAndInteraction` is absent, because there is
  no telemetry. Firefox shows this as "Share bookmarks information with
  extension developer": Mozilla's wording, identical for every add-on, and
  wrong about this one — the developer receives nothing and the destination is
  the one you chose. The privacy policy now has a section saying exactly that,
  because the install screen is where people will meet it. Declaring `"none"`
  would have been the comfortable answer and a false one.
- **Firefox 140 is the new floor**, up from 128. The built-in consent screen
  arrived in 140, and an add-on that declares data collection has to carry its
  own consent UI on anything older. 140 is an ESR, so nobody on a supported
  Firefox is left behind.
- **No markup is built out of variables any more.** AMO flagged four
  `innerHTML` assignments. Two of them interpolated the Server URL straight
  from the input box, so markup typed into that field ran in the settings page
  — a real injection, if only into your own browser. Those previews are built
  as DOM nodes now, and a test fails on any `innerHTML` that isn't a constant.

The `tabs.group` warnings are expected and left alone: that API is Chrome-only,
the code already checks for it, and reopening as a tab group degrades to plain
tabs on Firefox.

## 1.3.14 — 2026-09-06

**The Firefox port, corrected by running it.** 1.3.13 shipped a Firefox build
that had never been loaded in Firefox. It loads and syncs; two things it got
wrong only exist there.

- **Bookmarks arrived in the wrong folder.** Chromium's bookmark roots are
  `[Bookmarks bar, Other bookmarks, …]`; Firefox's are `[Bookmarks Menu,
  Bookmarks Toolbar, Other Bookmarks, Mobile Bookmarks]`. Reading the first
  child as the toolbar put every synced bookmark into the Bookmarks Menu, which
  Firefox hides by default — indistinguishable, from the outside, from nothing
  having arrived. Both roots are now located by their fixed ids in each
  browser. Firefox's Bookmarks Menu stays unsynced: the model has two roots,
  and quietly merging a third into "Other bookmarks" would move real bookmarks
  without being asked.
- **"Save and connect" said access wasn't granted, without asking for it.**
  Firefox only honours `permissions.request()` while the click that led to it
  is still on the stack; the save handler asked after several `await`s, so the
  request was refused with no prompt shown. It is now made first, and its
  answer collected afterwards. If it is refused anyway the page says what the
  browser said, instead of a bare "access wasn't granted" — and an existing
  grant is checked before reporting failure at all.

- **The merge base is now keyed to the folders it came from, too.** Fixing
  which roots are synced moves the goalposts under the cached base: the
  bookmarks it holds are missing from the *new* pair of folders, which the
  merge would have read as "the user deleted all of them" and pushed to the
  server as a deletion. The cache key already covered the destination (1.3.12);
  it now covers the two local root folders as well, so a change there is
  treated as a first sync — union, never delete. On the first sync after
  updating, bookmarks that ended up in Firefox's Bookmarks Menu are *moved*
  into the toolbar rather than duplicated, because the id map that says which
  live bookmark is which survives the change.

Neither of the first two changes anything on Chrome: the root ids it uses are the ones it always
used, and it was never strict about when a permission may be requested. The
third costs Chrome one union merge on the first sync after updating, because
the cache key's shape changed: a bookmark deleted locally and not yet synced
comes back instead of being deleted. That is the direction to err in.

## 1.3.13 — 2026-09-06

**A Firefox build, from the same source.** No second copy of the code and no
`firefox/` folder — one source tree, two manifests, two zips.

- **What differs, and only what differs.** Firefox has no MV3 service worker,
  so its background is an event page; it has no `tabGroups` API, so that
  permission is dropped; and it needs an add-on id. `scripts/make-manifest.mjs`
  derives all three from `manifest.json`, so the version, name, icons, pages and
  commands can only ever come from one place. `test/firefox-build.test.js`
  fails if they diverge.
- **`shared/browser-compat.js`** loads before anything else on every page and
  in the worker. On Chrome it does nothing at all. On Firefox it points
  `chrome` at the promise-based `browser`, which is what makes the existing
  promise-style code work unchanged. The five places that still passed a
  completion callback now use promises, which both browsers answer — a callback
  is silently ignored by `browser.*`, so it would have worked in exactly one
  browser. A test fails if one comes back.
- **Reopening as a browser tab group is the one thing Firefox does not get.**
  The code already checked for the API and fell back to ordinary tabs, so
  nothing breaks; the option simply has no effect there.
- **Two commands, or a tag.** `sh scripts/package.sh` and
  `sh scripts/package.sh firefox` build the two uploads; the Firefox one stages
  a copy so a build never edits the working tree. Pushing a tag that matches the
  manifest version runs `.github/workflows/release.yml`, which tests, builds
  both, checks each manifest is the right shape for its store, and attaches them
  to a draft GitHub Release.
- **Not yet run in Firefox.** The port is written and reasoned about; it has
  never been loaded in the browser it targets, because there isn't one in the
  environment it was written in. Expect a round of corrections once it is.
  (It was: see 1.3.14.)

## 1.3.12 — 2026-09-05

**Reopening saved tabs can no longer take your machine down.** Reported by a
user who pressed "Reopen everything" with a few hundred tabs saved and watched
the browser try to open more than 800 at once. It asked nothing first, had no
ceiling, and created every tab in one burst.

- **It asks first.** Above 15 tabs you get the count and three answers: open
  the first 25, open all of them, or cancel. Nothing is opened until you pick,
  and the safe answer is the one under the cursor. A handful still just opens.
- **It opens them slowly enough to be stopped.** Tabs are created a few at a
  time with a pause between, so the browser stays responsive and a **Stop**
  button, Escape, or a click outside the dialog halts it wherever it has got
  to. This applies to reopening one list as well as everything, and to
  reopening as browser tab groups.
- **A stopped restore never clears your lists.** With "remove links after I
  reopen them" turned on, a restore that was stopped a third of the way through
  used to be indistinguishable from one that finished. Removal now happens only
  when everything actually opened; anything less leaves the lists exactly as
  they were.
- The redesign in 1.3.9 made this easier to hit by accident: "Restore all" used
  to be one of nine buttons in a crowded toolbar, and became the single
  highlighted action next to the search box. The button stays where it is —
  it is the right thing to have there — but it now asks before doing something
  that cannot be undone by closing a tab.
- `npm run e2e:bulk` drives all of it in a real browser; `test/bulk-open.test.js`
  keeps the guard wired into every path that opens tabs in bulk.
- **The documentation caught up with the rename.** The README, the marketing
  site and the privacy policy still walked people through "Save & grant
  access", "Bearer token", "Stash all tabs", "Options → Delete data" and
  "Options → Encryption" — none of which have been the names of those things
  since 1.3.9. Instructions that name a button nobody can find are worse than
  none, so they now match what is actually on screen. No claim in the policy
  changed; the paths it points at did.

## 1.3.11 — 2026-09-05

**A safety brake on the bookmark sync.** 1.3.10 fixed the one bug that was
deleting bookmarks. This is the guard for the next one, whatever it turns out
to be: instead of trying to enumerate the ways a sync can go wrong, it looks
at what a sync is about to do and stops if that looks like an accident.

- **What it does.** Before anything is written, the engine compares what is in
  the browser now with what the merge would leave. If you have at least 20
  bookmarks and fewer than a fifth of them would survive, the sync stops. The
  browser keeps what it has, the destination keeps what it has, and nothing is
  pushed either way.
- **What it does not do.** Deletions you make yourself never trip it — they are
  already gone from the live tree by the time a sync reads it, so nothing is
  being removed. Under 20 bookmarks it does not look at all, and above that it
  only objects when four fifths would go at once. A brake that argued with
  ordinary tidying would teach people to click through it, which is worse than
  no brake.
- **You can lift it, because sometimes the deletion is real.** Options shows
  what was stopped and offers the only two answers that exist: **keep what's in
  this browser**, which uploads your bookmarks over the saved copy, or **accept
  the deletion**, which runs the same sync again and applies it. The safe one
  is offered first and cannot lose anything.
- `scripts/e2e-switch-destination.mjs` now also proves this end to end: it
  syncs 28 real bookmarks, empties the file on the server the way another
  machine would, and checks that the sync is refused with all 28 still in the
  browser — then lifts the brake and checks the deletion goes through.

## 1.3.10 — 2026-09-05

**Fixes data loss: switching sync method could delete every bookmark in the
browser.** If you had synced to one destination and then changed the sync
method, server URL or sync name, the next sync emptied your bookmarks. This
was reported by a user who hit it while trying out the rebuilt Options page,
and it is fixed here.

- **What went wrong.** A three-way merge needs a base — "what both sides last
  agreed on". The engine cached that base after every sync but never recorded
  *which destination* it agreed with. Point it at a different destination,
  which has no file yet, and the merge is asked a question with only one
  sensible answer: base has 400 bookmarks, the remote has none, therefore the
  remote deleted 400 bookmarks — so it deleted them locally too, and then
  pushed the emptied tree up. The merge behaved exactly as designed; the
  inputs it was handed were wrong. `deleteWins` made no difference, because
  this was never a conflict.
- **The fix.** The cached base is now stamped with the destination it belongs
  to (sync method, server URL and sync name), and the engine refuses it when
  that no longer matches. It also refuses it when the destination has no file
  at all, which covers the same hazard arriving by other routes — a new
  account, a server restored from backup, a file deleted by hand. In both
  cases the sync merges as a first sync, which unions and can never delete.
  A genuine deletion made on another computer still propagates, because that
  arrives as a remote file that exists and is empty, which is a different
  thing entirely.
- **If this happened to you**, your bookmarks are almost certainly still on
  the destination you started with: the emptied tree was pushed to the *new*
  destination, not the old one. Update to this version first, then set the
  sync method back to the original one, with the same server URL, token and
  sync name, and sync. Do not change the password lock before you do — that
  path overwrites the destination with what is currently in the browser.
- **How it is guarded now.** `test/switch-destination.test.js` pins the
  engine's two refusals and the merge behaviour around them, and
  `scripts/e2e-switch-destination.mjs` reproduces the whole thing end to end:
  it loads the extension for real, makes actual bookmarks, syncs them to a
  mock server, switches destination underneath it and checks the bookmarks are
  still there. Run with `npm run e2e:switch`. The unit test alone could not
  have caught this, because nothing was wrong with the merge.

## 1.3.9 — 2026-09-05

**The Options page was rebuilt around four questions instead of forty
controls, and the popup now speaks the same language.** No setting was
removed and nothing syncs differently; this is about what the pages ask you,
and in what order.

- Options opened on **Server URL** and **Bearer token** — the most technical
  things in the extension — above any mention of bookmarks or tabs, and then
  ran roughly forty controls down a single scroll, ending in a fully expanded
  section that permanently deletes your synced data. It is now four numbered
  steps: where the data lives, how to reach it, what to call this group of
  computers, and a password to lock it with. Everything else is one
  disclosure deeper.
- **Two different fields were both labelled "Sync name."** One's help text
  began "Unlike the Sync name for other methods…", which only parsed if you
  already understood the model. They are now "Name for this group of
  computers" and "Name for this computer", and only one shows at a time.
- **Three separate boxes asked for a passphrase**, meaning three different
  things: the encryption passphrase, a bookmark backup passphrase, and a tab
  backup passphrase. The encryption one is now a single "password lock" with
  an on/off switch; the two backup fields say on their face that they are
  about the file you save to your own computer.
- **The sync-method dropdown became three choices phrased as outcomes** —
  "My own website" (still the default and still the most private), "My GitHub
  account", "Just get me going" — each carrying the privacy trade-off it
  makes. The `<select>` behind them is unchanged and still the single source
  of truth, so nothing about how a destination is saved or reached moved.
- **GitHub and JSONBin now have real setup guides.** Both need an account and
  a key fetched from someone else's website, which used to be explained in a
  dense block of prose wedged under the dropdown. A "Show me how, step by
  step" button opens a full walk-through: every screen, what to choose for
  token expiry and permissions, and what to do when it fails. Both open with
  what the choice costs you in privacy.
- **Self-hosting is no longer a card everyone scrolls past.** It appears as
  step 2 only for the destination that needs it, as a numbered walk-through
  with the file generator as its first step. The remaining steps renumber, so
  the page never counts 1, 3, 4.
- **A status band answers the question the page never answered:** whether any
  of this is actually working. It reads the same status both engines already
  report to the popup, and says so plainly when the last sync failed rather
  than showing green while the popup shows red.
- **"Test connection" no longer reports a 404 as good news.** Same check,
  answer in words.
- **Duplicate handling has a default.** It was a required dropdown with no
  default, so setup could not finish until you ruled on a question you had no
  basis to answer yet. It now defaults to skipping repeats within a single
  send, and that default is written to storage on first load so the setting
  and the UI can never disagree. An install that already had a choice saved
  keeps it.
- **The popup follows the same vocabulary.** "Sync: Self-Hosted" became "Your
  website" with a status dot that mirrors the settings band; "Encryption
  on/off" became "Password lock"; "Stash tabs" and "Open tabs" became "Save
  my tabs" and "My lists"; the profile box says what the name is for. The
  popup's height is unchanged, so it still never scrolls.
- **The saved-tabs page got the same treatment.** Its toolbar was nine
  controls in a row — Restore all, Delete all, Export, Import, Trash,
  Options, Sync now, a checkbox and the search box — with the sync status
  squeezed onto the end. It is now the search box, one button ("Reopen
  everything"), and a **More** menu holding the rest, under the same status
  band the settings page and popup use. Each saved list was five buttons
  before you could see which list it was; the name now comes first, followed
  by **Reopen** and a **⋯** menu with "reopen as a browser tab group", "save a
  backup of this list" and "delete". Nothing was removed, and the drag-and-drop
  reordering, search and merge behaviour are untouched.
- **The same words everywhere.** "Stash" is "save", "restore" is "reopen",
  "groups" are "lists", "Trash" is "Recently deleted", "Encrypted" is
  "password lock", and the empty page now names the popup button — **Save my
  tabs** — that actually exists rather than one that was renamed a version ago.
- **Screenshots** in `docs/screenshots/` and on the marketing site were
  regenerated from the rebuilt UI by `scripts/screenshots.mjs`.

## 1.3.8 — 2026-09-04

**Self-hosted server URLs must now use HTTPS.** This is a deliberate
restriction, and it removes a way to configure TabbySync that was never safe.

- The access token is sent in an `Authorization: Bearer` header on *every*
  request. That header sits outside the encrypted file body, so the
  end-to-end encryption passphrase never covered it. Over a plain `http://`
  endpoint the token crossed the network in the clear — and with it, anyone
  on the path could delete or overwrite the synced file, or replay an older
  (still validly encrypted) copy back at the browser. Encrypting the contents
  never fixed any of that.
- The Options page now refuses to save, or to test, a self-hosted server URL
  that is not `https://`. The single exception is `http://localhost` /
  `http://127.0.0.1`, which never leaves the machine and which browsers
  already treat as a secure context. Matching a hostname like
  `localhost.example.com` does not count.
- `optional_host_permissions` in the manifest narrowed from
  `http://*/*` + `https://*/*` to `https://*/*` plus those two loopback
  hosts, so plain-http access to an arbitrary site is no longer even
  grantable. The two lists are pinned to each other by a test, since a
  validator that allowed a host the manifest cannot grant would only produce
  a saved config that never syncs.
- The privacy policy previously said TabbySync "will accept a plain
  `http://` endpoint" and described the exposure as covering the file names
  and the fact that you sync. That understated it: it never mentioned the
  token. Both the behaviour and the wording are fixed here.

Gist and JSONBin destinations are unaffected — those were always fixed
`https://` API hosts.

## 1.3.7 — 2026-09-03

**Tabs sync — the actual root cause of the permanent conflict.** Everything
before this in the 1.3.x line treated the conflict as a *race* between two
writers. It never was. A single machine, with every other copy of the
extension disabled, hit it on every sync, deterministically.

- `ETag` is a **response** header, and things between `tabbysync.php` and
  the browser rewrite it in transit. Apache's `mod_deflate` appends
  `-gzip` when it compresses a response (`"abc…"` → `"abc…-gzip"`);
  proxies and CDNs downgrade it to a weak validator (`W/"abc…"`). The
  client stored whatever it received and handed it straight back as
  `If-Match`, and the server compared that against a freshly computed
  `'"' . md5_file(...) . '"'`. Once anything rewrote the ETag, that
  comparison could never succeed again — so **every** conditional write
  failed with 412, forever, with nothing else writing.
- This is why deleting the server file "fixed" it exactly once: with no
  file there's no ETag, so the write goes out unconditional and succeeds
  — and the very next sync, now that the file exists, conflicts again.
  It's also why retrying never helped (every retry re-reads the same
  rewritten ETag), why disabling the second machine changed nothing, and
  why bookmarks was never affected (that engine never sends `If-Match`).
- Fixed in the client (`shared/providers.js`): the md5 core is extracted
  from the ETag and re-quoted canonically before it's stored or sent back,
  so `"<md5>-gzip"` and `W/"<md5>"` both round-trip correctly. **This works
  against an already-deployed `tabbysync.php` — no need to re-upload the
  server script.** An ETag that isn't ours is passed through untouched, so
  a non-TabbySync endpoint behaves exactly as before.
- Also hardened the generated `tabbysync.php` to compare only the md5 core
  of each validator, for anyone deploying a fresh copy. A genuinely
  mismatched ETag is still rejected with 412 — conflict detection is
  fixed, not disabled. Verified end-to-end against the real script: the
  previous version answers 412 to both rewritten forms, this one answers
  200, and both answer 412 to an actually-wrong ETag.

## 1.3.6 — 2026-09-03

**Tabs sync.** A second, independent bug behind the persistent conflict,
found after 1.3.5's fix wasn't enough on its own — confirmed by reproducing
it with the OTHER device's extension fully disabled, ruling out a second
device entirely.

- `syncNow()` had no protection at all against two of its own calls
  overlapping — a manual click racing `schedulePush`'s own debounced
  auto-push, or two automatic triggers close together. This was never
  new: it's exactly how the original 1.3.0 code always worked, just rare
  enough in ordinary use not to surface. Two overlapping calls on the
  SAME device write to the file independently, and since even an
  encrypted no-op write changes the file's bytes (fresh salt/IV every
  time — see the passphrase note below), any such overlap conflicts:
  this extension racing against itself, no second device required.
  Overlapping calls are now queued so at most one is ever actually
  talking to the server at a time.
  - This is deliberately NOT the same fix 1.3.3 tried and had to be
    reverted for: that version made an overlapping call share the
    already-running call's result, which quietly broke manual "Sync now"
    (a click would just inherit whatever automatic attempt was already in
    flight instead of getting its own). Queuing instead means every call
    still gets its own complete, independent sync — settings and local
    state read fresh at the moment it actually starts — just run one at a
    time instead of overlapping.
- Noted for anyone chasing something similar: if you use the encryption
  passphrase, every write re-encrypts with a fresh random salt and IV, so
  the file's bytes (and its ETag) change on the server on every single
  write — even one that changes nothing. That's not a bug and isn't being
  changed, but it does mean there's no accidental tolerance for two
  writes landing close together; the queue above is what actually
  prevents that, not anything about encryption itself.
- Added test/tabs-sync-queue.test.js, verified to fail without this fix
  and pass with it (checked both ways): two overlapping calls must run
  strictly one after another, and each must still get its own outcome
  rather than sharing the one ahead of it in the queue.

## 1.3.5 — 2026-09-03

**Tabs sync.** Found and fixed the actual bug behind the persistent
conflict — not a timing issue, present since well before this week's
retry-logic work (1.3.4 reverted all of that, and this reproduced anyway
with only one device writing).

- `parse()` (the code that reads a synced tabs file back into memory)
  fell back to `uid()` — a fresh random id — for any group missing its own
  `id`. That fallback is not deterministic: parsing the *exact same file*
  twice produced two *different* ids for that group. Since the merge
  matches "the same group" across a local copy and a freshly pulled
  remote copy purely by id, a group with an unstable id looks brand new
  on every single sync — the state can never be recognized as unchanged,
  so a sync never stops needing to push, and a push against a file that
  keeps looking different can conflict indefinitely, with no second
  device involved at all. A group written by this extension always
  carries its own id, so this only bit a malformed or pre-id-scheme
  legacy entry — but for that entry, this fallback was the entire
  difference between converging and never converging. The fallback id is
  now derived deterministically from the group's own content, so parsing
  the same file twice always produces the same id.
- Added `test/tabs-parse.test.js`, which fails without this fix and
  passes with it (verified both ways): parsing the same file twice must
  produce the same id, and merging two such parses of identical content
  must report no change.

## 1.3.4 — 2026-09-03

**Tabs sync — revert.** 1.3.1 through 1.3.3 tried to make the tabs engine's
conflict handling more resilient (more retries, a background follow-up, a
randomized schedule) and instead made it worse: multiple sync profiles
that don't even share a sync key — and so can't legitimately conflict with
each other at all — started reporting conflicts, and manual "Sync now"
stopped reliably clearing the error the way it always had before. The
retries that were meant to be fixing the problem overlapped with each
other closely enough to trigger the extension racing against **itself** on
a single profile, with nothing else involved.

Rather than chase that with another forward patch, `tabs/storage.js` and
`tabs/background-core.js` are reverted to exactly what 1.3.0 shipped —
back to the original single-retry conflict handling, no background
follow-up alarm, no randomized poll offset. If you were on 1.3.1–1.3.3,
update and reload; this removes the extra retry behavior entirely rather
than layering another fix on top of it.

The one change from that work kept: the popup now refreshes when the
background reports a sync just ran, instead of only reading status once
when opened. That part never touched sync behavior — only what the popup
displays — and isn't implicated in the regression.

## 1.3.3 — 2026-09-03

**Tabs sync.** Two more fixes: one closes a regression from 1.3.1/1.3.2, the
other is unrelated but was found in the same investigation.

- The periodic sync alarm's first fire was never randomized — it always
  landed exactly `autoSyncMinutes` after whichever install/startup/settings
  change (re)created it, then repeated on that same schedule forever. Two
  devices reloaded at the same moment (e.g. both updating to a new version
  together, as happened while testing the 1.3.1/1.3.2 fixes) end up
  **permanently phase-locked**: not an occasional race, but the same
  collision on every single cycle, indefinitely, since a periodic alarm
  never re-randomizes itself. This is worse than the original bug the
  retry work targeted, and the retry work alone can't fix it — retries are
  still timer-driven, so they just repeat the same collision harder. A
  manual "Sync now" click always avoided this by not being tied to any
  timer; the periodic alarm's first fire is now randomized the same way,
  so two devices no longer default to a shared schedule just because they
  happened to (re)start together.
- Fixed a race between overlapping sync attempts (the periodic alarm, a
  background conflict follow-up, and a manual click could all be in flight
  at once) where whichever one's badge/status update landed *last* won,
  regardless of which one was actually current — visible as the toolbar
  icon going green while the popup still showed an error. Overlapping
  calls now share a single in-flight sync instead of each running their
  own and racing to report it.

## 1.3.2 — 2026-09-03

**Tabs sync.** Two more fixes to the conflict-retry work from 1.3.1.

- The popup never picked up a sync that finished after it was opened — it
  fetched status once on open and then sat there, so watching the popup
  through a conflict's background retries (1.3.1) made them invisible: the
  error stayed on screen even once a retry had actually updated the stored
  status. The popup now listens for the same "sync just ran" broadcast the
  tab-list page already did, and refreshes when it arrives.
- The background follow-up retry (1.3.1) waited a fixed 1 minute before
  trying again. If two devices are conflicting because their sync timing
  is aligned, a fixed delay makes the *retries* line up the same way too —
  it's now jittered, same as `doSync`'s own inner retries.

## 1.3.1 — 2026-09-03

**Tabs sync.** Fixed a bug, not a behaviour change — no new data is touched.

- The tabs engine (self-hosted provider only) could get stuck showing
  "Error: conflict" after opening the browser, clearing only once you hit
  "Sync now" yourself. Two devices syncing around the same moment (e.g. both
  starting up together) would race on the very first write; a single retry
  often landed them back in conflict with each other, and that retry's
  failure was what actually reached the badge. `doSync` now allows a few
  more attempts, spaced out with jitter, so devices racing at the same
  instant don't just collide again on the retry.
- If it still can't get a clean write in after those retries, the error
  shown is no longer the bare word "conflict" — it now says what happened
  (another device wrote to the list at the same time), kept to one short
  line since it lands in the popup's narrow, non-truncating error row.
- A conflict that survives all of the above no longer just waits for the
  next scheduled sync (which can be minutes away) — the background worker
  now follows up again a minute later, up to 3 times, before falling back
  to the normal interval. Applies to automatic syncs and to a manual
  "Sync now" that still fails (it follows up in the background too, in
  case you don't retry it yourself).

## 1.3.0 — 2026-09-02

**Licensing.** TabbySync now carries an explicit licence, where before it was
unlicensed (and therefore, by default, all rights reserved with no permission
granted to anyone).

- Added `LICENSE`: source-available and proprietary, **not** open source. Free
  for personal, non-commercial use — install it, run it, self-host the server
  it generates, modify your own copy. No redistribution, no publishing to any
  add-on marketplace, no commercial use, no offering it as a hosted service.
  Reading and auditing the source stays open to anyone, for any purpose.
- Added `CONTRIBUTING.md`: code contributions are not accepted. Bug reports,
  feature suggestions and security reports are welcome.
- Added a warranty disclaimer and liability limit (LICENSE sections 7–8), which
  an unlicensed project has no benefit of at all.
- Added trademark and disclaimer notices to the README, and copyright headers
  to each source file.

**Testing.** No behaviour changed; this is a safety net for what was already
there.

- Added a 93-test suite covering the three-way bookmark merge, the tree model,
  the encryption envelope, bookmark import, and the sync providers. No
  dependencies, no browser: `npm test`.
- The merge tests pin down the properties that guard against data loss — a
  first sync unions rather than deletes, a lost base snapshot degrades to
  duplicates rather than deletion, an edited bookmark survives its folder being
  deleted on another device, move cycles are broken by reattaching.
- The provider tests pin down that a `412` is treated as a **conflict**, so a
  concurrent write from another device is re-merged rather than overwritten.
- The crypto tests check the claim the privacy policy makes: the stored
  envelope leaks none of the plaintext, and tampered ciphertext is rejected
  rather than decrypted.
- Added GitHub Actions CI running the suite, plus a `php -l` check on the
  generated `tabbysync.php`.

**Privacy policy.** Audited against the code, then corrected. Seven gaps were
found; none were false claims, all were omissions or overstatements.

- Documented the **Delete data** feature, which shipped without any mention in
  the policy, including its limits: it does not touch your actual bookmarks or
  tabs, and a provider may keep its own backups after honouring a deletion.
- Stated what encryption does **not** hide: the file name contains your sync
  name in plain text, and the file's size and write times remain visible to
  whoever hosts it.
- Disclosed that merely *opening* the Feedback screen loads the page, so the
  developer's host and Google reCAPTCHA see a request (IP, browser, OS) before
  anything is submitted. Nothing about your bookmarks, tabs or settings is sent.
- Warned that a plain `http://` sync endpoint is accepted but travels the
  network unencrypted.
- Disclosed that an unencrypted local export writes readable JSON to disk.
- Named the responsible individual and added a retention/deletion route for
  feedback messages.
- Corrected the stale "Last updated" date.

Added `test/privacy-policy.test.js`, which checks the policy against the code on
every push: the permission table matches the manifest in both directions, every
requested permission is actually used, no history/webRequest/cookies/scripting
API is touched, nothing listens for tab navigation, host access is requested one
origin at a time and never as a wildcard, no host outside the disclosed set is
reachable, no page loads a remote asset, no analytics primitive exists, storage
is local rather than browser cloud sync, and no secret enters an uploaded
payload.

**Removed the embedded feedback form.** It was the only part of TabbySync that
contacted a server operated by the developer, and the only part whose behaviour
could not be verified from this repository.

- The popup's Feedback screen and its iframe are gone. Feedback now opens your
  own email client with a blank message and a subject naming the version.
  Nothing is prefilled — no bookmarks, tabs, settings, tokens or identifiers.
- TabbySync therefore contacts **no server operated by its developer, ever**:
  not for feedback, updates, licence checks or anything else. The only hosts it
  can reach are your configured sync destination and, if you choose one,
  GitHub or JSONBin.io. This is now enforced by a test.
- Google reCAPTCHA is no longer involved anywhere in the product.
- The contact address is assembled at runtime (`shared/contact.js`) rather than
  written out, so it does not sit in the shipped bundle or the published policy
  as something an address harvester's regex will match. This is friction, not
  protection — anyone reading the source can reconstruct it — so the address
  should be a forwarding alias that can be rotated.

**Marketing site.** Added `website/`, a responsive PHP landing page for
tabbysync.com. Separate deployable, not part of the extension bundle and not
loaded by it -- see website/README.md.

- No third-party requests of any kind: system fonts, hand-drawn inline SVG,
  no analytics, no icon CDN. A "no tracking" extension's own website making
  third-party requests would undercut the claim.
- The contact address is assembled from parts at request time and rendered
  as HTML numeric character references rather than a literal string, so it
  isn't a plain match for a scraper's regex -- friction, not protection, the
  same caveat as the extension's own shared/contact.js.
- Content is visible with JavaScript disabled. The scroll-reveal animation
  only hides an element that JS has confirmed both ran and found off-screen;
  nothing is hidden unconditionally in CSS.
- No Chrome Web Store link yet, because there isn't a listing yet -- the
  primary CTA points at the GitHub source instead of a link to nowhere.
- Links straight to privacy.html on GitHub rather than duplicating the
  policy, so there is exactly one copy for test/privacy-policy.test.js to
  keep honest.
- Verified rendered, not just linted: served with PHP's built-in server and
  exercised with Playwright (real viewport emulation, not raw headless-Chrome
  flags, which turned out to misrepresent mobile layout entirely) across
  desktop, mobile and dark mode, with JavaScript disabled, and under both a
  slow real-scroll simulation and a straight jump to the bottom of the page.
  One genuine bug surfaced this way and was fixed before shipping: content
  below the fold was invisible without JavaScript. A second suspected bug
  (a heading that stayed invisible after simulated scrolling) turned out to
  be a test-harness artifact -- CSS `scroll-behavior: smooth` interrupting a
  synthetic scroll loop, confirmed by forcing an instant jump in the test and
  seeing it disappear; real wheel/trackpad input is unaffected by that CSS
  property.
- `test/privacy-policy.test.js`'s file scan explicitly excludes `website/`,
  which is a separate deployable with a different threat model (external
  links are normal on a marketing page).

**Fixes.**

- `providers.put` and `storage.pushRemote` reported a missing configuration by
  throwing synchronously while every other error in those modules arrived as a
  rejected promise. Both now reject. No current caller was affected — both were
  already inside `try`/`await` or `.then()` — but a caller using `.catch()`
  would have missed the error entirely.
- Added `.gitattributes` so `merge.js`, which uses NUL characters as key
  delimiters, produces readable diffs instead of being detected as binary.
