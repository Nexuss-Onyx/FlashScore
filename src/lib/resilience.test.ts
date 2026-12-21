import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  CircuitBreaker,
  classifyHost,
  computeRetryDelayMs,
  HlsManifestCache,
} from './resilience.ts';
import { DiskSnapshotCache } from './diskCache.ts';

describe('CircuitBreaker', () => {
  it('opens after threshold failures and recovers after cooldown', () => {
    const breaker = new CircuitBreaker({ failureThreshold: 3, cooldownMs: 5_000 });
    const host = 'site.api.espn.com';

    assert.equal(breaker.canRequest(host, 1000), true);
    breaker.recordFailure(host, 'timeout', 1000);
    breaker.recordFailure(host, 'timeout', 1100);
    assert.equal(breaker.getState(host, 1200), 'closed');
    breaker.recordFailure(host, '503', 1200);
    assert.equal(breaker.getState(host, 1300), 'open');
    assert.equal(breaker.canRequest(host, 2000), false);

    // After cooldown transitions to half-open and allows probe
    assert.equal(breaker.getState(host, 6200), 'half-open');
    assert.equal(breaker.canRequest(host, 6200), true);

    // Success closes circuit cleanly
    breaker.recordSuccess(host);
    assert.equal(breaker.getState(host, 6300), 'closed');
    assert.equal(breaker.getSnapshot(6300).length, 0);
  });

  it('re-opens immediately if a half-open probe fails', () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1, cooldownMs: 1_000 });
    breaker.recordFailure('feed.example', 'err', 100);
    assert.equal(breaker.canRequest('feed.example', 1200), true);
    breaker.recordFailure('feed.example', 'still down', 1250);
    assert.equal(breaker.getState('feed.example', 1300), 'open');
    assert.equal(breaker.canRequest('feed.example', 1500), false);
  });
});

describe('resilience helpers', () => {
  it('classifies hosts safely', () => {
    assert.equal(classifyHost('https://Site.API.ESPN.com/foo'), 'site.api.espn.com');
    assert.equal(classifyHost('not-a-url'), 'unknown');
  });

  it('computes capped exponential backoff delays', () => {
    assert.equal(computeRetryDelayMs(0, 250, 5_000), 250);
    assert.equal(computeRetryDelayMs(1, 250, 5_000), 500);
    assert.equal(computeRetryDelayMs(2, 250, 5_000), 1000);
    assert.equal(computeRetryDelayMs(10, 250, 5_000), 5000);
  });

  it('evicts expired and LRU entries from HlsManifestCache', () => {
    const cache = new HlsManifestCache(2, 1000);
    cache.set('a', '#EXTM3U A', 100);
    cache.set('b', '#EXTM3U B', 100);
    assert.equal(cache.get('a', 200), '#EXTM3U A'); // touches 'a', making 'b' oldest
    cache.set('c', '#EXTM3U C', 300);
    assert.equal(cache.get('b', 300), null);
    assert.equal(cache.get('a', 300), '#EXTM3U A');
    assert.equal(cache.get('a', 1200), null);
  });
});

describe('DiskSnapshotCache', () => {
  it('atomically persists and reloads snapshots, ignoring expired/corrupt data', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-disk-cache-'));
    try {
      const c1 = new DiskSnapshotCache({
        dir,
        fileName: 'test.json',
        maxEntries: 2,
        maxAgeMs: 120_000,
        flushDelayMs: 50,
      });
      c1.set('k1', { matches: [1] }, 1000);
      c1.set('k2', { matches: [2] }, 2000);
      c1.set('k3', { matches: [3] }, 3000); // evicts k1
      assert.equal(c1.flushNow(), true);

      const c2 = new DiskSnapshotCache({
        dir,
        fileName: 'test.json',
        maxEntries: 2,
        maxAgeMs: 120_000,
      });
      assert.equal(c2.load(4000), 2);
      assert.equal(c2.get('k1', undefined, 4000), null);
      assert.deepEqual(c2.get<{ matches: number[] }>('k3', undefined, 4000)?.data, { matches: [3] });

      // Corrupt JSON must be ignored gracefully
      fs.writeFileSync(path.join(dir, 'test.json'), '{broken json', 'utf8');
      const c3 = new DiskSnapshotCache({ dir, fileName: 'test.json' });
      assert.equal(c3.load(5000), 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
