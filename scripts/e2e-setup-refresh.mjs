// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// e2e-setup-refresh.mjs — refreshing the page during guided setup.
//
//   node scripts/e2e-setup-refresh.mjs
//
// A fresh install opens guided setup; the page then drops ?wizard=1 from the
// address bar. A refresh at any point — on the question, after choosing,
// after the connection is saved, on the end card — must come back to the same
// step (not the plain settings page), the pin tip must last until Done, and
// Finish must end it. Other tabs of the page never open mid-setup.

import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Lets context.route() see the service worker's own requests.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tbs-rf-'));
const ctx=await chromium.launchPersistentContext(dir,{headless:false,viewport:{width:1200,height:900},args:[`--disable-extensions-except=${ROOT}`,`--load-extension=${ROOT}`,'--no-first-run']});
let [sw]=ctx.serviceWorkers(); if(!sw) sw=await ctx.waitForEvent('serviceworker');
const id=new URL(sw.url()).host;
await ctx.route('https://api.github.com/**', r => r.fulfill({status:200,contentType:'application/json',body:'{"id":"abc","files":{}}'}));
let failed=0; const check=(ok,w)=>{console.log((ok?'ok   ':'FAIL ')+w); if(!ok) failed++;};
let p = ctx.pages().find(x=>x.url().includes('options.html')) || await ctx.waitForEvent('page',{predicate:x=>x.url().includes('options.html')});
const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',d=>d.accept());
// The browser's "allow access?" bubble can't be clicked from here; answer Allow.
await p.addInitScript(()=>{ if (self.chrome && chrome.permissions) chrome.permissions.request = () => Promise.resolve(true); });
await p.waitForTimeout(1200);
const state = () => p.evaluate(()=>({ wiz: document.body.classList.contains('wizard-mode'), label: document.getElementById('wizardStepLabel').textContent,
  shown: ['hostQuestionCard','serverCard','serverFieldsCard','encCard','whatCard','wizardDoneCard'].filter(i=>{const e=document.getElementById(i); return !e.hidden && e.getClientRects().length;}),
  pin: !document.getElementById('pinTipCard').hidden, url: location.href.split('/').pop(),
  provider: document.getElementById('sync-provider').value }));
const reload = async () => { await p.reload(); await p.waitForTimeout(1000); return state(); };
let s = await state(); console.log('      fresh install:', JSON.stringify(s));
check(s.wiz && s.shown[0]==='hostQuestionCard' && s.pin && s.url==='options.html', 'install opens guided setup on the question, with the pin tip, plain address');
s = await reload(); check(s.wiz && s.shown[0]==='hostQuestionCard' && s.pin, 'refresh on the question: still guided setup, pin tip still there');
await p.click('#hostNo'); await p.waitForTimeout(400);
s = await reload(); check(s.wiz && s.shown[0]==='serverCard' && s.provider==='gist' && s.label==='Step 2 of 5', `refresh after "No": same step, GitHub still chosen (${s.label}, ${s.provider})`);
await p.click('#wizardNext'); await p.waitForTimeout(400);
await p.fill('#srv-token','github_pat_x'); await p.fill('#srv-name','work');
await p.click('#wizardNext'); await p.waitForTimeout(1800);
s = await state(); check(s.shown[0]==='encCard', 'connection saved, on to the lock: '+s.label);
s = await reload(); check(s.wiz && s.shown[0]==='encCard' && s.label==='Step 4 of 5', `refresh after saving the connection: same step, same count (${s.label})`);
check(await p.isChecked('#enc-switch'), 'the lock switch is still suggested on after a refresh');
await p.click('#pinTipDone'); s = await reload(); check(!s.pin, 'pin tip stays gone after Done');
await p.click('#wizardNext'); await p.waitForTimeout(600);
await p.click('#wizardNext'); await p.waitForTimeout(600);
s = await state(); check(s.shown[0]==='wizardDoneCard', 'reached the end');
s = await reload(); check(s.shown[0]==='wizardDoneCard' && (await p.$$eval('#confettiBurst *', e=>e.length))===0, 'refresh on the end card: still there, no confetti replay');
await p.click('#wizardFinish'); await p.waitForTimeout(400);
s = await reload(); check(!s.wiz && await p.isVisible('#sideNav'), 'after Finish, a refresh is the normal settings page');
const other = await ctx.newPage(); await other.goto(`chrome-extension://${id}/options.html`); await other.waitForTimeout(800);
check(!(await other.evaluate(()=>document.body.classList.contains('wizard-mode'))), 'another tab of the page never opens mid-setup');
check(errs.length===0,'no page errors '+errs.join('; '));
await ctx.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
