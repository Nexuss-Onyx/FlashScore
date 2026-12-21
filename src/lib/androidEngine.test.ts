import assert from 'node:assert/strict';
import test from 'node:test';
import { matchRouteParams, shouldInterceptApiPath } from './androidEngine.ts';

test('shouldInterceptApiPath routes data APIs in-app and leaves HLS/health/SSE to Rust', () => {
  assert.equal(shouldInterceptApiPath('/api/scores'), true);
  assert.equal(shouldInterceptApiPath('/api/match/eng.1/701234'), true);
  assert.equal(shouldInterceptApiPath('/api/match/eng.1/701234/videos'), true);
  assert.equal(shouldInterceptApiPath('/api/cricify/channels'), true);
  assert.equal(shouldInterceptApiPath('/api/cricify/resolve'), true);
  assert.equal(shouldInterceptApiPath('/api/admin/cache/clear'), true);

  // Must pass straight through to the native Rust axum server
  assert.equal(shouldInterceptApiPath('/api/health'), false);
  assert.equal(shouldInterceptApiPath('/api/hls'), false);
  assert.equal(shouldInterceptApiPath('/api/cricify/hls'), false);
  assert.equal(shouldInterceptApiPath('/api/stream/match/eng.1/701234'), false);
  assert.equal(shouldInterceptApiPath('/assets/index.js'), false);
});

test('matchRouteParams extracts and decodes dynamic route segments strictly', () => {
  assert.deepEqual(matchRouteParams('/api/match/:league/:eventId', '/api/match/eng.1/401234'), {
    league: 'eng.1',
    eventId: '401234',
  });
  assert.deepEqual(matchRouteParams('/api/cricify/channel/:slug', '/api/cricify/channel/sky-sports%20hd'), {
    slug: 'sky-sports hd',
  });
  assert.equal(matchRouteParams('/api/match/:league/:eventId', '/api/match/eng.1/401234/videos'), null);
  assert.equal(matchRouteParams('/api/standings/:league', '/api/scores/eng.1'), null);
});
