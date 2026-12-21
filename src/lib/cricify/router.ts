import express, { type Request, type Response, type Router } from 'express';
import { Readable } from 'node:stream';
import { CricifyClient, isValidCricifySlug } from './client.ts';
import { normalizeOutgoingUserAgent } from './config.ts';
import {
  matchCricifyChannels,
  matchCricifyEvents,
  selectCricifyVodCategories,
} from './matching.ts';
import {
  parseStreamPipeHeaders,
  resolveDrmConfig,
  rewriteCricifyDashManifest,
  rewriteCricifyHlsManifest,
  stripDecoyMediaHeader,
} from './parser.ts';
import {
  buildCricifyProxyUrl,
  decodeHeaderBlob,
} from './resolver.ts';
import {
  assertSafeExternalUrl,
  InvalidExternalUrlError,
  resolveAndAssertSafeUrl,
  safeFetch,
  SsrfBlockedError,
} from './ssrf.ts';
import type {
  CricifyMatchIntegrationResponse,
  CricifyResolveInput,
} from './types.ts';

const ALLOWED_PROXY_HEADER_NAMES = new Set([
  'user-agent',
  'referer',
  'origin',
  'accept',
  'accept-language',
  'cookie',
  'range',
  'x-requested-with',
  'sec-ch-ua',
  'sec-ch-ua-mobile',
  'sec-ch-ua-platform',
  'if-modified-since',
  'if-none-match',
]);

const MAX_DECOY_BUFFER_BYTES = 8 * 1024 * 1024;

function setCorsHeaders(res: Response): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Expose-Headers', '*');
}

function sendCricifyError(res: Response, err: unknown, fallbackMessage: string): void {
  setCorsHeaders(res);
  if (err instanceof InvalidExternalUrlError) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (err instanceof SsrfBlockedError) {
    res.status(403).json({ error: err.message });
    return;
  }
  res.status(502).json({ error: fallbackMessage });
}

function sanitizeProxyHeaders(raw: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const lower = k.toLowerCase();
    if (!ALLOWED_PROXY_HEADER_NAMES.has(lower)) continue;
    if (typeof v !== 'string' || !v.trim()) continue;
    out[k] = v.replace(/[\r\n]/g, '').slice(0, 1024);
  }
  return out;
}

export function createCricifyRouter(client = new CricifyClient()): Router {
  const router = express.Router();
  router.use(express.json({ limit: '64kb' }));

  router.get('/bootstrap', async (req: Request, res: Response) => {
    try {
      const force = req.query.fresh === '1';
      const data = await client.bootstrap(force);
      res.setHeader('Cache-Control', 'public, max-age=120');
      res.json(data);
    } catch (err) {
      sendCricifyError(res, err, 'Unable to bootstrap Cricify configuration.');
    }
  });

  router.get('/app', async (req: Request, res: Response) => {
    try {
      const force = req.query.fresh === '1';
      const data = await client.getAppData(force);
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.json(data);
    } catch (err) {
      sendCricifyError(res, err, 'Unable to load Cricify app metadata.');
    }
  });

  router.get('/categories', async (req: Request, res: Response) => {
    try {
      const force = req.query.fresh === '1';
      const categories = await client.getCategories(force);
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.json({
        categories,
        rawCategories: categories,
        total: categories.length,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      sendCricifyError(res, err, 'Unable to load Cricify categories.');
    }
  });

  router.get('/events', async (req: Request, res: Response) => {
    try {
      const force = req.query.fresh === '1';
      const cat = typeof req.query.cat === 'string' ? req.query.cat.trim() : undefined;
      const [evCatsRes, evRes] = await Promise.allSettled([
        client.getEventCategories(force),
        client.getLiveEvents(cat, force),
      ]);
      if (evCatsRes.status === 'rejected' && evRes.status === 'rejected') {
        throw evRes.reason || evCatsRes.reason;
      }
      const eventCats = evCatsRes.status === 'fulfilled' ? evCatsRes.value : [];
      const events = evRes.status === 'fulfilled' ? evRes.value : [];
      res.setHeader('Cache-Control', 'public, max-age=20');
      res.json({
        eventCats,
        events,
        total: events.length,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      sendCricifyError(res, err, 'Unable to load Cricify live events.');
    }
  });

  router.get('/channels', async (req: Request, res: Response) => {
    const cat =
      typeof req.query.cat === 'string' && req.query.cat.trim()
        ? req.query.cat.trim()
        : 'sports';
    try {
      const force = req.query.fresh === '1';
      const channels = await client.getChannelsByCategory(cat, force);
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.json({
        category: cat,
        channels,
        total: channels.length,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof Error && err.message.includes('Invalid Cricify')) {
        res.status(400).json({ error: err.message });
        return;
      }
      sendCricifyError(res, err, 'Unable to load Cricify channels.');
    }
  });

  router.get('/channel/:slug', async (req: Request, res: Response) => {
    const slug = String(req.params.slug || '').trim();
    if (!isValidCricifySlug(slug)) {
      res.status(400).json({ error: 'Invalid Cricify channel slug.' });
      return;
    }

    try {
      const force = req.query.fresh === '1';
      const detail = await client.getChannelDetail(slug, force);
      const streamHints = detail.streamUrls.map((s) => {
        const { url: cleanUrl, headers } = parseStreamPipeHeaders(s.link, s.headers);
        const { drm } = resolveDrmConfig({
          link: s.link,
          api: s.api,
          type: s.type,
          drmType: s.drmType,
          drmLicense: s.drmLicense,
        });
        return {
          title: s.title,
          cleanUrl,
          drm,
          proxyUrl: buildCricifyProxyUrl({
            url: cleanUrl,
            headers,
            tokenApi: s.type === 4 && s.api ? s.api : undefined,
          }),
        };
      });
      res.setHeader('Cache-Control', 'public, max-age=45');
      res.json({
        ...detail,
        streamHints,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      sendCricifyError(res, err, 'Unable to load Cricify channel details.');
    }
  });

  router.get('/playlist', async (req: Request, res: Response) => {
    const catId = typeof req.query.catId === 'string' ? req.query.catId.trim() : '';
    const path = typeof req.query.path === 'string' ? req.query.path.trim() : '';
    const fallback =
      typeof req.query.fallback === 'string' ? req.query.fallback.trim() : '';

    if (!catId && !path) {
      res.status(400).json({ error: 'Provide either catId or path.' });
      return;
    }

    try {
      if (path) {
        const cleanPath = path.split('|')[0].trim();
        assertSafeExternalUrl(cleanPath);
      }
      if (fallback) {
        const cleanFallback = fallback.split('|')[0].trim();
        assertSafeExternalUrl(cleanFallback);
      }

      const force = req.query.fresh === '1';
      const playlist = await client.getPlaylistItems(
        { catId: catId || undefined, path: path || undefined, fallbackPath: fallback || undefined },
        force
      );
      res.setHeader('Cache-Control', 'public, max-age=30');
      res.json({
        ...playlist,
        total: playlist.items.length,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof Error && err.message.includes('not found')) {
        res.status(404).json({ error: err.message });
        return;
      }
      sendCricifyError(res, err, 'Unable to load Cricify playlist.');
    }
  });

  router.get('/match', async (req: Request, res: Response) => {
    const homeName = typeof req.query.home === 'string' ? req.query.home.trim() : '';
    const awayName = typeof req.query.away === 'string' ? req.query.away.trim() : '';
    const homeShort =
      typeof req.query.homeShort === 'string' ? req.query.homeShort.trim() : '';
    const awayShort =
      typeof req.query.awayShort === 'string' ? req.query.awayShort.trim() : '';
    const league = typeof req.query.league === 'string' ? req.query.league.trim() : '';
    const leagueName =
      typeof req.query.leagueName === 'string' ? req.query.leagueName.trim() : '';
    const rawBroadcasts =
      typeof req.query.broadcasts === 'string' ? req.query.broadcasts.trim() : '';
    const broadcasts = rawBroadcasts
      ? rawBroadcasts.split('||').map((s) => s.trim()).filter(Boolean)
      : [];
    const date = typeof req.query.date === 'string' ? req.query.date.trim() : undefined;
    const force = req.query.fresh === '1';

    try {
      const [eventsRes, sportsRes, catsRes] = await Promise.allSettled([
        client.getLiveEvents(undefined, force),
        client.getChannelsByCategory('sports', force),
        client.getCategories(force),
      ]);

      const events = eventsRes.status === 'fulfilled' ? eventsRes.value : [];
      const sportsChannels = sportsRes.status === 'fulfilled' ? sportsRes.value : [];
      const categories = catsRes.status === 'fulfilled' ? catsRes.value : [];

      const matchedRaw =
        homeName && awayName
          ? matchCricifyEvents(events, {
              homeName,
              homeShort,
              awayName,
              awayShort,
              league,
              leagueName,
              broadcasts,
              date,
            })
          : [];

      // Hydrate stream links for top matched live events when links are stored at channels/{slug}.txt
      const matchedEvents = await Promise.all(
        matchedRaw.slice(0, 4).map(async (ev) => {
          if (ev.links.length > 0 || !ev.slug || !isValidCricifySlug(ev.slug)) {
            return ev;
          }
          try {
            const detail = await client.getChannelDetail(ev.slug, force);
            return { ...ev, links: detail.streamUrls };
          } catch {
            return ev;
          }
        })
      );

      const footballEvents = events
        .filter((ev) => ev.eventCat.toLowerCase() === 'football')
        .slice(0, 24);

      const { matchedChannels, orderedChannels } = matchCricifyChannels(sportsChannels, {
        homeName,
        homeShort,
        awayName,
        awayShort,
        league,
        leagueName,
        broadcasts,
        date,
      });

      const payload: CricifyMatchIntegrationResponse = {
        matchedEvents,
        footballEvents,
        matchedChannels,
        tvChannels: orderedChannels,
        vodCategories: selectCricifyVodCategories(categories),
        updatedAt: new Date().toISOString(),
      };

      res.setHeader('Cache-Control', 'public, max-age=20');
      res.json(payload);
    } catch (err) {
      sendCricifyError(res, err, 'Unable to load Cricify match streams.');
    }
  });

  const handleResolve = async (req: Request, res: Response) => {
    const body = (req.method === 'POST' ? req.body : req.query) as Record<
      string,
      unknown
    >;
    const rawLink = String(body?.link ?? body?.url ?? '').trim();
    if (!rawLink) {
      res.status(400).json({ error: 'Missing stream link parameter.' });
      return;
    }

    const cleanLinkPart = rawLink.split('|')[0].trim();
    const lowerLink = cleanLinkPart.toLowerCase();
    const isMediaScheme =
      lowerLink.startsWith('http://') ||
      lowerLink.startsWith('https://') ||
      lowerLink.startsWith('rtmp://') ||
      lowerLink.startsWith('rtsp://');

    if (!isMediaScheme) {
      res.status(400).json({ error: 'Unsupported stream URL scheme.' });
      return;
    }

    try {
      if (lowerLink.startsWith('http://') || lowerLink.startsWith('https://')) {
        await resolveAndAssertSafeUrl(cleanLinkPart);
      }
      const api = typeof body?.api === 'string' ? body.api.trim() : undefined;
      if (api && /^https?:\/\//i.test(api)) {
        await resolveAndAssertSafeUrl(api);
      }

      let parsedHeaders: Record<string, string> | undefined;
      if (body?.headers && typeof body.headers === 'object' && !Array.isArray(body.headers)) {
        parsedHeaders = sanitizeProxyHeaders(
          Object.fromEntries(
            Object.entries(body.headers as Record<string, unknown>).map(([k, v]) => [
              k,
              String(v ?? ''),
            ])
          )
        );
      } else if (typeof body?.h === 'string') {
        parsedHeaders = sanitizeProxyHeaders(decodeHeaderBlob(body.h));
      }

      const input: CricifyResolveInput = {
        link: rawLink,
        api: api ?? null,
        type:
          typeof body?.type === 'number' || typeof body?.type === 'string'
            ? body.type
            : 0,
        title: typeof body?.title === 'string' ? body.title : null,
        headers: parsedHeaders ?? null,
        drmType: typeof body?.drmType === 'string' ? body.drmType : null,
        drmLicense: typeof body?.drmLicense === 'string' ? body.drmLicense : null,
        geo: typeof body?.geo === 'string' ? body.geo : null,
      };

      const resolved = await client.resolveStream(input);
      res.setHeader('Cache-Control', 'no-store');
      res.json(resolved);
    } catch (err) {
      sendCricifyError(res, err, 'Unable to resolve Cricify stream.');
    }
  };

  router.get('/resolve', handleResolve);
  router.post('/resolve', handleResolve);

  router.get('/hls', async (req: Request, res: Response) => {
    const rawTarget = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const encodedHeaders = typeof req.query.h === 'string' ? req.query.h.trim() : '';
    const tokenApi =
      typeof req.query.tokenApi === 'string' ? req.query.tokenApi.trim() : '';

    if (!rawTarget) {
      res.status(400).json({ error: 'Missing stream url parameter.' });
      return;
    }

    try {
      await resolveAndAssertSafeUrl(rawTarget);
      if (tokenApi) {
        await resolveAndAssertSafeUrl(tokenApi);
      }

      const decodedHeaders = sanitizeProxyHeaders(decodeHeaderBlob(encodedHeaders));
      const fallbackUa = await client.resolveUserAgent();
      decodedHeaders['User-Agent'] = normalizeOutgoingUserAgent(
        decodedHeaders['User-Agent'] || decodedHeaders['user-agent'],
        fallbackUa
      );
      if (!decodedHeaders.Accept && !decodedHeaders.accept) {
        decodedHeaders.Accept = '*/*';
      }
      if (typeof req.headers.range === 'string' && !decodedHeaders.Range) {
        decodedHeaders.Range = req.headers.range;
      }

      const fetchTargetWithOptionalToken = async (
        forceTokenRefresh: boolean
      ): Promise<{ response: globalThis.Response; targetUsed: string }> => {
        let fetchUrl = rawTarget;
        if (tokenApi) {
          const signed = await client.getTokenManager().getSignedUrl(
            rawTarget,
            tokenApi,
            decodedHeaders,
            { forceRefresh: forceTokenRefresh, fallbackUserAgent: fallbackUa }
          );
          fetchUrl = signed.signedUrl;
        }

        const doFetch = () =>
          safeFetch(fetchUrl, {
            timeoutMs: 14_000,
            headers: decodedHeaders,
          });

        let response: globalThis.Response;
        try {
          response = await doFetch();
          if (response.status >= 502 && response.status <= 504) {
            await new Promise((r) => setTimeout(r, 250));
            response = await doFetch();
          }
        } catch (err) {
          if (err instanceof InvalidExternalUrlError || err instanceof SsrfBlockedError) {
            throw err;
          }
          await new Promise((r) => setTimeout(r, 250));
          response = await doFetch();
        }
        return { response, targetUsed: response.url || fetchUrl };
      };

      let { response: upstream, targetUsed } = await fetchTargetWithOptionalToken(false);

      // Lfn0: on 403 manifest failure with tokenApi, invalidate token and retry once
      if (upstream.status === 403 && tokenApi) {
        client.getTokenManager().invalidate(tokenApi, decodedHeaders);
        ({ response: upstream, targetUsed } = await fetchTargetWithOptionalToken(true));
      }

      setCorsHeaders(res);

      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).end();
        return;
      }

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      const pathname = new URL(targetUsed).pathname.toLowerCase();
      const isPlaylist =
        pathname.endsWith('.m3u8') ||
        ct.includes('mpegurl') ||
        ct.includes('x-mpegurl');
      const isDashManifest =
        pathname.endsWith('.mpd') ||
        ct.includes('application/dash+xml') ||
        ct.includes('dash+xml');

      if (isPlaylist) {
        const text = await upstream.text();
        const rewritten = rewriteCricifyHlsManifest(text, targetUsed, (nextUrl) =>
          buildCricifyProxyUrl({
            url: nextUrl,
            headers: decodedHeaders,
            tokenApi:
              tokenApi &&
              (nextUrl.toLowerCase().includes('.m3u8') ||
                nextUrl.toLowerCase().includes('.php'))
                ? tokenApi
                : undefined,
          })
        );
        res.status(200);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.send(rewritten);
        return;
      }

      if (isDashManifest) {
        const mpdText = await upstream.text();
        const rewrittenMpd = rewriteCricifyDashManifest(mpdText, targetUsed);
        res.status(200);
        res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.send(rewrittenMpd);
        return;
      }

      const contentLengthHeader = upstream.headers.get('content-length');
      const declaredLen = contentLengthHeader ? Number(contentLengthHeader) : NaN;
      const shouldInspectDecoy =
        !Number.isFinite(declaredLen) || declaredLen <= MAX_DECOY_BUFFER_BYTES;

      if (shouldInspectDecoy) {
        const rawBuf = Buffer.from(await upstream.arrayBuffer());
        const headText = rawBuf
          .subarray(0, Math.min(rawBuf.length, 512))
          .toString('utf8')
          .trimStart();
        const headLower = headText.toLowerCase();

        if (headText.startsWith('#EXTM3U')) {
          const text = rawBuf.toString('utf8');
          const rewritten = rewriteCricifyHlsManifest(text, targetUsed, (nextUrl) =>
            buildCricifyProxyUrl({
              url: nextUrl,
              headers: decodedHeaders,
              tokenApi:
                tokenApi &&
                (nextUrl.toLowerCase().includes('.m3u8') ||
                  nextUrl.toLowerCase().includes('.php'))
                  ? tokenApi
                  : undefined,
            })
          );
          res.status(200);
          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.send(rewritten);
          return;
        }

        if (headLower.startsWith('<mpd') || (headLower.startsWith('<?xml') && headLower.includes('<mpd'))) {
          const mpdText = rawBuf.toString('utf8');
          const rewrittenMpd = rewriteCricifyDashManifest(mpdText, targetUsed);
          res.status(200);
          res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.send(rewrittenMpd);
          return;
        }

        const cleaned = stripDecoyMediaHeader(rawBuf);
        const wasUnpacked = cleaned !== rawBuf && cleaned.length !== rawBuf.length;
        const isDisguisedTs =
          wasUnpacked ||
          (pathname.endsWith('.ts') &&
            (!ct || ct.startsWith('image/') || ct.includes('text/plain') || ct.includes('octet-stream')));

        res.status(upstream.status);
        if (isDisguisedTs) {
          res.setHeader('Content-Type', 'video/mp2t');
        } else if (ct) {
          res.setHeader('Content-Type', ct);
        }
        res.setHeader('Content-Length', String(cleaned.length));
        res.setHeader('Cache-Control', 'public, max-age=20');
        res.end(cleaned);
        return;
      }

      res.status(upstream.status);
      if (ct) res.setHeader('Content-Type', ct);
      if (contentLengthHeader) res.setHeader('Content-Length', contentLengthHeader);
      const cr = upstream.headers.get('content-range');
      if (cr) res.setHeader('Content-Range', cr);
      const ar = upstream.headers.get('accept-ranges');
      if (ar) res.setHeader('Accept-Ranges', ar);
      res.setHeader('Cache-Control', 'public, max-age=20');

      if (!upstream.body) {
        res.end();
        return;
      }
      const nodeStream = Readable.fromWeb(upstream.body as any);
      req.on('close', () => nodeStream.destroy());
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        sendCricifyError(res, err, 'Cricify stream proxy unavailable.');
      }
    }
  });

  return router;
}
