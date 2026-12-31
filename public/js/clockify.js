/**
 * Clockify's side: who is looking at the panel, and their own time entries.
 *
 * Clockify opens the panel with a token it signed for this one person. It lasts
 * 30 minutes and can only read what manifest.json asks for. It goes to
 * Clockify's own API and nowhere else.
 */
import { ADDON_KEY } from './config.js';

/** Clockify's public key, from their documentation ("Verify signature"). */
const PUBLIC_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAubktufFNO/op+E5WBWL6/Y9QRZGSGGCsV00FmPRl5A0mSfQu3yq2Yaq47IlN0zgFy9IUG8/JJfwiehsmbrKa49t/xSkpG1u9w1GUyY0g4eKDUwofHKAt3IPw0St4qsWLK9mO+koUo56CGQOEpTui5bMfmefVBBfShXTaZOtXPB349FdzSuYlU/5o3L12zVWMutNhiJCKyGfsuu2uXa9+6uQnZBw1wO3/QEci7i4TbC+ZXqW1rCcbogSMORqHAP6qSAcTFRmrjFAEsOWiUUhZrLDg2QJ8VTDghFnUhYklNTJlGgfo80qEWe1NLIwvZj0h3bWRfrqZHsD/Yjh0duk6yQIDAQAB';

const PAGE_SIZE = 200;
export const MAX_ENTRIES = 2000;

export class ClockifyProblem extends Error {
  constructor(message) {
    super(message);
    this.name = 'ClockifyProblem';
  }
}

const bytes = (base64) => Uint8Array.from(atob(base64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const json = (part) => JSON.parse(new TextDecoder().decode(bytes(part)));

/** Only Clockify's own servers get the person's token, whatever the token says. */
export const isClockifyApi = (url) => /^https:\/\/(?:[a-z0-9-]+\.)*clockify\.me(?:\/|$)/i.test(url);

/** The words of a token Clockify signed for this add-on, or an error. */
export async function readToken(token, { now = Date.now(), publicKey = PUBLIC_KEY } = {}) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new ClockifyProblem('Open this page from the Automatio item in Clockify.');
  let head;
  let claims;
  try {
    head = json(parts[0]);
    claims = json(parts[1]);
  } catch {
    throw new ClockifyProblem('Clockify sent a sign-in that cannot be read.');
  }
  const key = await crypto.subtle.importKey(
    'spki',
    bytes(publicKey),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const good =
    head.alg === 'RS256' &&
    (await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytes(parts[2]), signed)) &&
    claims.iss === 'clockify' &&
    claims.type === 'addon' &&
    claims.sub === ADDON_KEY &&
    isClockifyApi(claims.backendUrl);
  if (!good) throw new ClockifyProblem('Clockify did not sign this page for Automatio.');
  if (!(claims.exp * 1000 > now)) throw new ClockifyProblem('Your Clockify sign-in for this page has ended. Reload the page.');
  return claims;
}

/** Asks Clockify for a new token: the first one ends after 30 minutes. */
export function askForToken(page = window) {
  return new Promise((resolve, reject) => {
    const stop = setTimeout(() => {
      page.removeEventListener('message', hear);
      reject(new ClockifyProblem('Your Clockify sign-in for this page has ended. Reload the page.'));
    }, 8000);
    function hear(event) {
      if (!isClockifyApi(event.origin)) return;
      let data = event.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (data?.title !== 'refreshAddonToken' || typeof data.body !== 'string') return;
      clearTimeout(stop);
      page.removeEventListener('message', hear);
      resolve(data.body);
    }
    page.addEventListener('message', hear);
    page.top.postMessage(JSON.stringify({ action: 'refreshAddonToken' }), '*');
  });
}

/** The person's own finished entries between two moments, oldest first. */
export async function timeEntries({ token, claims, from, to, get = fetch }) {
  const all = [];
  const base = `${claims.backendUrl.replace(/\/$/, '')}/v1/workspaces/${encodeURIComponent(claims.workspaceId)}/user/${encodeURIComponent(claims.user)}/time-entries`;
  for (let page = 1; ; page++) {
    const query = new URLSearchParams({
      start: from.toISOString().replace(/\.\d+Z$/, 'Z'),
      end: to.toISOString().replace(/\.\d+Z$/, 'Z'),
      hydrated: 'true',
      'page-size': PAGE_SIZE,
      page,
    });
    let response;
    try {
      response = await get(`${base}?${query}`, { headers: { 'X-Addon-Token': token } });
    } catch {
      throw new ClockifyProblem('Clockify did not answer. Try again.');
    }
    if (response.status === 401) return null;
    if (!response.ok) {
      throw new ClockifyProblem(
        response.status === 429
          ? 'Clockify is getting too many requests at the moment. Try again in a minute.'
          : `Clockify refused to give the time entries (status ${response.status}).`
      );
    }
    const found = await response.json();
    all.push(...found);
    if (found.length < PAGE_SIZE) break;
    if (all.length >= MAX_ENTRIES) {
      throw new ClockifyProblem(`There are more than ${MAX_ENTRIES} entries in this period. Choose a shorter one.`);
    }
  }
  return all.filter((entry) => entry.timeInterval?.end).reverse();
}
