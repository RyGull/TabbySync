// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// e2e-first-run.mjs — a fresh install, the way someone non-technical meets it.
//
//   node scripts/e2e-first-run.mjs [screenshot-dir]
//
// Checks: the install opens guided setup with the pin-the-icon tip; guided
// setup asks "do you have your own website?" first and starts on the matching
// destination; the shortcut help reads the real shortcut; one name for the
// profile field; a new password lock is typed twice and can be shown; the tab
// list says "Not syncing yet" until sync is set up. test/first-run.test.js is
// the fast guard that keeps the wiring in place.

import { chromium } from 'playwright';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');
const OUT=process.argv[2]||fs.mkdtempSync(path.join(os.tmpdir(),'tbs-first-run-shots-'));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tbs-ux-'));
const ctx=await chromium.launchPersistentContext(dir,{headless:false,viewport:{width:1100,height:900},args:[`--disable-extensions-except=${ROOT}`,`--load-extension=${ROOT}`,'--no-first-run']});
let [sw]=ctx.serviceWorkers(); if(!sw) sw=await ctx.waitForEvent('serviceworker');
const id=new URL(sw.url()).host;
let failed=0; const check=(ok,w)=>{console.log((ok?'ok   ':'FAIL ')+w); if(!ok) failed++;};
const errs=[];
// 1. first install opens guided setup with the pin tip
let opt = ctx.pages().find(p=>p.url().includes('options.html'));
if(!opt) opt = await ctx.waitForEvent('page',{predicate:p=>p.url().includes('options.html'),timeout:10000}).catch(()=>null);
check(!!opt, 'first install opens the settings page');
opt.on('pageerror',e=>errs.push(e.message));
await opt.waitForLoadState(); await opt.waitForTimeout(1200);
check(await opt.isVisible('#pinTipCard'), 'pin tip is shown');
check(/puzzle-piece \(Extensions\) icon at the top right/.test(await opt.textContent('#pinTipSteps')), 'pin tip has Chrome wording');
check(await opt.evaluate(()=>document.body.classList.contains('wizard-mode')), 'guided setup is on');
// 6B. question first, Next hidden
check(await opt.isVisible('#hostQuestionCard') && !(await opt.isVisible('#serverCard')), 'hosting question is the first step');
check(!(await opt.isVisible('#wizardNext')), 'no Next button on the question');
check(/Step 1 of/.test(await opt.textContent('#wizardStepLabel')), 'step label: '+await opt.textContent('#wizardStepLabel'));
await opt.screenshot({path:`${OUT}/wizard-question.png`});
await opt.click('#hostNo'); await opt.waitForTimeout(400);
check(await opt.isVisible('#serverCard'), '"No" moves on to the destination step');
check(await opt.getAttribute('#providerChoices .choice[data-provider="gist"]','aria-pressed')==='true', '"No" starts on GitHub');
check(await opt.isVisible('#wizardNext') && await opt.isVisible('#wizardBack'), 'Next/Back are back');
await opt.click('#wizardBack'); await opt.waitForTimeout(300);
check(await opt.isVisible('#hostQuestionCard'), 'Back returns to the question');
await opt.click('#hostYes'); await opt.waitForTimeout(400);
check(await opt.getAttribute('#providerChoices .choice[data-provider="custom"]','aria-pressed')==='true', '"Yes" starts on My own website');
// 1b. pin tip dismiss
await opt.click('#pinTipDone'); check(!(await opt.isVisible('#pinTipCard')), 'pin tip can be dismissed');

// normal settings page for 3, 4, 5
const p = await ctx.newPage(); p.on('pageerror',e=>errs.push(e.message));
await p.goto(`chrome-extension://${id}/options.html`); await p.waitForTimeout(1000);
check(!(await p.isVisible('#hostQuestionCard')), 'question never shows outside guided setup');
check(!(await p.isVisible('#pinTipCard')), 'pin tip only on the welcome page');
const sc = (await p.textContent('#shortcut-now')).trim();
check(/^Alt\+Shift\+O saves every tab/.test(sc) && await p.$$eval('#shortcut-now kbd', k=>k.length)===3, 'shortcut read from the browser: '+sc);
check((await p.textContent('#shortcut-place'))==='chrome://extensions/shortcuts', 'Chrome shortcut place');
check(!/group name|sync name|Profile Name/.test(await p.textContent('body')), 'one name for the profile field');
// 5. password
await p.click('#providerChoices .choice[data-provider="gist"]'); await p.waitForTimeout(300);
check(await p.isVisible('#enc-recommend') && /GitHub can read/.test(await p.textContent('#enc-recommend')), 'lock advice for GitHub');
await p.click('#providerChoices .choice[data-provider="custom"]'); await p.waitForTimeout(300);
check(!(await p.isVisible('#enc-recommend')), 'no lock advice for own website');
check(!(await p.isVisible('#enc-pass2')), 'confirm box hidden while nothing is typed');
await p.fill('#enc-pass','correct horse battery staple');
check(await p.isVisible('#enc-pass2'), 'confirm box appears for a new password');
await p.click('#enc-save'); await p.waitForTimeout(300);
check(/Type the password a second time/.test(await p.textContent('#enc-status')), 'save without confirming is refused');
await p.fill('#enc-pass2','correct horse battery stapel');
await p.click('#enc-save'); await p.waitForTimeout(300);
check(/don't match/.test(await p.textContent('#enc-status')), 'mismatch is refused');
await p.click('#enc-show');
check(await p.getAttribute('#enc-pass','type')==='text' && await p.getAttribute('#enc-pass2','type')==='text', 'Show reveals both boxes');
await p.screenshot({path:`${OUT}/password.png`, clip: await (await p.$('#encCard')).boundingBox()});
await p.click('#enc-show');
check(await p.getAttribute('#enc-pass','type')==='password', 'Hide hides them again');
await p.fill('#enc-pass2','correct horse battery staple');
await p.click('#enc-save'); await p.waitForTimeout(1500);
const st = await p.textContent('#enc-status');
check(!/match|second time/.test(st), 'matching passwords go through: '+st.trim());
const stored = await p.evaluate(async()=> (await chrome.storage.local.get('sl.passphrase'))['sl.passphrase']);
check(stored==='correct horse battery staple', 'password saved');
check(!(await p.isVisible('#enc-pass2')), 'confirm box hides once saved');

// 2. tab list says not syncing, links to setup
const t = await ctx.newPage(); t.on('pageerror',e=>errs.push(e.message));
await t.goto(`chrome-extension://${id}/tabs/tablist.html`); await t.waitForTimeout(1000);
check((await t.textContent('.band-line1'))==='Not syncing yet.', 'tab list: "Not syncing yet."');
check(/only on this computer/.test(await t.textContent('.band-line2')) && /options\.html\?wizard=1/.test(await t.getAttribute('.band-link','href')), 'tab list links to setup');
check(/or press Alt\+Shift\+O\./.test(await t.textContent('.empty p')), 'empty state shows the real shortcut');
await t.screenshot({path:`${OUT}/tablist.png`, clip:{x:0,y:0,width:1100,height:420}});
// configured -> normal wording
await t.evaluate(async()=>{ await chrome.storage.local.set({'sl.provider':'custom','sl.serverUrl':'https://example.invalid/tabbysync.php','sl.token':'x'.repeat(48),'sl.syncName':'work'}); });
await t.reload(); await t.waitForTimeout(1000);
check((await t.textContent('.band-line1'))!=='Not syncing yet.', 'once set up, the band reads normally: '+await t.textContent('.band-line1'));
check(errs.length===0,'no page errors '+errs.join(' | '));
await ctx.close();
fs.rmSync(dir,{recursive:true,force:true});
console.log(failed?`\n${failed} check(s) failed`:'\nall checks passed');
process.exit(failed?1:0);
