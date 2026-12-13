import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIMEFRAME_MS } from '../src/core/types.ts';

test('timeframe lengths are whole minutes', () => {
  for (const ms of Object.values(TIMEFRAME_MS)) assert.equal(ms % 60_000, 0);
});
