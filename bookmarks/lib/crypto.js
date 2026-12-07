// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// crypto.js — optional end-to-end encryption of the bookmark blob.
// AES-256-GCM with a key derived from the passphrase via PBKDF2-SHA256.
// The stored envelope is self-describing so any device with the passphrase
// can decrypt it. Runs in the service worker (WebCrypto).

// What this version WRITES. Deliberately still 200,000 here while tabs/
// storage.js writes 600,000: every released tabs reader honours the
// envelope's `iter`, but bookmark readers before 1.6.19 (and the Control
// Panel's copy of this file before its next release) ignore it and always
// derive with 200,000 — so a file written at 600,000 would read as "wrong
// passphrase" on any device that hasn't updated yet. This version reads `iter`;
// once it has reached every store and the Control Panel, raise this and start
// writing v:2 envelopes with `iter` in them.
const ITERATIONS = 200000;

// What any reader will accept from an envelope's `iter`. The count comes from
// the file, and the file comes from the sync destination: without a ceiling,
// anyone who can write there can make every device spend minutes deriving a
// key. Nothing TabbySync has ever written is below 200,000.
export const MIN_ITERATIONS = 100000;
export const MAX_ITERATIONS = 2000000;

/** The `iter` an envelope asks for, or a thrown KDF_REFUSED error. */
export function checkedIterations(iter) {
  if (Number.isInteger(iter) && iter >= MIN_ITERATIONS && iter <= MAX_ITERATIONS) return iter;
  const e = new Error(`This encrypted file asks for an unusual key setting (${String(iter).slice(0, 20)} PBKDF2 rounds) ` +
    `and was not opened. TabbySync never writes that, so the file was not made by TabbySync or has been altered.`);
  e.code = 'KDF_REFUSED';
  throw e;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64(bytes) {
  let s = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s);
}
function unb64(str) {
  const s = atob(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function deriveKey(passphrase, salt, iterations = ITERATIONS) {
  const baseKey = await crypto.subtle.importKey(
    'raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

// Returns an object envelope { enc:true, v, salt, iv, ct }.
export async function encryptJSON(obj, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const plaintext = enc.encode(JSON.stringify(obj));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return { enc: true, v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}

export function isEncrypted(payload) {
  return payload && typeof payload === 'object' && payload.enc === true && payload.ct;
}

export async function decryptJSON(envelope, passphrase) {
  // v:1 envelopes carry no `iter` and were always written at 200,000.
  const iterations = envelope.iter === undefined ? ITERATIONS : checkedIterations(envelope.iter);
  const salt = unb64(envelope.salt);
  const iv = unb64(envelope.iv);
  const ct = unb64(envelope.ct);
  const key = await deriveKey(passphrase, salt, iterations);
  let plaintext;
  try {
    plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  } catch (e) {
    throw new Error('Decryption failed — wrong passphrase?');
  }
  return JSON.parse(dec.decode(plaintext));
}
