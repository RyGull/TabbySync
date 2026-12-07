// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// e2e-options.mjs — the settings page, sectioned, in a real browser.
//
//   node scripts/e2e-options.mjs
//
// Walks guided setup to Finish (one card per step; the "what to sync" step
// borrows the Bookmarks and Tabs switch cards and Finish puts them back),
// then the normal page: the Sync summary and its "Check it works", the
// shared backup password and the "different password for each" switch, the
// Save/Restore pairs (plain without a password, locked with one, restore
// telling the two apart), the section surviving a reload, and the Advanced
// lock. Screenshots go to the system temp folder.

import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Lets context.route() see the service worker's own requests.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'tbs-options-shots-'));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tbs-wiz-'));
const ctx=await chromium.launchPersistentContext(dir,{headless:false,viewport:{width:1100,height:900},args:[`--disable-extensions-except=${ROOT}`,`--load-extension=${ROOT}`,'--no-first-run']});
let [sw]=ctx.serviceWorkers(); if(!sw) sw=await ctx.waitForEvent('serviceworker');
const id=new URL(sw.url()).host;
for (const pg of ctx.pages()) if (pg.url().includes('options.html')) await pg.close();
await ctx.route('https://api.github.com/**', r => r.fulfill({status:200,contentType:'application/json',body:'{"id":"abc","files":{}}'}));
let failed=0; const check=(ok,w)=>{console.log((ok?'ok   ':'FAIL ')+w); if(!ok) failed++;};
const errs=[];
await sw.evaluate(()=>chrome.storage.local.set({'sl.provider':'gist','sl.gist.token':'github_pat_x','sl.gist.syncName':'work','sl.gist.id':'abc'}));
const p=await ctx.newPage(); p.on('pageerror',e=>errs.push(e.message));
p.on('dialog', d=>d.accept());
// The browser's "allow access to api.github.com?" bubble can't be clicked from
// here, so answer it as Allow. The request itself is still made.
await p.addInitScript(()=>{ if (self.chrome && chrome.permissions) chrome.permissions.request = () => Promise.resolve(true); });
await p.goto(`chrome-extension://${id}/options.html?wizard=1`); await p.waitForTimeout(1000);
const visibleCards = () => p.evaluate(()=>[...document.querySelectorAll('main .card')].filter(c=>c.getClientRects().length && !c.closest('#whatSlot')).map(c=>c.id||c.className));
check(!(await p.isVisible('#sideNav')), 'no section list in guided setup');
const seen=[];
for (let i=0;i<6;i++) {
  const v=await visibleCards(); const label=await p.textContent('#wizardStepLabel');
  const v2=v.filter(x=>x!=='changeDest'); seen.push(v2.join('+')); console.log('     ',label,v2.join(', '), (await p.textContent('#srv-status')).trim());
  if (await p.isVisible('#whatCard')) {
    check(await p.evaluate(()=>!!document.querySelector('#whatSlot #bmCard') && !!document.querySelector('#whatSlot #tabCard')), 'what-to-sync step holds both switches');
    check(await p.isVisible('#bm-enable + .track') && await p.isVisible('#tab-enable + .track'), 'and both switches are on screen');
    await p.screenshot({path:`${OUT}/wiz-what.png`});
    const before=await p.isChecked('#tab-enable'); console.log('      tabs on before click:', before); await p.click('#tabCard .sw'); await p.waitForTimeout(300);
    check(await p.isChecked('#tab-enable') !== before, 'the Tabs switch works from the step');
  }
  if (await p.textContent('#wizardNext')==='Finish') { await p.click('#wizardNext'); break; }
  await p.click('#wizardNext'); await p.waitForTimeout(1500);
}
check(seen.every(s=>!s.includes('+')), 'exactly one card per step: '+seen.join(' | '));
check(await p.isVisible('#wizardDoneCard'), 'done card shows');
await p.click('#wizardFinish'); await p.waitForTimeout(800);
check(await p.isVisible('#sideNav') && await p.isVisible('#syncSummary'), 'Finish brings back the sections and the summary');
check(await p.evaluate(()=>document.querySelector('#sec-bookmarks #bmCard') && document.querySelector('#sec-tabs #tabCard')), 'switch cards are back in their own sections');
check(!(await p.isVisible('#whatCard')) && !(await p.isVisible('#selfhostCard')), 'no wizard-only card or self-host card left on the page');
await p.click('#sideNav a[data-sec-link="tabs"]'); await p.waitForTimeout(300);
check(await p.isVisible('#tabCard') && await p.evaluate(async()=>(await self.TabbySyncConfig.getConfig()).tabs.enabled)===await p.isChecked('#tab-enable'), 'Tabs section shows the switch, as saved');
// summary Check it works
await p.click('#sideNav a[data-sec-link="sync"]'); await p.waitForTimeout(300);
check(await p.evaluate(()=>document.getElementById('changeDest').classList.contains('collapsed')), 'where-it-syncs is folded once set up');
await p.click('#sum-test'); await p.waitForTimeout(1500);
const st=(await p.textContent('#sum-status')).trim();
check(/Token works/.test(st) && !/Token works/.test(await p.textContent('#srv-status')), 'Check it works answers on the summary card: '+st);
// backups: shared password
await p.click('#sideNav a[data-sec-link="backups"]'); await p.waitForTimeout(300);
await p.fill('#bk-pass','backup-pass-123'); 
check(await p.evaluate(()=>['bm-backup-pass','tab-backup-pass','set-backup-pass'].every(i=>document.getElementById(i).value==='backup-pass-123')), 'one password fills all three');
let [dl]=await Promise.all([p.waitForEvent('download'), p.click('#bm-save')]);
check(/\.enc\.json$/.test(dl.suggestedFilename()), 'bookmarks backup is locked with a password: '+dl.suggestedFilename());
const lockedPath = path.join(dir,'bm.enc.json'); await dl.saveAs(lockedPath);
await p.fill('#bk-pass',''); 
[dl]=await Promise.all([p.waitForEvent('download'), p.click('#bm-save')]);
check(/\.html$/.test(dl.suggestedFilename()), 'and plain HTML without one: '+dl.suggestedFilename());
// restore locked without password -> clear message
let [fc]=await Promise.all([p.waitForEvent('filechooser'), p.click('#bm-restore')]); await fc.setFiles(lockedPath); await p.waitForTimeout(600);
check(/locked with a password/.test(await p.textContent('#bm-io-status')), 'locked file without a password says so');
await p.fill('#bk-pass','backup-pass-123');
[fc]=await Promise.all([p.waitForEvent('filechooser'), p.click('#bm-restore')]); await fc.setFiles(lockedPath); await p.waitForTimeout(1500);
check(/Restored/.test(await p.textContent('#bm-io-status')), 'locked file restores with it: '+await p.textContent('#bm-io-status'));
await p.click('label.sw:has(#bk-separate)'); await p.waitForTimeout(200);
check(!(await p.isVisible('#bk-pass')) && await p.isVisible('#bm-backup-pass') && await p.isVisible('#set-backup-pass'), 'separate passwords: one box per kind');
await p.screenshot({path:`${OUT}/backups-separate.png`, fullPage:true});
// tabs: save locked, restore
await p.fill('#tab-backup-pass','tabpass');
[dl]=await Promise.all([p.waitForEvent('download'), p.click('#tab-save')]);
check(/\.enc\.json$/.test(dl.suggestedFilename()), 'tab backup locked with its own password');
const tp=path.join(dir,'t.enc.json'); await dl.saveAs(tp);
[fc]=await Promise.all([p.waitForEvent('filechooser'), p.click('#tab-restore')]); await fc.setFiles(tp); await p.waitForTimeout(1000);
check(/Restored/.test(await p.textContent('#tab-io-status')), 'tab restore: '+await p.textContent('#tab-io-status'));
await p.reload(); await p.waitForTimeout(800);
check(await p.isVisible('#sec-backups') && (await p.inputValue('#bk-pass'))==='tabpass', 'reload stays on Backups; the remembered password comes back: '+await p.inputValue('#bk-pass'));
// advanced lock
await p.click('#sideNav a[data-sec-link="advanced"]');
check(await p.isDisabled('#danger-wipe-all'), 'delete buttons start locked');
await p.fill('#danger-unlock','delete'); 
check(!(await p.isDisabled('#danger-gist')), 'typing DELETE unlocks them');
check(errs.length===0, 'no page errors '+errs.join('; '));
await ctx.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(`screenshots: ${OUT}`);
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
