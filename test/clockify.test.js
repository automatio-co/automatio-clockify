import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isClockifyApi, readToken, timeEntries } from '../public/js/clockify.js';
import { ADDON_KEY } from '../public/js/config.js';

const NOW = Date.UTC(2026, 11, 31, 12);
const b64 = (data) => Buffer.from(data).toString('base64url');
const pair = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true,
  ['sign', 'verify']
);
const publicKey = Buffer.from(await crypto.subtle.exportKey('spki', pair.publicKey)).toString('base64');
const good = {
  iss: 'clockify', type: 'addon', sub: ADDON_KEY, exp: NOW / 1000 + 1800,
  backendUrl: 'https://api.clockify.me/api', workspaceId: 'w1', user: 'u1', theme: 'DARK',
};
async function sign(claims, head = { alg: 'RS256', typ: 'JWT' }) {
  const body = `${b64(JSON.stringify(head))}.${b64(JSON.stringify(claims))}`;
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(body));
  return `${body}.${b64(signature)}`;
}
const read = (token, options) => readToken(token, { now: NOW, publicKey, ...options });

test('a token Clockify signed is read', async () => {
  assert.equal((await read(await sign(good))).workspaceId, 'w1');
});

test('a token of someone else, of another add-on, or without a signature is refused', async () => {
  await assert.rejects(readToken(await sign(good), { now: NOW }), /did not sign/); // the real key of Clockify
  await assert.rejects(read(await sign({ ...good, sub: 'other-addon' })), /did not sign/);
  await assert.rejects(read(await sign({ ...good, iss: 'someone' })), /did not sign/);
  await assert.rejects(read(await sign({ ...good, type: 'user' })), /did not sign/);
  await assert.rejects(read(await sign(good, { alg: 'none' })), /did not sign/);
  await assert.rejects(read(await sign({ ...good, backendUrl: 'https://clockify.me.example.com/api' })), /did not sign/);
  await assert.rejects(read(''), /Open this page from/);
  await assert.rejects(read('a.b.c'), /cannot be read/);
});

test('an old token asks for a reload', async () => {
  await assert.rejects(read(await sign({ ...good, exp: NOW / 1000 - 1 })), /has ended/);
});

test('the token goes to Clockify only', () => {
  for (const url of ['https://api.clockify.me/api', 'https://euc1.clockify.me/api', 'https://developer.clockify.me/api', 'https://clockify.me']) {
    assert.ok(isClockifyApi(url), url);
  }
  for (const url of ['http://api.clockify.me', 'https://clockify.me.evil.com', 'https://evilclockify.me/api', 'https://evil.com/clockify.me/', undefined]) {
    assert.ok(!isClockifyApi(url), String(url));
  }
});

const entry = (n) => ({ id: String(n), timeInterval: { start: '2026-12-30T08:00:00Z', end: '2026-12-30T09:00:00Z' } });
test('entries come page by page, without the one that still runs', async () => {
  const asked = [];
  const get = async (url, { headers }) => {
    asked.push(new URL(url));
    assert.equal(headers['X-Addon-Token'], 't');
    const page = Number(new URL(url).searchParams.get('page'));
    const found = page === 1 ? Array.from({ length: 200 }, (_, n) => entry(n)) : [entry(200), { timeInterval: { start: 'x', end: null } }];
    return { ok: true, status: 200, json: async () => found };
  };
  const found = await timeEntries({ token: 't', claims: good, from: new Date(NOW - 864e5), to: new Date(NOW), get });
  assert.equal(found.length, 201);
  assert.equal(asked.length, 2);
  assert.equal(asked[0].pathname, '/api/v1/workspaces/w1/user/u1/time-entries');
  assert.equal(asked[0].searchParams.get('start'), '2026-12-30T12:00:00Z');
});

test('a refused token is told apart from a refused request', async () => {
  const answer = (status) => async () => ({ ok: false, status, json: async () => ({}) });
  const ask = (status) => timeEntries({ token: 't', claims: good, from: new Date(), to: new Date(), get: answer(status) });
  assert.equal(await ask(401), null);
  await assert.rejects(ask(403), /status 403/);
  await assert.rejects(ask(429), /too many requests/);
});

test('the manifest and the sign-in page agree with the code', () => {
  const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
  const client = JSON.parse(readFileSync(new URL('../public/client.json', import.meta.url)));
  assert.equal(manifest.key, ADDON_KEY);
  assert.ok(manifest.scopes.every((scope) => scope.endsWith('_READ')));
  assert.equal(client.client_id, `${manifest.baseUrl}/client.json`);
  assert.deepEqual(client.redirect_uris, [`${manifest.baseUrl}/callback.html`]);
});
