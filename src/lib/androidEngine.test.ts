import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeBase64ToBytes,
  ensureAndroidEngineReady,
  installAndroidApiBridge,
  matchRouteParams,
  qualifyMatchVideosForAndroid,
  resetAndroidBridgeForTests,
  shouldInterceptApiPath,
} from './androidEngine.ts';
import { qualifyMediaUrl } from './desktop.ts';

test('shouldInterceptApiPath routes data & health APIs in-app and leaves HLS/SSE to Rust', () => {
  assert.equal(shouldInterceptApiPath('/api/health'), true);
  assert.equal(shouldInterceptApiPath('/api/scores'), true);
  assert.equal(shouldInterceptApiPath('/api/match/eng.1/701234'), true);
  assert.equal(shouldInterceptApiPath('/api/match/eng.1/701234/videos'), true);
  assert.equal(shouldInterceptApiPath('/api/cricify/channels'), true);
  assert.equal(shouldInterceptApiPath('/api/cricify/resolve'), true);
  assert.equal(shouldInterceptApiPath('/api/admin/cache/clear'), true);

  // Must pass straight through to the native Rust axum server / direct SSE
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

test('decodeBase64ToBytes decodes empty, ASCII, and UTF-8 payloads reliably', () => {
  assert.deepEqual(Array.from(decodeBase64ToBytes('')), []);
  const sample = '{"ok":true,"club":"Atlético"}';
  const encoded = Buffer.from(sample, 'utf8').toString('base64');
  const decoded = Buffer.from(decodeBase64ToBytes(encoded)).toString('utf8');
  assert.equal(decoded, sample);
});

test('qualifyMediaUrl and qualifyMatchVideosForAndroid qualify relative /api/ media URLs', () => {
  const base = 'http://127.0.0.1:41234/';
  assert.equal(
    qualifyMediaUrl('/api/hls?url=https%3A%2F%2Fcdn.example%2Fa.m3u8', base),
    'http://127.0.0.1:41234/api/hls?url=https%3A%2F%2Fcdn.example%2Fa.m3u8'
  );
  assert.equal(qualifyMediaUrl('https://cdn.example/video.mp4', base), 'https://cdn.example/video.mp4');

  const qualified = qualifyMatchVideosForAndroid(
    [
      {
        id: 'v1',
        headline: 'Goal',
        description: 'Goal highlight',
        duration: 30,
        category: 'goal',
        source: 'espn',
        hlsUrl: '/api/hls?url=https%3A%2F%2Fcdn.example%2F1.m3u8',
        mp4Url: '/api/hls?url=https%3A%2F%2Fcdn.example%2F1.mp4',
      },
    ],
    'http://127.0.0.1:41234'
  );
  assert.equal(qualified[0].hlsUrl, 'http://127.0.0.1:41234/api/hls?url=https%3A%2F%2Fcdn.example%2F1.m3u8');
  assert.equal(qualified[0].mp4Url, 'http://127.0.0.1:41234/api/hls?url=https%3A%2F%2Fcdn.example%2F1.mp4');
});

test('installAndroidApiBridge polls IPC readiness and routes /api/health and /api/streams/live on tauri.localhost', async () => {
  resetAndroidBridgeForTests();
  const prevWindow = (globalThis as { window?: unknown }).window;
  let statusCalls = 0;
  let nativeCalls = 0;

  const mockWindow: Record<string, unknown> = {
    location: { origin: 'https://tauri.localhost' },
    fetch: async () => new Response('unexpected', { status: 500 }),
    setTimeout,
    clearTimeout,
  };
  (globalThis as { window?: unknown }).window = mockWindow;

  try {
    const didInstall = installAndroidApiBridge({
      force: true,
      tauriInvoke: async <T>(cmd: string, _args?: Record<string, unknown>): Promise<T> => {
        if (cmd === 'get_android_engine_status') {
          statusCalls += 1;
          if (statusCalls === 1) {
            return { ready: false, url: '', port: 0, bridgeToken: '', lastError: null } as T;
          }
          return {
            ready: true,
            url: 'http://127.0.0.1:45555',
            port: 45555,
            bridgeToken: 'tok-abc',
            lastError: null,
          } as T;
        }
        if (cmd === 'native_http_fetch') {
          nativeCalls += 1;
          return {
            status: 200,
            contentType: 'application/json',
            bodyBase64: Buffer.from(JSON.stringify({ events: [] })).toString('base64'),
          } as T;
        }
        if (cmd === 'clear_android_cache') {
          return undefined as T;
        }
        throw new Error(`Unexpected cmd ${cmd}`);
      },
    });

    assert.equal(didInstall, true);
    const cfg = await ensureAndroidEngineReady(3_000);
    assert.equal(cfg.base, 'http://127.0.0.1:45555');
    assert.equal(cfg.token, 'tok-abc');
    assert.ok(statusCalls >= 2);

    const fetchFn = mockWindow.fetch as typeof fetch;
    const healthRes = await fetchFn('/api/health');
    assert.equal(healthRes.status, 200);
    const healthBody = (await healthRes.json()) as { ok: boolean; mediaBase: string };
    assert.equal(healthBody.ok, true);
    assert.equal(healthBody.mediaBase, 'http://127.0.0.1:45555');

    const streamsRes = await fetchFn('/api/streams/live');
    assert.equal(streamsRes.status, 200);
    const streamsBody = (await streamsRes.json()) as { channels: Array<{ streamUrl: string }> };
    assert.ok(streamsBody.channels.length > 0);
    assert.ok(streamsBody.channels[0].streamUrl.startsWith('http://127.0.0.1:45555/api/hls?url='));

    const scoresRes = await fetchFn('/api/scores?league=eng.1&date=20261221');
    assert.equal(scoresRes.status, 200);
    assert.equal(nativeCalls, 1);
  } finally {
    resetAndroidBridgeForTests();
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});
