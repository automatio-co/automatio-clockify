import assert from 'node:assert/strict';
import test from 'node:test';
import { makeStore } from '../public/js/store.js';

const memory = () => {
  const map = new Map();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k), size: () => map.size };
};

test('the form outlives a page load and is gone once cleared', () => {
  const storage = memory();
  const who = { workspaceId: 'w', user: 'u' };
  const form = { asked: 'Sum up', withTime: true, from: '2026-12-01', to: '2026-12-31', project: 'Site' };
  makeStore(who, storage).setForm(form);
  assert.deepEqual(makeStore(who, storage).form(), form);
  assert.equal(makeStore({ workspaceId: 'w', user: 'other' }, storage).form(), null);
  makeStore(who, storage).setForm(null);
  assert.equal(storage.size(), 0);
});
