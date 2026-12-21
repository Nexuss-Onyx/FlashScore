import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {
  assertSafeExternalUrl,
  bakerMerge,
  buildRapidStreamzTokenBody,
  configureDefaultCricifyClient,
  CricifyClient,
  CricifyConfigManager,
  decodeHeaderBlob,
  decryptLegacyPlaylistBlob,
  detectMediaKind,
  encodeHeaderBlob,
  evaluateRemoteConfigParam,
  extractEdgePlayer,
  extractHtmlStreamCandidates,
  extractNestedIframes,
  extractYouTubeHlsManifest,
  formatClearKeyJwk,
  getDefaultCricifyClient,
  isPrivateOrReservedIp,
  isValidCricifySlug,
  isValidMpegTsAt,
  matchCricifyChannels,
  matchCricifyEvents,
  matchCricifyPlaylistVideos,
  normalizeOutgoingUserAgent,
  parsePlaylist,
  parseStreamPipeHeaders,
  playlistCipherOpen,
  playlistCipherSeal,
  PlaylistTokenManager,
  resolveAndAssertSafeUrl,
  resolveCricifyStream,
  resolveDrmConfig,
  rewriteCricifyDashManifest,
  rewriteCricifyHlsManifest,
  safeFetch,
  selectCricifyVodCategories,
  slugifyCategoryTitle,
  SsrfBlockedError,
  stripDecoyMediaHeader,
  unwrapDrakeResponse,
  utcAccessToken,
} from './index.ts';

function encryptBakerAttempt1(plaintext: string): string {
  const iv1 = crypto.randomBytes(16);
  const derived = crypto.createHash('sha256').update(iv1).digest();
  const cipher = crypto.createCipheriv(
    'aes-128-cbc',
    derived.subarray(0, 16),
    derived.subarray(16, 32)
  );
  const ct = Buffer.concat([
    cipher.update(Buffer.from(plaintext, 'utf8')),
    cipher.final(),
  ]);
  const xored = Buffer.from(ct);
  let counter = 0;
  for (let pos = 0; pos < xored.length; pos += 32) {
    const ctr = Buffer.allocUnsafe(4);
    ctr.writeUInt32BE(counter++, 0);
    const pad = crypto.createHash('sha256').update(iv1).update(ctr).digest();
    const end = Math.min(pos + 32, xored.length);
    for (let i = pos; i < end; i++) {
      xored[i] ^= pad[i - pos];
    }
  }
  return Buffer.concat([iv1, xored]).toString('base64');
}

function encryptBakerAttempt2(
  plaintext: string,
  pairIdx: 0 | 1 = 0
): string {
  const pairs = [
    ['3hHzxYAgSGI8/ham', 'UqCvkvjecEIz842V'],
    ['MqeYGCT4AYKoHKrT', 'oHKrTQuPx8zl8oJ+'],
  ] as const;
  const [key, iv] = pairs[pairIdx];
  const cipher = crypto.createCipheriv(
    'aes-128-cbc',
    Buffer.from(key, 'utf8'),
    Buffer.from(iv, 'utf8')
  );
  return Buffer.concat([
    cipher.update(Buffer.from(plaintext, 'utf8')),
    cipher.final(),
  ]).toString('base64');
}

function makeFakeTsPacketBuffer(packets = 3): Buffer {
  const buf = Buffer.alloc(packets * 188, 0xaa);
  for (let i = 0; i < packets; i++) {
    buf[i * 188] = 0x47;
    buf[i * 188 + 1] = i;
  }
  return buf;
}

function buildMinimalPng(
  width: number,
  height: number,
  rgbRows: Buffer,
  filterType = 0
): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const scanlines = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const outRow = y * (1 + width * 3);
    scanlines[outRow] = filterType;
    rgbRows.copy(
      scanlines,
      outRow + 1,
      y * width * 3,
      (y + 1) * width * 3
    );
  }
  const idat = zlib.deflateSync(scanlines);

  const mkChunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(0, 8 + data.length); // CRC ignored by parser
    return out;
  };

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    mkChunk('IHDR', ihdr),
    mkChunk('IDAT', idat),
    mkChunk('IEND', Buffer.alloc(0)),
  ]);
}

test('PlaylistCipher seal, open, and utcAccessToken round-trip faithfully', () => {
  const sample = '2026-12-20T21:00:00.123Z';
  const sealed = playlistCipherSeal(sample);
  assert.ok(sealed.startsWith('CFP1.'));
  assert.equal(playlistCipherOpen(sealed), sample);

  const utcTok = utcAccessToken(new Date('2026-12-20T21:05:00.000Z'));
  assert.equal(playlistCipherOpen(utcTok), '2026-12-20T21:05:00.000Z');

  assert.throws(() => playlistCipherOpen('INVALID.abc'));
});

test('bakerMerge handles Attempt 1, both Attempt 2 pairs, plaintext JSON, and fail-open', () => {
  const payload = JSON.stringify({ version: 54, channels: [{ id: 1 }] });

  const enc1 = encryptBakerAttempt1(payload);
  assert.equal(bakerMerge(enc1), payload);

  const enc2a = encryptBakerAttempt2(payload, 0);
  assert.equal(bakerMerge(enc2a), payload);

  const enc2b = encryptBakerAttempt2(payload, 1);
  assert.equal(bakerMerge(enc2b), payload);

  assert.equal(bakerMerge(payload), payload);
  assert.equal(bakerMerge('not-encrypted-string'), 'not-encrypted-string');
});

test('unwrapDrakeResponse checks code envelope and decrypts encrypted bodies', () => {
  const inner = { ok: true, items: [1, 2] };
  assert.deepEqual(
    unwrapDrakeResponse(encryptBakerAttempt1(JSON.stringify(inner))),
    inner
  );

  assert.throws(
    () =>
      unwrapDrakeResponse(
        JSON.stringify({ code: 403, msg: 'Access denied' })
      ),
    /Access denied/
  );
});

test('parsePlaylist decodes CFP1, JSON array, JSON channels, legacy AES-256-CBC, and rich M3U', () => {
  const jsonItems = [
    { name: 'Sky Sports', link: 'https://cdn.example.com/sky.m3u8', groupTitle: 'UK' },
    { name: 'BT Sport', link: 'https://cdn.example.com/bt.m3u8', groupTitle: 'Sports' },
  ];

  // 1. JSON array
  const rArr = parsePlaylist(JSON.stringify(jsonItems));
  assert.equal(rArr.format, 'json_array');
  assert.equal(rArr.items.length, 2);
  assert.deepEqual(rArr.groups, ['All', 'UK', 'Sports']);

  // 2. JSON { channels }
  const rObj = parsePlaylist(JSON.stringify({ channels: jsonItems }));
  assert.equal(rObj.format, 'json_object');
  assert.equal(rObj.items.length, 2);

  // 3. CFP1 sealed playlist
  const sealed = playlistCipherSeal(JSON.stringify(jsonItems));
  const rCfp = parsePlaylist(sealed);
  assert.equal(rCfp.format, 'cfp1');
  assert.equal(rCfp.items[0].name, 'Sky Sports');

  // 4. Legacy AES-256-CBC offset-spliced blob
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  const ctB64 = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(jsonItems), 'utf8')),
    cipher.final(),
  ]).toString('base64');
  const blob =
    ctB64.slice(0, 10) +
    iv.toString('base64') +
    ctB64.slice(10, ctB64.length - 10) +
    key.toString('base64') +
    ctB64.slice(ctB64.length - 10);
  assert.equal(decryptLegacyPlaylistBlob(blob), JSON.stringify(jsonItems));
  const rLegacy = parsePlaylist(blob);
  assert.equal(rLegacy.format, 'legacy_aes');
  assert.equal(rLegacy.items.length, 2);

  // 5. Full #EXTM3U with EXTVLCOPT, EXTHTTP, and KODIPROP
  const m3u = [
    '#EXTM3U',
    '#KODIPROP:inputstream.adaptive.license_type=clearkey',
    '#KODIPROP:inputstream.adaptive.license_key=00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100',
    '#EXTVLCOPT:http-user-agent=TestPlayer/1.0',
    '#EXTVLCOPT:http-referrer=https://ref.example.com/',
    '#EXTVLCOPT:http-origin=https://ref.example.com',
    '#EXTHTTP:{"cookie":"session=xyz"}',
    '#EXTINF:-1 tvg-id="ch1" tvg-logo="https://img.example.com/1.png" group-title="Cricket",Star Sports 1',
    'https://stream.example.com/star/index.m3u8',
  ].join('\n');
  const rM3u = parsePlaylist(m3u);
  assert.equal(rM3u.format, 'm3u');
  assert.equal(rM3u.items.length, 1);
  assert.equal(rM3u.items[0].name, 'Star Sports 1');
  assert.equal(rM3u.items[0].groupTitle, 'Cricket');
  assert.equal(rM3u.items[0].cookie, 'session=xyz');
  assert.equal(rM3u.items[0].drmScheme, 'clearkey');
  assert.equal(rM3u.items[0].referrer, 'https://ref.example.com/');
});

test('parseStreamPipeHeaders applies pscp.tv, hotstar, vkvsd, and precedence rules', () => {
  const p1 = parseStreamPipeHeaders(
    'https://edge.pscp.tv/live/stream.m3u8|User-Agent=Custom%20UA&X-Custom=1'
  );
  assert.equal(p1.url, 'https://edge.pscp.tv/live/stream.m3u8');
  assert.equal(p1.headers.Referer, 'https://pscp.tv');
  assert.equal(p1.headers['User-Agent'], 'Custom UA');

  const p2 = parseStreamPipeHeaders(
    'https://live1.cdn.hotstar.com/hls/live.m3u8',
    { Referer: 'https://override.example.com/' }
  );
  assert.equal(p2.headers.Referer, 'https://override.example.com/');
  assert.equal(p2.headers['User-Agent'], 'Mozilla/5.0 (Web0S; Linux/SmartTV)');

  const p3 = parseStreamPipeHeaders(
    'https://cdn.example.com//vkvsd/stream.m3u8',
    {},
    'ConfiguredRC/2.0'
  );
  assert.equal(p3.headers['User-Agent'], 'ConfiguredRC/2.0');
  assert.ok(p3.headers.Accept.includes('text/html'));
});

test('formatClearKeyJwk and resolveDrmConfig build ExoPlayer/Shaka-compatible ClearKey JWK & schemes', () => {
  const jwk = formatClearKeyJwk(
    '00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100'
  );
  assert.ok(jwk);
  assert.equal(jwk.keys.length, 1);
  assert.equal(jwk.keys[0].kidHex, '00112233445566778899aabbccddeeff');
  assert.equal(jwk.keys[0].kHex, 'ffeeddccbbaa99887766554433221100');
  assert.ok(jwk.licenseDataUri.startsWith('data:application/json;base64,'));
  const parsed = JSON.parse(jwk.jwkJson);
  assert.equal(parsed.type, 'temporary');
  assert.equal(parsed.keys[0].kty, 'oct');

  const drm7 = resolveDrmConfig({
    link: 'https://cdn.example.com/live.mpd',
    type: '7',
    api: '00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100',
  });
  assert.equal(drm7.drm?.scheme, 'clearkey');
  assert.ok(drm7.drm?.licenseDataUri);

  const drmStar = resolveDrmConfig({
    link: 'https://cdn.example.com/live.mpd',
    type: 7,
    api: 'widevine*https://lic.example.com/wv',
  });
  assert.equal(drmStar.drm?.scheme, 'widevine');
  assert.equal(drmStar.drm?.license, 'https://lic.example.com/wv');

  const drmPipe = resolveDrmConfig({
    link: 'https://cdn.example.com/live.mpd|drmScheme=playready&drmLicense=https://lic.example.com/pr',
  });
  assert.equal(drmPipe.cleanLink, 'https://cdn.example.com/live.mpd');
  assert.equal(drmPipe.drm?.scheme, 'playready');
});

test('stripDecoyMediaHeader unpacks TS passthrough, TIKTIKTSGZ, TIKTIK gzip, WEBP EXIF, and PNG TIKTIKRAW', () => {
  const ts = makeFakeTsPacketBuffer(3);
  assert.equal(isValidMpegTsAt(ts, 0), true);
  assert.equal(stripDecoyMediaHeader(ts), ts);

  // TIKTIKTSGZ
  const tsgz = Buffer.concat([Buffer.from('PNGFAKEHDRTIKTIKTSGZ'), ts]);
  assert.deepEqual(stripDecoyMediaHeader(tsgz), ts);

  // TIKTIK + gzipped TS
  const gz = zlib.gzipSync(ts);
  const tikGz = Buffer.concat([Buffer.from('DECOYTIKTIK'), gz]);
  assert.deepEqual(stripDecoyMediaHeader(tikGz), ts);

  // WEBP EXIF chunk
  const exifLen = Buffer.alloc(4);
  exifLen.writeUInt32LE(ts.length, 0);
  const webp = Buffer.concat([
    Buffer.from('RIFF\x00\x00\x00\x00WEBP'),
    Buffer.from('EXIF'),
    exifLen,
    ts,
  ]);
  assert.deepEqual(stripDecoyMediaHeader(webp), ts);

  // PNG with TIKTIKRAW + uint32BE length inside RGB pixels
  const rawTagLen = Buffer.alloc(13);
  Buffer.from('TIKTIKRAW').copy(rawTagLen, 0);
  rawTagLen.writeUInt32BE(ts.length, 9);
  const payload = Buffer.concat([rawTagLen, ts]);
  const pixelsNeeded = Math.ceil(payload.length / 3);
  const paddedRgb = Buffer.alloc(pixelsNeeded * 3);
  payload.copy(paddedRgb, 0);
  const png = buildMinimalPng(pixelsNeeded, 1, paddedRgb);
  assert.deepEqual(stripDecoyMediaHeader(png), ts);
});

test('embed extractors, YouTube extractor, HLS manifest rewriter, and RapidStreamz helper work accurately', () => {
  const edgeHtml = `
    <script>
      const EDGE = "https://edge1.example.com/";
      var CHANNEL = "sky-cricket";
      let SRC = "backup";
    </script>
  `;
  const edge = extractEdgePlayer(edgeHtml, 'https://embed.example.com/watch.html');
  assert.ok(edge);
  assert.equal(edge.manifestUrl, 'https://edge1.example.com/sky-cricket/index.m3u8');
  assert.equal(
    edge.tokenApi,
    'https://edge1.example.com/api/playlist-token?slug=sky-cricket'
  );
  assert.equal(edge.origin, 'https://embed.example.com');

  const iframeHtml = `
    <iframe src="https://doubleclick.net/ad.html"></iframe>
    <iframe src="/player/frame.php?id=5"></iframe>
    <iframe src="https://popads.net/pop"></iframe>
    <iframe src="https://player2.example.com/live"></iframe>
  `;
  const iframes = extractNestedIframes(iframeHtml, 'https://host.example.com/main');
  assert.deepEqual(iframes, [
    'https://host.example.com/player/frame.php?id=5',
    'https://player2.example.com/live',
  ]);

  const b64M3u8 = Buffer.from('https://cdn.example.com/secret/live.m3u8').toString('base64');
  const snifferHtml = `
    <video src="https://cdn.example.com/fallback.mp4"></video>
    <script>window.cfg = { source: "${b64M3u8}" };</script>
  `;
  const candidates = extractHtmlStreamCandidates(
    snifferHtml,
    'https://embed.example.com/'
  );
  assert.equal(candidates[0], 'https://cdn.example.com/secret/live.m3u8');
  assert.equal(candidates[1], 'https://cdn.example.com/fallback.mp4');

  const ytHtml = `{"streamingData":{"hlsManifestUrl":"https://manifest.googlevideo.com/api/manifest/hls_variant/a\\u0026b=1/file/index.m3u8"}}`;
  assert.equal(
    extractYouTubeHlsManifest(ytHtml),
    'https://manifest.googlevideo.com/api/manifest/hls_variant/a&b=1/file/index.m3u8'
  );

  const rewritten = rewriteCricifyHlsManifest(
    '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\nseg1.ts',
    'https://cdn.example.com/live/master.m3u8',
    (u) => `/api/cricify/hls?url=${encodeURIComponent(u)}`
  );
  assert.ok(rewritten.includes('URI="/api/cricify/hls?url=https%3A%2F%2Fcdn.example.com%2Flive%2Fkey.bin"'));
  assert.ok(rewritten.includes('/api/cricify/hls?url=https%3A%2F%2Fcdn.example.com%2Flive%2Fseg1.ts'));

  const rs = buildRapidStreamzTokenBody('cricfy_salt');
  assert.equal(rs.token.length, 32);
  assert.equal(rs.hash.length, 32);
});

test('SSRF guards block loopback, RFC1918, metadata, IPv6 private, and unsafe DNS redirects', async () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.1.2.3'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('172.16.0.5'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.10'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('fc00::1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);

  assert.throws(() => assertSafeExternalUrl('http://localhost:3000/api/health'), SsrfBlockedError);
  assert.throws(() => assertSafeExternalUrl('https://169.254.169.254/latest'), SsrfBlockedError);
  assert.throws(() => assertSafeExternalUrl('file:///etc/passwd'), SsrfBlockedError);
  assert.throws(() => assertSafeExternalUrl('https://user:pass@example.com/a'), SsrfBlockedError);

  await assert.rejects(
    () =>
      resolveAndAssertSafeUrl('https://rebind.example.com/stream', {
        lookupFn: async () => [{ address: '10.0.0.5', family: 4 }],
      }),
    SsrfBlockedError
  );

  await assert.rejects(
    () =>
      safeFetch('https://public.example.com/start', {
        lookupFn: async (host) =>
          host === 'internal.local'
            ? [{ address: '127.0.0.1', family: 4 }]
            : [{ address: '93.184.216.34', family: 4 }],
        fetchFn: async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'http://127.0.0.1:3000/secret' },
          }),
      }),
    SsrfBlockedError
  );
});

test('CricifyConfigManager evaluates country conditions & R2 Baker config, and PlaylistTokenManager caches/refreshes', async () => {
  const rcDoc = {
    conditions: [
      { name: 'is_IN', expression: "device.country in ['IN', 'PK']" },
    ],
    parameters: {
      cric_api2: {
        defaultValue: { value: 'https://default-api.example.com/' },
        conditionalValues: {
          is_IN: { value: 'https://in-api.example.com/' },
        },
      },
      r2_config_urls: {
        defaultValue: { value: 'https://r2.example.com/cfg.txt' },
      },
    },
  };

  assert.equal(
    evaluateRemoteConfigParam(rcDoc, 'cric_api2', 'in'),
    'https://in-api.example.com/'
  );
  assert.equal(
    evaluateRemoteConfigParam(rcDoc, 'cric_api2', 'us'),
    'https://default-api.example.com/'
  );

  const mockLookup = async () => [{ address: '93.184.216.34', family: 4 }];
  const r2Body = encryptBakerAttempt2(
    JSON.stringify({
      cric_api2: 'https://r2-live.example.com/',
      userAgent: 'CricfyApp/7.5',
    }),
    0
  );

  const mgr = new CricifyConfigManager({
    countryCode: 'US',
    lookupFn: mockLookup,
    fetchFn: async (input) => {
      const u = String(input);
      if (u.includes('/installations')) {
        return new Response(JSON.stringify({ authToken: { token: 'fis-auth' } }), {
          status: 200,
        });
      }
      if (u.includes('firebaseremoteconfig')) {
        return new Response(JSON.stringify(rcDoc), { status: 200 });
      }
      if (u.includes('r2.example.com')) {
        return new Response(r2Body, { status: 200 });
      }
      return new Response('', { status: 404 });
    },
  });

  const bootstrap = await mgr.getBootstrapData();
  assert.equal(bootstrap.apiBase, 'https://r2-live.example.com');
  assert.equal(bootstrap.userAgent, 'CricfyApp/7.5');
  assert.equal(bootstrap.source, 'r2_config');

  // PlaylistTokenManager test
  let tokenCalls = 0;
  const tm = new PlaylistTokenManager({
    lookupFn: mockLookup,
    fetchFn: async () => {
      tokenCalls++;
      return new Response(
        JSON.stringify({ token: `tok_${tokenCalls}`, ttl: 60 }),
        { status: 200 }
      );
    },
  });

  const first = await tm.getSignedUrl(
    'https://edge.example.com/ch1/index.m3u8?t=old&_=1',
    'https://edge.example.com/api/playlist-token?slug=ch1'
  );
  assert.ok(first.signedUrl.includes('t=tok_1'));
  const second = await tm.getSignedUrl(
    'https://edge.example.com/ch1/index.m3u8',
    'https://edge.example.com/api/playlist-token?slug=ch1'
  );
  assert.ok(second.signedUrl.includes('t=tok_1'));
  assert.equal(tokenCalls, 1);

  tm.invalidate('https://edge.example.com/api/playlist-token?slug=ch1');
  const third = await tm.getSignedUrl(
    'https://edge.example.com/ch1/index.m3u8',
    'https://edge.example.com/api/playlist-token?slug=ch1'
  );
  assert.ok(third.signedUrl.includes('t=tok_2'));
  assert.equal(tokenCalls, 2);

  // resolveCricifyStream via mock iframe -> EDGE player
  const resolved = await resolveCricifyStream(
    { link: 'https://embed.example.com/match1', type: 0 },
    {
      tokenManager: tm,
      lookupFn: mockLookup,
      fetchFn: async (input) => {
        const u = String(input);
        if (u.endsWith('/match1')) {
          return new Response(
            '<iframe src="https://frame.example.com/p1"></iframe>',
            { status: 200, headers: { 'content-type': 'text/html' } }
          );
        }
        if (u.endsWith('/p1')) {
          return new Response(
            '<script>const EDGE="https://edge.example.com";const CHANNEL="ch1";</script>',
            { status: 200, headers: { 'content-type': 'text/html' } }
          );
        }
        if (u.includes('/api/playlist-token')) {
          tokenCalls++;
          return new Response(
            JSON.stringify({ token: `tok_${tokenCalls}`, ttl: 60 }),
            { status: 200 }
          );
        }
        return new Response('', { status: 404 });
      },
    }
  );
  assert.equal(resolved.method, 'edge_player');
  assert.equal(resolved.mediaKind, 'hls');
  assert.ok(resolved.url.includes('t=tok_3'));
  assert.ok(resolved.proxyUrl.startsWith('/api/cricify/hls?'));
});

test('misc helpers normalize slugs, UA, header blobs, and media types', () => {
  assert.equal(slugifyCategoryTitle('Live Events'), 'live-events');
  assert.equal(isValidCricifySlug('tntsports1'), true);
  assert.equal(isValidCricifySlug('../etc'), false);
  assert.equal(
    normalizeOutgoingUserAgent('okhttp/4.12.0', 'Mozilla/Custom'),
    'Mozilla/Custom'
  );
  assert.equal(
    normalizeOutgoingUserAgent('Mozilla/5.0 Real', 'Mozilla/Custom'),
    'Mozilla/5.0 Real'
  );
  const enc = encodeHeaderBlob({ Referer: 'https://ex.com/', Origin: 'https://ex.com' });
  assert.deepEqual(decodeHeaderBlob(enc), {
    Referer: 'https://ex.com/',
    Origin: 'https://ex.com',
  });
  assert.equal(detectMediaKind('https://a.com/live.m3u8'), 'hls');
  assert.equal(detectMediaKind('https://a.com/live.mpd'), 'dash');
  assert.equal(detectMediaKind('rtmp://a.com/live/s'), 'rtmp');
});

test('rewriteCricifyDashManifest injects escaped BaseURL only when absent', () => {
  const mpd = '<MPD xmlns="urn:mpeg:dash:schema:mpd:2011"><Period><AdaptationSet/></Period></MPD>';
  const withBase = rewriteCricifyDashManifest(mpd, 'https://cdn.example.com/dash/ch1/manifest.mpd?foo=1&bar=2');
  assert.ok(withBase.includes('<BaseURL>https://cdn.example.com/dash/ch1/</BaseURL>'));

  const alreadyHasBase = '<MPD><BaseURL>https://origin.example.com/dash/</BaseURL><Period/></MPD>';
  assert.equal(
    rewriteCricifyDashManifest(alreadyHasBase, 'https://cdn.example.com/dash/ch1/manifest.mpd'),
    alreadyHasBase
  );
});

test('CricifyClient.getLiveEvents parses nested eventInfo, slug, geo, and formats', async () => {
  const mockLookup = async () => [{ address: '93.184.216.34', family: 4 }];
  const rcDoc = {
    conditions: [],
    parameters: {
      cric_api2: { defaultValue: { value: 'https://api.example.com/' } },
    },
  };
  const liveEventsPayload = [
    {
      _id: 'ev1',
      slug: 'arsenal-vs-chelsea',
      title: 'Arsenal vs Chelsea Live',
      geo: 'UK',
      eventInfo: {
        teamA: 'Arsenal',
        teamAFlag: 'https://img.example.com/ars.png',
        teamB: 'Chelsea',
        teamBFlag: 'https://img.example.com/che.png',
        eventCat: 'Football',
        eventType: 'Premier League',
        eventLogo: 'https://img.example.com/pl.png',
        isHot: 1,
        startTime: '2026-12-20T16:30:00Z',
        endTime: '2026-12-20T19:00:00Z',
      },
      formats: [{ title: 'HD English', webLink: 'https://cdn.example.com/ars.m3u8', geo: 'ALL' }],
      streamUrls: [{ title: 'Feed 1', link: 'https://cdn.example.com/ars.m3u8', type: 1 }],
    },
  ];

  const client = new CricifyClient({
    lookupFn: mockLookup,
    fetchFn: async (input) => {
      const u = String(input);
      if (u.includes('/installations')) {
        return new Response(JSON.stringify({ authToken: { token: 'fis-auth' } }), { status: 200 });
      }
      if (u.includes('firebaseremoteconfig')) {
        return new Response(JSON.stringify(rcDoc), { status: 200 });
      }
      if (u.endsWith('/categories/live-events.txt')) {
        return new Response(JSON.stringify(liveEventsPayload), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    },
  });

  const footballEvents = await client.getLiveEvents('football', true);
  assert.equal(footballEvents.length, 1);
  assert.equal(footballEvents[0].slug, 'arsenal-vs-chelsea');
  assert.equal(footballEvents[0].teamAName, 'Arsenal');
  assert.equal(footballEvents[0].teamBName, 'Chelsea');
  assert.equal(footballEvents[0].eventCat, 'Football');
  assert.equal(footballEvents[0].eventType, 'Premier League');
  assert.equal(footballEvents[0].eventInfo, 'Football · Premier League');
  assert.equal(footballEvents[0].formats?.[0].title, 'HD English');
  assert.equal(footballEvents[0].links[0].link, 'https://cdn.example.com/ars.m3u8');
});

test('Cricify matching helpers match fixtures, broadcasters, playlists, and VOD categories', () => {
  const events = [
    {
      id: '1',
      slug: 'man-utd-arsenal',
      title: 'Manchester United vs Arsenal',
      eventLogo: '',
      eventInfo: 'Football · Premier League',
      eventType: 'Premier League',
      eventCat: 'Football',
      teamAName: 'Man Utd',
      teamALogo: '',
      teamBName: 'Arsenal',
      teamBLogo: '',
      startTime: '2026-12-20T16:30:00Z',
      endTime: '2026-12-20T18:30:00Z',
      priority: 1,
      links: [],
    },
    {
      id: '2',
      slug: 'india-australia',
      title: 'India vs Australia',
      eventLogo: '',
      eventInfo: 'Cricket · Test',
      eventType: 'Test',
      eventCat: 'Cricket',
      teamAName: 'India',
      teamALogo: '',
      teamBName: 'Australia',
      teamBLogo: '',
      startTime: '',
      endTime: '',
      priority: 5,
      links: [],
    },
  ];

  const matchedEvents = matchCricifyEvents(events, {
    homeName: 'Manchester United',
    homeShort: 'Man Utd',
    awayName: 'Arsenal',
    awayShort: 'Arsenal',
    league: 'eng.1',
  });
  assert.equal(matchedEvents.length, 1);
  assert.equal(matchedEvents[0].id, '1');
  assert.equal(matchedEvents[0].matchScore, 100);

  const channels = [
    { id: 'c1', title: 'TNT Sports 1', slug: 'tntsports1', channelLogo: '', category: 'sports' },
    { id: 'c2', title: 'Sky Sports Main', slug: 'skysports', channelLogo: '', category: 'sports' },
    { id: 'c3', title: 'Star Sports 1', slug: 'star-sports-', channelLogo: '', category: 'sports' },
  ];
  const { matchedChannels, orderedChannels } = matchCricifyChannels(channels, {
    homeName: 'Manchester United',
    awayName: 'Arsenal',
    league: 'eng.1',
    broadcasts: ['TNT Sports 1', 'Peacock'],
  });
  assert.equal(matchedChannels[0].slug, 'tntsports1');
  assert.equal(orderedChannels[0].slug, 'tntsports1');

  const clips = matchCricifyPlaylistVideos(
    [
      {
        id: 'p1',
        name: 'Manchester United vs Arsenal Extended Highlights',
        link: 'https://cdn.example.com/hl.m3u8',
        groupTitle: 'Premier League',
        logo: 'https://img.example.com/thumb.jpg',
        userAgent: null,
        referrer: null,
        origin: null,
        cookie: null,
        drmLicense: null,
        drmScheme: null,
      },
      {
        id: 'p2',
        name: 'Liverpool vs Everton Full Replay',
        link: 'https://cdn.example.com/other.m3u8',
        groupTitle: 'Premier League',
        logo: '',
        userAgent: null,
        referrer: null,
        origin: null,
        cookie: null,
        drmLicense: null,
        drmScheme: null,
      },
    ],
    {
      homeName: 'Manchester United',
      homeShort: 'Man Utd',
      awayName: 'Arsenal',
      awayShort: 'Arsenal',
      date: '2026-12-20T18:30:00Z',
    },
    (item) => `/api/cricify/hls?url=${encodeURIComponent(item.link)}`
  );
  assert.equal(clips.length, 1);
  assert.equal(clips[0].source, 'Cricify');
  assert.equal(clips[0].category, 'extended');

  const vodCats = selectCricifyVodCategories([
    { id: '18', title: 'FANCODE IND', slug: 'fancode-ind', image: '', catLink: 'https://a/1', catLinkHeaders: null, hasPlaylist: true, isEncrypted: false, playlistPath: 'https://a/1', playlistFallbackPath: null, channelEndpoint: 'categories/fancode-ind.txt' },
    { id: '205', title: 'SKY SPORTS', slug: 'sky-sports', image: '', catLink: 'https://a/2', catLinkHeaders: null, hasPlaylist: true, isEncrypted: false, playlistPath: 'https://a/2', playlistFallbackPath: null, channelEndpoint: 'categories/sky-sports.txt' },
    { id: '999', title: 'Sports TV', slug: 'sports', image: '', catLink: null, catLinkHeaders: null, hasPlaylist: false, isEncrypted: false, playlistPath: null, playlistFallbackPath: null, channelEndpoint: 'categories/sports.txt' },
  ]);
  assert.deepEqual(vodCats.map((c) => c.id), ['205', '18']);
});

test('Cricify stream ranking, channel monograms, and live channel categories work reliably', async () => {
  const {
    scoreCricifyStreamCandidate,
    sortCricifyStreamCandidates,
    getCricifyChannelMonogram,
    selectCricifyChannelCategories,
  } = await import('./matching.ts');

  const dashWidevine = {
    title: 'Main',
    link: 'https://cdn.example.com/a.mpd',
    api: 'widevine*https://lic.example.com',
    type: 7,
    headers: {},
    drmType: 'widevine',
    drmLicense: null,
    geo: null,
  };
  const dashClearKey = {
    title: 'Backup DASH',
    link: 'https://cdn.example.com/b.mpd',
    api: '00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100',
    type: 7,
    headers: {},
    drmType: 'clearkey',
    drmLicense: null,
    geo: null,
  };
  const hlsHd = {
    title: 'HD1',
    link: 'https://cdn.example.com/c.m3u8',
    api: null,
    type: 0,
    headers: {},
    drmType: null,
    drmLicense: null,
    geo: null,
  };

  assert.ok(scoreCricifyStreamCandidate(hlsHd) > scoreCricifyStreamCandidate(dashClearKey));
  assert.ok(scoreCricifyStreamCandidate(dashClearKey) > scoreCricifyStreamCandidate(dashWidevine));
  const sorted = sortCricifyStreamCandidates([dashWidevine, dashClearKey, hlsHd]);
  assert.equal(sorted[0].title, 'HD1');
  assert.equal(sorted[1].title, 'Backup DASH');
  assert.equal(sorted[2].title, 'Main');

  assert.equal(getCricifyChannelMonogram('TNT Sports 1'), 'TNT');
  assert.equal(getCricifyChannelMonogram('beIN SPORTS 1'), 'BEIN');
  assert.equal(getCricifyChannelMonogram('Star Sports 1'), 'SS1');
  assert.equal(getCricifyChannelMonogram('Eurosport'), 'EUR');
  assert.equal(getCricifyChannelMonogram(''), 'TV');

  const chCats = selectCricifyChannelCategories([
    { id: '1', title: 'Live Events', slug: 'live-events', image: '', catLink: null, catLinkHeaders: null, hasPlaylist: false, isEncrypted: false, playlistPath: null, playlistFallbackPath: null, channelEndpoint: 'categories/live-events.txt' },
    { id: '2', title: 'News', slug: 'news', image: '', catLink: null, catLinkHeaders: null, hasPlaylist: false, isEncrypted: false, playlistPath: null, playlistFallbackPath: null, channelEndpoint: 'categories/news.txt' },
    { id: '3', title: 'Sports', slug: 'sports', image: '', catLink: null, catLinkHeaders: null, hasPlaylist: false, isEncrypted: false, playlistPath: null, playlistFallbackPath: null, channelEndpoint: 'categories/sports.txt' },
    { id: '4', title: 'VOD', slug: 'vod', image: '', catLink: 'https://vod.example.com/list.m3u', catLinkHeaders: null, hasPlaylist: true, isEncrypted: false, playlistPath: 'https://vod.example.com/list.m3u', playlistFallbackPath: null, channelEndpoint: 'categories/vod.txt' },
  ]);
  assert.deepEqual(chCats.map((c) => c.slug), ['sports', 'news']);
});

test('CricifyClient fails over from parked HTML host, auto-rebootstraps, maps image/cat, and sanitizes null', async () => {
  const mockLookup = async () => [{ address: '93.184.216.34', family: 4 }];
  let rcCalls = 0;

  const client = new CricifyClient({
    lookupFn: mockLookup,
    fallbackTtlMs: 20,
    fetchFn: async (input) => {
      const u = String(input);
      if (u.includes('/installations')) {
        return new Response(JSON.stringify({ authToken: { token: 'fis-auth' } }), { status: 200 });
      }
      if (u.includes('firebaseremoteconfig')) {
        rcCalls += 1;
        const api = rcCalls === 1 ? 'https://parked.example.com/' : 'https://rotated.example.com/';
        return new Response(
          JSON.stringify({
            conditions: [],
            parameters: { cric_api2: { defaultValue: { value: api } } },
          }),
          { status: 200 }
        );
      }
      if (u.startsWith('https://parked.example.com/')) {
        return new Response('<html><head><title>Domain for sale</title></head></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      if (u.startsWith('https://cfyksbdkh144.top/')) {
        return new Response('Server error', { status: 503 });
      }
      if (u.startsWith('https://rotated.example.com/categories/sports.txt')) {
        return new Response(
          JSON.stringify([
            { id: '1', title: 'TNT 1', slug: 'tnt1', image: 'https://img.example.com/tnt.png', cat: 'Sports', publish: '1' },
            { id: '2', title: 'Null Logo Ch', slug: 'nullch', image: 'null', cat: 'Sports', publish: '1' },
            { id: '3', title: 'Hidden', slug: 'hidden', image: 'https://img.example.com/h.png', publish: '0' },
          ]),
          { status: 200, headers: { 'content-type': 'text/plain' } }
        );
      }
      return new Response('', { status: 404 });
    },
  });

  const channels = await client.getChannelsByCategory('sports', true);
  assert.ok(rcCalls >= 2, 'should rebootstrap Firebase RC after initial hosts fail');
  assert.equal(channels.length, 2);
  assert.equal(channels[0].channelLogo, 'https://img.example.com/tnt.png');
  assert.equal(channels[0].category, 'Sports');
  assert.equal(channels[1].channelLogo, '');
});

test('CricifyConfigManager uses short TTL on fallback and persists non-fallback config across restarts', async () => {
  const mockLookup = async () => [{ address: '93.184.216.34', family: 4 }];
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
    removeItem: (k: string) => { mem.delete(k); },
  };

  let shouldFail = true;
  const mgr1 = new CricifyConfigManager({
    lookupFn: mockLookup,
    storage,
    fallbackTtlMs: 30,
    fetchFn: async (input) => {
      if (shouldFail) throw new Error('network down');
      const u = String(input);
      if (u.includes('/installations')) {
        return new Response(JSON.stringify({ authToken: { token: 'fis-auth' } }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          conditions: [],
          parameters: { cric_api2: { defaultValue: { value: 'https://fresh-rc.example.com/' } } },
        }),
        { status: 200 }
      );
    },
  });

  const fb = await mgr1.getBootstrapData();
  assert.equal(fb.source, 'fallback');
  assert.ok(fb.apiBase.includes('cfyksbdkh144.top'));
  assert.equal(mem.size, 0, 'fallback config must not be persisted');

  shouldFail = false;
  await new Promise((r) => setTimeout(r, 40));
  const live = await mgr1.getBootstrapData();
  assert.equal(live.source, 'firebase_rc');
  assert.equal(live.apiBase, 'https://fresh-rc.example.com');
  assert.equal(Array.from(mem.keys()).length, 1, 'live RC config must be persisted');

  // New instance starting offline should fall back to persisted working host
  const mgr2 = new CricifyConfigManager({
    lookupFn: mockLookup,
    storage,
    fetchFn: async () => { throw new Error('offline cold boot'); },
  });
  const recovered = await mgr2.getBootstrapData();
  assert.equal(recovered.apiBase, 'https://fresh-rc.example.com');
});

test('CricifyClient retries playlists once on HTTP 429 without x-test header', async () => {
  const mockLookup = async () => [{ address: '93.184.216.34', family: 4 }];
  let calls = 0;
  let secondHadXTest = true;

  const client = new CricifyClient({
    lookupFn: mockLookup,
    fetchFn: async (_input, init) => {
      calls += 1;
      const hdrs = new Headers(init?.headers);
      if (calls === 1) {
        return new Response('rate limited', { status: 429 });
      }
      secondHadXTest = hdrs.has('x-test');
      return new Response('#EXTM3U\n#EXTINF:-1,Sky Main\nhttps://cdn.example.com/sky.m3u8\n', {
        status: 200,
      });
    },
  });

  const pl = await client.getPlaylistItems({ path: 'https://pl.example.com/list.m3u' }, true);
  assert.equal(calls, 2);
  assert.equal(secondHadXTest, false);
  assert.equal(pl.items.length, 1);
  assert.equal(pl.items[0].name, 'Sky Main');
});

test('stripDecoyMediaHeader does not corrupt fMP4 or text manifests containing 0x47 bytes', () => {
  // Craft a fake fMP4 segment with coincidental 0x47 bytes spaced 188 apart
  const fmp4 = new Uint8Array(600);
  fmp4.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70], 0); // ftyp box
  fmp4[20] = 0x47;
  fmp4[20 + 188] = 0x47;
  fmp4[20 + 376] = 0x47;
  const outFmp4 = stripDecoyMediaHeader(fmp4);
  assert.equal(outFmp4.length, fmp4.length);

  // Craft an HLS manifest buffer with coincidental 0x47 ('G') chars spaced 188 apart
  const m3uText = `#EXTM3U\n${'A'.repeat(20)}G${'B'.repeat(187)}G${'C'.repeat(187)}G${'D'.repeat(20)}`;
  const m3uBuf = new TextEncoder().encode(m3uText);
  const outM3u = stripDecoyMediaHeader(m3uBuf);
  assert.equal(outM3u.length, m3uBuf.length);
});

test('CricifyClient invokes onCacheWrite safely and configureDefaultCricifyClient replaces the shared singleton', async () => {
  const mockLookup = async () => [{ address: '93.184.216.34', family: 4 }];
  const writes: Array<{ key: string; value: unknown }> = [];

  const mockFetch: typeof fetch = async (input) => {
    const u = String(input);
    if (u.includes('/installations')) {
      return new Response(JSON.stringify({ authToken: { token: 'fis-auth' } }), { status: 200 });
    }
    if (u.includes('firebaseremoteconfig')) {
      return new Response(
        JSON.stringify({
          conditions: [],
          parameters: { cric_api2: { defaultValue: { value: 'https://persist.example.com/' } } },
        }),
        { status: 200 }
      );
    }
    if (u.endsWith('/cats.txt')) {
      return new Response(
        JSON.stringify([{ id: '1', title: 'Sports' }]),
        { status: 200 }
      );
    }
    return new Response('[]', { status: 200 });
  };

  const client = new CricifyClient({
    lookupFn: mockLookup,
    fetchFn: mockFetch,
    onCacheWrite: (key, value) => {
      writes.push({ key, value });
    },
  });

  const cats = await client.getCategories(true);
  assert.equal(cats.length, 1);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].key, 'cats');

  const throwingClient = new CricifyClient({
    lookupFn: mockLookup,
    fetchFn: mockFetch,
    onCacheWrite: () => {
      throw new Error('disk full');
    },
  });
  const cats2 = await throwingClient.getCategories(true);
  assert.equal(cats2.length, 1);

  const configured = configureDefaultCricifyClient({
    lookupFn: mockLookup,
    fetchFn: mockFetch,
  });
  assert.equal(getDefaultCricifyClient(), configured);
});
