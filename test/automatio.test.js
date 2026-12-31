import assert from 'node:assert/strict';
import test from 'node:test';
import { ConnectionLost, Refused, checkKey, readTask, startTask } from '../public/js/automatio.js';

const KEY = 'aut_madeUp';
const answer = (status, body) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body });

test('a lost answer is asked for again with the same id', async () => {
  const sent = [];
  const get = async (url, { body, headers }) => {
    sent.push(JSON.parse(body));
    assert.equal(url, 'https://automatio.ai/api/v1/agent');
    assert.equal(headers.Authorization, `Bearer ${KEY}`);
    if (sent.length === 1) throw new TypeError('network');
    return answer(202, { jobId: 'j1' });
  };
  assert.equal(await startTask(KEY, 'do it', 'id-1', { get, pause: 1 }), 'j1');
  assert.deepEqual(sent, [{ goal: 'do it', idempotencyKey: 'id-1' }, { goal: 'do it', idempotencyKey: 'id-1' }]);
});

test('a refusal is not repeated and keeps the words of Automatio', async () => {
  let asked = 0;
  const get = async () => {
    asked++;
    return answer(402, { error: 'Not enough credits.', remedy: { action: 'Add credits.' } });
  };
  await assert.rejects(startTask(KEY, 'x', 'id', { get, pause: 1 }), (error) => error instanceof Refused && error.message === 'Not enough credits. Add credits.');
  assert.equal(asked, 1);
});

test('a wrong key says so, a broken server is a lost connection', async () => {
  await assert.rejects(readTask(KEY, 'j', async () => answer(401, {})), (error) => error.status === 401);
  await assert.rejects(readTask(KEY, 'j', async () => answer(502, null)), ConnectionLost);
});

test('a key is checked before it is kept', async () => {
  await assert.rejects(checkKey('my key'), /starts with aut_/);
  await assert.rejects(checkKey(KEY, async () => answer(200, { capabilities: { agent: { granted: false } } })), /Agent runs/);
  await checkKey(KEY, async () => answer(200, { capabilities: { agent: { granted: true } } }));
});
