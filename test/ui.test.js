import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cells } from '../public/js/ui.js';

test('a table row is cut at its bars, not at a bar inside a cell', () => {
  assert.deepEqual(cells('| Topic | Hours |'), ['Topic', 'Hours']);
  assert.deepEqual(cells('|a \\| b||3|'), ['a | b', '', '3']);
});
