/**
 * In-app API engine activated exclusively inside the Tauri v2 Android APK
 * when `window.__FLASHSCORE_NATIVE_BRIDGE__` is injected by our embedded Rust
 * `axum` loopback server.
 *
 * Reuses 100% of our tested `football.ts`, `resilience.ts`, and `cricify/*`
 * modules while routing external upstream HTTP calls through Rust's SSRF-safe
 * `/__native/fetch` bridge (`rustls` TLS, custom headers, zero CORS issues).
 * Video streams (`/api/hls`, `/api/cricify/hls`) bypass this interceptor and
 * stream straight from Rust `axum`.
 */

import {
  ALL_NEWS_CLUBS,
  articleMatchesClub,
  BBC_TOURNAMENT_MAP,
  buildHlsProxyUrl,
  buildTeamMatchAliases,
  classifyMatchVideoCategory,
  extractDailymotionHlsClip,
  extractEspnMediaArticlesForMatch,
  extractGoalHighlighterMoments,
  findMatchingBbcEventUrn,
  findPlSdpMatch,
  formatDateKey,
  getAdaptiveMatchTtlMs,
  hasConfirmedLineups,
  isInLineupWindow,
  isValidBbcEventUrn,
  isValidDateKey,
  isValidEventId,
  isValidLeagueSlug,
  LEAGUE_MAP,
  LEAGUES,
  LIVE_FOOTBALL_CHANNELS,
  mergeAndDedupeNews,
  mergeAndSortMatchVideos,
  NEWS_MORE_CLUBS,
  NEWS_TOP6_CLUBS,
  normalizeBbcLineups,
  normalizeEspnClipPayload,
  normalizeEspnNews,
  normalizePlayerLookupKey,
  normalizePlPulseLiveVideos,
  normalizeScoreboard,
  normalizeStandings,
  normalizeSummary,
  normalizeTeamProfile,
  parseBbcRssNews,
  parseEspnAthleteCareerSeasons,
  parseEspnAthleteGameLog,
  parseEspnAthleteSplits,
  parseWikidataCareerClubs,
  playerMatchesName,
  sanitizePortraitUrl,
} from './football.ts';
import { CircuitBreaker, CircuitOpenError, classifyHost } from './resilience.ts';
import { CricifyClient, isValidCricifySlug } from './cricify/client.ts';
import type { CricifyConfigStorage } from './cricify/config.ts';
import {
  matchCricifyChannels,
  matchCricifyEvents,
  selectCricifyVodCategories,
} from './cricify/matching.ts';
import { parseStreamPipeHeaders, resolveDrmConfig } from './cricify/parser.ts';
import { buildCricifyProxyUrl, decodeHeaderBlob } from './cricify/resolver.ts';
import {
  isAndroidApp,
  isTauriRuntime,
  qualifyMediaUrl,
  setAndroidMediaOrigin,
} from './desktop.ts';
import type {
  LeagueSlug,
  LiveStreamsResponse,
  MatchDetailPayload,
  MatchListItem,
  MatchTeamRoster,
  MatchVideoClip,
  MatchVideosResponse,
  NewsArticle,
  NewsCategoriesResponse,
  NewsCategoryHighlight,
  NewsResponse,
  NewsSource,
  PlayerCareerClub,
  PlayerProfilePayload,
  ScoresResponse,
  StandingsResponse,
  TeamProfilePayload,
} from './types.ts';

export interface NativeBridgeConfig {
  token: string;
  base: string;
}

export interface AndroidEngineStatusPayload {
  ready: boolean;
  url: string;
  port: number;
  bridgeToken: string;
  lastError?: string | null;
}

declare global {
  interface Window {
    __FLASHSCORE_NATIVE_BRIDGE__?: NativeBridgeConfig;
  }
}

const ESPN_SITE_BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const ESPN_WEB_BASE = 'https://site.web.api.espn.com/apis/common/v3/sports/soccer';
const ESPN_V2_BASE = 'https://site.api.espn.com/apis/v2/sports/soccer';
const BBC_CDN_BASE = 'https://web-cdn.api.bbci.co.uk/wc-poll-data/container';
const BBC_SPORT_RSS_URL = 'https://feeds.bbci.co.uk/sport/football/rss.xml';
const PL_SDP_BASE = 'https://sdp-prem-prod.premier-league-prod.pulselive.com/api/v1';
const PL_CONTENT_VIDEO_URL = 'https://footballapi.pulselive.com/content/PremierLeague/video/en';
const DAILYMOTION_API_BASE = 'https://api.dailymotion.com/videos';
const DAILYMOTION_META_BASE = 'https://www.dailymotion.com/player/metadata/video';
const WIKI_API_BASE = 'https://en.wikipedia.org/w/api.php';
const WIKI_REST_BASE = 'https://en.wikipedia.org/api/rest_v1/page/summary';
const WIKIDATA_API_BASE = 'https://www.wikidata.org/w/api.php';
const WIKIDATA_ENTITY_BASE = 'https://www.wikidata.org/wiki/Special:EntityData';

const PASSTHROUGH_API_PREFIXES = [
  '/api/hls',
  '/api/cricify/hls',
  '/api/stream/match/',
];

export function shouldInterceptApiPath(pathname: string): boolean {
  if (!pathname.startsWith('/api/')) return false;
  return !PASSTHROUGH_API_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix)
  );
}

export function decodeBase64ToBytes(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function qualifyMatchVideosForAndroid(
  videos: MatchVideoClip[],
  base: string
): MatchVideoClip[] {
  if (!base || !Array.isArray(videos)) return videos;
  return videos.map((v) => ({
    ...v,
    hlsUrl: v.hlsUrl ? qualifyMediaUrl(v.hlsUrl, base) : v.hlsUrl,
    mp4Url: v.mp4Url ? qualifyMediaUrl(v.mp4Url, base) : v.mp4Url,
  }));
}

export function matchRouteParams(
  pattern: string,
  pathname: string
): Record<string, string> | null {
  const pParts = pattern.split('/');
  const uParts = pathname.split('/');
  if (pParts.length !== uParts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pParts.length; i++) {
    const pp = pParts[i];
    const up = uParts[i];
    if (pp.startsWith(':')) {
      try {
        params[pp.slice(1)] = decodeURIComponent(up);
      } catch {
        params[pp.slice(1)] = up;
      }
    } else if (pp !== up) {
      return null;
    }
  }
  return params;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function isValidTeamId(value: string): boolean {
  return /^\d{1,10}$/.test(value);
}

function toIsoDateOnly(isoTimestamp: string): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return d.toISOString().slice(0, 10);
}

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
  staleUntil: number;
  cachedAt: number;
}

let installed = false;
let resolvedBridgeCfg: NativeBridgeConfig | null = null;
let bridgeReadyPromise: Promise<NativeBridgeConfig> | null = null;
let customInvokeFn: (<T>(cmd: string, args?: Record<string, unknown>) => Promise<T>) | null = null;

async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (customInvokeFn) return customInvokeFn<T>(cmd, args);
  const mod = await import('@tauri-apps/api/core');
  return mod.invoke<T>(cmd, args);
}

export async function ensureAndroidEngineReady(timeoutMs = 10_000): Promise<NativeBridgeConfig> {
  if (resolvedBridgeCfg?.token) return resolvedBridgeCfg;

  if (typeof window !== 'undefined' && window.__FLASHSCORE_NATIVE_BRIDGE__?.token) {
    const cfg = window.__FLASHSCORE_NATIVE_BRIDGE__;
    resolvedBridgeCfg = cfg;
    if (cfg.base) setAndroidMediaOrigin(cfg.base);
    return cfg;
  }

  if (bridgeReadyPromise) return bridgeReadyPromise;

  bridgeReadyPromise = (async () => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (typeof window !== 'undefined' && window.__FLASHSCORE_NATIVE_BRIDGE__?.token) {
        const cfg = window.__FLASHSCORE_NATIVE_BRIDGE__;
        resolvedBridgeCfg = cfg;
        if (cfg.base) setAndroidMediaOrigin(cfg.base);
        return cfg;
      }

      if (isTauriRuntime() || customInvokeFn) {
        try {
          const st = await invokeTauri<AndroidEngineStatusPayload>('get_android_engine_status');
          if (st?.ready && st.bridgeToken) {
            const cfg: NativeBridgeConfig = {
              token: st.bridgeToken,
              base: st.url || '',
            };
            resolvedBridgeCfg = cfg;
            if (cfg.base) setAndroidMediaOrigin(cfg.base);
            return cfg;
          }
          if (st?.lastError) {
            throw new Error(st.lastError);
          }
        } catch (err) {
          if (Date.now() >= deadline) throw err;
        }
      }

      await new Promise((r) => setTimeout(r, 60));
    }
    throw new Error('Android native engine timed out during startup.');
  })().finally(() => {
    bridgeReadyPromise = null;
  });

  return bridgeReadyPromise;
}

export function resetAndroidBridgeForTests(): void {
  installed = false;
  resolvedBridgeCfg = null;
  bridgeReadyPromise = null;
  customInvokeFn = null;
}

export interface InstallAndroidBridgeOptions {
  force?: boolean;
  tauriInvoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

export function installAndroidApiBridge(options?: InstallAndroidBridgeOptions): boolean {
  if (installed || typeof window === 'undefined') return false;
  if (options?.tauriInvoke) {
    customInvokeFn = options.tauriInvoke;
  }
  const hasInjected = Boolean(window.__FLASHSCORE_NATIVE_BRIDGE__?.token);
  const enabled = Boolean(options?.force || hasInjected || isAndroidApp());
  if (!enabled) return false;
  if (window.__FLASHSCORE_NATIVE_BRIDGE__?.token) {
    resolvedBridgeCfg = window.__FLASHSCORE_NATIVE_BRIDGE__;
    if (resolvedBridgeCfg.base) {
      setAndroidMediaOrigin(resolvedBridgeCfg.base);
    }
  }
  installed = true;

  const rawFetch = window.fetch.bind(window);
  const breaker = new CircuitBreaker({ failureThreshold: 4, cooldownMs: 12_000 });
  const cache = new Map<string, CacheEntry<unknown>>();
  const inflight = new Map<string, Promise<unknown>>();
  const lastGoodLeagueScores = new Map<string, { matches: MatchListItem[]; savedAt: number }>();
  const bbcUrnCache = new Map<string, { urn: string | null; checkedAt: number }>();
  const photoCache = new Map<string, { url: string; cachedAt: number }>();

  const MAX_CACHE_ENTRIES = 250;
  const PHOTO_TTL_MS = 24 * 60 * 60_000;
  const PHOTO_MISS_TTL_MS = 10 * 60_000;

  // Routes external fetches through Rust Tauri IPC (`native_http_fetch`, rustls TLS, real DNS SSRF guard)
  // with transparent fallback to Axum HTTP `/__native/fetch` when loaded directly from loopback HTML.
  const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

  const attachFinalUrl = (res: Response, finalUrl?: string): Response => {
    if (finalUrl && /^https?:\/\//i.test(finalUrl)) {
      try {
        Object.defineProperty(res, 'url', {
          value: finalUrl,
          configurable: true,
        });
      } catch {
        // ignore non-configurable url property
      }
    }
    return res;
  };

  const nativeFetch: typeof fetch = async (input, init) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const headersObj: Record<string, string> = {};
    const srcHeaders = init?.headers ?? (input instanceof Request ? input.headers : undefined);
    if (srcHeaders) {
      try {
        new Headers(srcHeaders).forEach((v, k) => {
          headersObj[k] = v;
        });
      } catch {
        if (Array.isArray(srcHeaders)) {
          for (const [k, v] of srcHeaders) {
            if (k && v) headersObj[String(k)] = String(v);
          }
        } else if (typeof srcHeaders === 'object') {
          for (const [k, v] of Object.entries(srcHeaders as Record<string, unknown>)) {
            if (k && typeof v === 'string') headersObj[k] = v;
          }
        }
      }
    }
    let bodyStr: string | undefined;
    if (typeof init?.body === 'string') {
      bodyStr = init.body;
    } else if (init?.body instanceof URLSearchParams) {
      bodyStr = init.body.toString();
    }

    const signal = init?.signal;
    if (signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }

    const cfg = await ensureAndroidEngineReady();

    if (isTauriRuntime() || customInvokeFn) {
      interface IpcFetchResp {
        status: number;
        contentType: string;
        finalUrl?: string;
        bodyBase64: string;
      }

      const ipcCall = invokeTauri<IpcFetchResp>('native_http_fetch', {
        url: urlStr,
        method,
        headers: headersObj,
        body: bodyStr ?? null,
        timeoutMs: 18000,
      });

      const resp = await (signal
        ? new Promise<IpcFetchResp>((resolve, reject) => {
            const onAbort = () => reject(new DOMException('The operation was aborted.', 'AbortError'));
            signal.addEventListener('abort', onAbort, { once: true });
            ipcCall.then(
              (val) => {
                signal.removeEventListener('abort', onAbort);
                resolve(val);
              },
              (err) => {
                signal.removeEventListener('abort', onAbort);
                reject(err);
              }
            );
          })
        : ipcCall);

      const isNullBody = NULL_BODY_STATUSES.has(resp.status);
      const bodyInit: BodyInit | null = isNullBody
        ? null
        : (() => {
            const bytes = decodeBase64ToBytes(resp.bodyBase64);
            const copy = new Uint8Array(bytes.byteLength);
            copy.set(bytes);
            return copy.buffer;
          })();
      const response = new Response(bodyInit, {
        status: resp.status,
        headers: resp.contentType && !isNullBody ? { 'Content-Type': resp.contentType } : undefined,
      });
      return attachFinalUrl(response, resp.finalUrl || urlStr);
    }

    const httpResp = await rawFetch(`${cfg.base}/__native/fetch`, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        'X-FlashScore-Bridge': cfg.token,
      },
      body: JSON.stringify({
        url: urlStr,
        method,
        headers: headersObj,
        body: bodyStr,
        timeoutMs: 18000,
      }),
    });
    const finalUrlHdr = httpResp.headers.get('x-flashscore-final-url') || urlStr;
    return attachFinalUrl(httpResp, finalUrlHdr);
  };

  const CRICIFY_DIR_STORAGE_KEY = 'flashscore_cricify_dir_v1';
  const cricifyConfigStorage: CricifyConfigStorage = {
    getItem: (key) => {
      try {
        return typeof window.localStorage !== 'undefined' ? window.localStorage.getItem(key) : null;
      } catch {
        return null;
      }
    },
    setItem: (key, value) => {
      try {
        if (typeof window.localStorage !== 'undefined') window.localStorage.setItem(key, value);
      } catch {
        // ignore quota errors
      }
    },
    removeItem: (key) => {
      try {
        if (typeof window.localStorage !== 'undefined') window.localStorage.removeItem(key);
      } catch {
        // ignore storage errors
      }
    },
  };

  const cricifyClient = new CricifyClient({
    fetchFn: nativeFetch,
    storage: cricifyConfigStorage,
  });

  // Hydrate last-good Cricify directory from localStorage so Android renders immediately on cold boot
  const persistCricifyDirSnapshot = (patch: {
    cats?: unknown;
    eventCats?: unknown;
    liveEvents?: unknown;
    channels?: Record<string, unknown>;
  }) => {
    try {
      const raw = cricifyConfigStorage.getItem(CRICIFY_DIR_STORAGE_KEY);
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      const nextChannels = {
        ...((parsed.channels && typeof parsed.channels === 'object' ? parsed.channels : {}) as Record<string, unknown>),
        ...(patch.channels || {}),
      };
      const next = {
        cats: patch.cats ?? parsed.cats,
        eventCats: patch.eventCats ?? parsed.eventCats,
        liveEvents: patch.liveEvents ?? parsed.liveEvents,
        channels: nextChannels,
        savedAt: Date.now(),
      };
      cricifyConfigStorage.setItem(CRICIFY_DIR_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  try {
    const rawDir = cricifyConfigStorage.getItem(CRICIFY_DIR_STORAGE_KEY);
    if (rawDir) {
      const snap = JSON.parse(rawDir) as {
        cats?: unknown[];
        eventCats?: unknown[];
        liveEvents?: unknown[];
        channels?: Record<string, unknown[]>;
        savedAt?: number;
      };
      if (snap && typeof snap === 'object' && (!snap.savedAt || Date.now() - snap.savedAt < 7 * 24 * 3600_000)) {
        if (Array.isArray(snap.cats) && snap.cats.length > 0) cricifyClient.hydrateLastGood('cats', snap.cats);
        if (Array.isArray(snap.eventCats) && snap.eventCats.length > 0) cricifyClient.hydrateLastGood('eventCats', snap.eventCats);
        if (Array.isArray(snap.liveEvents) && snap.liveEvents.length > 0) cricifyClient.hydrateLastGood('live_events', snap.liveEvents);
        if (snap.channels && typeof snap.channels === 'object') {
          for (const [slug, list] of Object.entries(snap.channels)) {
            if (Array.isArray(list) && list.length > 0) {
              cricifyClient.hydrateLastGood(`cat_channels:${slug}`, list);
            }
          }
        }
      }
    }
  } catch {
    // ignore corrupt cache
  }

  function trimCache() {
    if (cache.size <= MAX_CACHE_ENTRIES) return;
    const entries = Array.from(cache.entries()).sort((a, b) => a[1].cachedAt - b[1].cachedAt);
    const count = cache.size - MAX_CACHE_ENTRIES;
    for (let i = 0; i < count; i++) cache.delete(entries[i][0]);
  }

  async function fetchJson(
    url: string,
    timeoutMs = 6000,
    extraHeaders?: Record<string, string>
  ): Promise<any> {
    const host = classifyHost(url);
    if (!breaker.canRequest(host)) throw new CircuitOpenError(host);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await nativeFetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; FlashScore/1.0)',
          Accept: 'application/json',
          ...extraHeaders,
        },
      });
      if (!res.ok) {
        if (res.status >= 500 || res.status === 429) breaker.recordFailure(host, `HTTP ${res.status}`);
        throw new Error(`Upstream HTTP ${res.status}`);
      }
      const data = await res.json();
      breaker.recordSuccess(host);
      return data;
    } catch (err) {
      if (!(err instanceof CircuitOpenError) && !String(err).includes('HTTP 4')) {
        breaker.recordFailure(host, err instanceof Error ? err.message : String(err));
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
    }
  }

  async function fetchText(url: string, timeoutMs = 6000): Promise<string> {
    const host = classifyHost(url);
    if (!breaker.canRequest(host)) throw new CircuitOpenError(host);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await nativeFetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; FlashScore/1.0)',
          Accept: 'application/rss+xml, application/xml, text/xml, */*',
        },
      });
      if (!res.ok) throw new Error(`Upstream HTTP ${res.status}`);
      const text = await res.text();
      breaker.recordSuccess(host);
      return text;
    } catch (err) {
      if (!(err instanceof CircuitOpenError)) {
        breaker.recordFailure(host, err instanceof Error ? err.message : String(err));
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
    }
  }

  async function cachedFetch<T>(
    key: string,
    ttlMs: number,
    loader: () => Promise<T>,
    forceFresh = false,
    swrMs?: number
  ): Promise<{ data: T; stale: boolean }> {
    const now = Date.now();
    const existing = cache.get(key) as CacheEntry<T> | undefined;
    const effectiveSwr = swrMs ?? Math.max(ttlMs * 8, 180_000);

    if (!forceFresh && existing && now < existing.expiresAt) {
      return { data: existing.data, stale: false };
    }

    const startRefresh = (): Promise<T> => {
      const active = inflight.get(key) as Promise<T> | undefined;
      if (active) return active;
      const p = loader()
        .then((fresh) => {
          const ts = Date.now();
          cache.set(key, {
            data: fresh,
            cachedAt: ts,
            expiresAt: ts + ttlMs,
            staleUntil: ts + effectiveSwr,
          });
          trimCache();
          return fresh;
        })
        .finally(() => {
          if (inflight.get(key) === p) inflight.delete(key);
        });
      inflight.set(key, p);
      return p;
    };

    if (!forceFresh && existing && now < existing.staleUntil) {
      void startRefresh().catch(() => {});
      return { data: existing.data, stale: true };
    }

    try {
      const data = await startRefresh();
      return { data, stale: false };
    } catch (err) {
      if (existing) return { data: existing.data, stale: true };
      throw err;
    }
  }

  async function fetchLeagueScores(league: LeagueSlug, dateKey: string, forceFresh = false) {
    const isToday = dateKey === formatDateKey(new Date());
    const cacheKey = `sb:${league}:${dateKey}`;
    try {
      const res = await cachedFetch<MatchListItem[]>(
        cacheKey,
        isToday ? 900 : 90_000,
        async () => {
          const raw = await fetchJson(
            `${ESPN_SITE_BASE}/${encodeURIComponent(league)}/scoreboard?dates=${encodeURIComponent(dateKey)}&limit=100`
          );
          const normalized = normalizeScoreboard(raw, LEAGUE_MAP[league]);
          if (normalized.length > 0) {
            lastGoodLeagueScores.set(cacheKey, { matches: normalized, savedAt: Date.now() });
          }
          return normalized;
        },
        forceFresh,
        isToday ? 30_000 : 300_000
      );
      if (res.data.length > 0) return { matches: res.data, stale: res.stale };
      const backup = lastGoodLeagueScores.get(cacheKey);
      if (backup && Date.now() - backup.savedAt < 10 * 60_000) {
        return { matches: backup.matches, stale: true };
      }
      return { matches: res.data, stale: res.stale };
    } catch (err) {
      const backup = lastGoodLeagueScores.get(cacheKey);
      if (backup && Date.now() - backup.savedAt < 10 * 60_000) {
        return { matches: backup.matches, stale: true };
      }
      throw err;
    }
  }

  async function resolveBbcLineups(
    detail: MatchDetailPayload,
    forceFresh: boolean
  ): Promise<{ home: MatchTeamRoster | null; away: MatchTeamRoster | null } | null> {
    const cacheKey = `bbc-ln:${detail.league}:${detail.id}`;
    const cached = bbcUrnCache.get(cacheKey);
    let urn: string | null = null;
    if (cached && (cached.urn || Date.now() - cached.checkedAt < 180_000)) {
      urn = cached.urn;
    } else {
      const isoDate = toIsoDateOnly(detail.date);
      const slug = BBC_TOURNAMENT_MAP[detail.league];
      const fxUrn = `urn:bbc:sportsdata:football:tournament:${slug}`;
      const d = encodeURIComponent(isoDate);
      try {
        const fx = await cachedFetch<any>(
          `bbc-fx:${detail.league}:${isoDate}`,
          25_000,
          () =>
            fetchJson(
              `${BBC_CDN_BASE}/sport-data-scores-fixtures?selectedEndDate=${d}&selectedStartDate=${d}&todayDate=${d}&urn=${encodeURIComponent(fxUrn)}`,
              4000
            )
        );
        urn = findMatchingBbcEventUrn(
          fx.data,
          [detail.home.name, detail.home.shortName],
          [detail.away.name, detail.away.shortName],
          detail.date
        );
        bbcUrnCache.set(cacheKey, { urn, checkedAt: Date.now() });
      } catch {
        return null;
      }
    }
    if (!urn || !isValidBbcEventUrn(urn)) return null;
    try {
      const res = await cachedFetch<any>(
        `bbc-lineup:${urn}`,
        1000,
        () => fetchJson(`${BBC_CDN_BASE}/match-lineups?urn=${encodeURIComponent(urn!)}`, 4000),
        forceFresh,
        30_000
      );
      const normalized = normalizeBbcLineups(res.data, detail.home, detail.away);
      return normalized.home || normalized.away ? normalized : null;
    } catch {
      return null;
    }
  }

  async function fetchMatchDetail(league: LeagueSlug, eventId: string, forceFresh = false) {
    const cacheKey = `sum:${league}:${eventId}`;
    const existing = cache.get(cacheKey) as CacheEntry<MatchDetailPayload> | undefined;
    const ttlMs = getAdaptiveMatchTtlMs(existing?.data);

    const res = await cachedFetch<MatchDetailPayload>(
      cacheKey,
      ttlMs,
      async () => {
        const raw = await fetchJson(
          `${ESPN_SITE_BASE}/${encodeURIComponent(league)}/summary?event=${encodeURIComponent(eventId)}`
        );
        const detail = normalizeSummary(raw, LEAGUE_MAP[league], eventId);
        const needsLineups = !hasConfirmedLineups(detail);
        if (needsLineups && (detail.state === 'in' || detail.state === 'post' || isInLineupWindow(detail.date))) {
          const bbcRosters = await resolveBbcLineups(detail, forceFresh);
          if (bbcRosters) {
            detail.rosters = {
              home: bbcRosters.home || detail.rosters.home,
              away: bbcRosters.away || detail.rosters.away,
            };
          }
        }
        return detail;
      },
      forceFresh
    );
    return { ...res.data, stale: res.stale };
  }

  async function fetchWikiSummary(title: string): Promise<any | null> {
    const safeTitle = title.trim().replace(/\s+/g, '_');
    if (!safeTitle) return null;
    try {
      const res = await cachedFetch<any | null>(`wiki-sum:${safeTitle.toLowerCase()}`, 6 * 3600_000, async () => {
        try {
          return await fetchJson(`${WIKI_REST_BASE}/${encodeURIComponent(safeTitle)}`, 4500);
        } catch {
          return null;
        }
      });
      return res.data;
    } catch {
      return null;
    }
  }

  async function fetchWikidataEntity(qid: string): Promise<any | null> {
    if (!/^Q\d+$/.test(qid)) return null;
    try {
      const res = await cachedFetch<any | null>(`wd-ent:${qid}`, 12 * 3600_000, async () => {
        try {
          const j = await fetchJson(`${WIKIDATA_ENTITY_BASE}/${qid}.json`, 4500);
          return j?.entities?.[qid] || null;
        } catch {
          return null;
        }
      });
      return res.data;
    } catch {
      return null;
    }
  }

  async function fetchWikiLabels(qids: string[]): Promise<Record<string, string>> {
    const clean = Array.from(new Set(qids.filter((q) => /^Q\d+$/.test(q)))).slice(0, 28);
    if (clean.length === 0) return {};
    try {
      const res = await cachedFetch<Record<string, string>>(`wd-lbl:${clean.sort().join('|')}`, 24 * 3600_000, async () => {
        const data = await fetchJson(
          `${WIKIDATA_API_BASE}?action=wbgetentities&ids=${encodeURIComponent(clean.join('|'))}&props=labels&languages=en&format=json`,
          4500
        );
        const out: Record<string, string> = {};
        for (const [id, ent] of Object.entries<any>(data?.entities || {})) {
          const lbl = ent?.labels?.en?.value;
          if (typeof lbl === 'string') out[id] = lbl;
        }
        return out;
      });
      return res.data;
    } catch {
      return {};
    }
  }

  async function fetchWikiBatchThumbs(titles: string[]): Promise<{ ok: boolean; thumbs: Map<string, string> }> {
    const thumbs = new Map<string, string>();
    const unique = Array.from(new Set(titles.map((t) => t.trim()).filter(Boolean))).slice(0, 45);
    if (unique.length === 0) return { ok: true, thumbs };
    try {
      const data = await fetchJson(
        `${WIKI_API_BASE}?action=query&titles=${encodeURIComponent(unique.join('|'))}&prop=pageimages&piprop=thumbnail&pithumbsize=200&pilimit=50&redirects=1&format=json`,
        4500
      );
      const normMap = new Map<string, string>();
      for (const n of data?.query?.normalized || []) {
        if (n?.from && n?.to) normMap.set(String(n.from), String(n.to));
      }
      const redirMap = new Map<string, string>();
      for (const r of data?.query?.redirects || []) {
        if (r?.from && r?.to) redirMap.set(String(r.from), String(r.to));
      }
      const byTitle = new Map<string, string>();
      for (const page of Object.values<any>(data?.query?.pages || {})) {
        const thumb = sanitizePortraitUrl(page?.thumbnail?.source);
        if (page?.title && thumb) byTitle.set(String(page.title), thumb);
      }
      for (const orig of unique) {
        let cur = orig;
        for (let i = 0; i < 4; i++) {
          cur = normMap.get(cur) || redirMap.get(cur) || cur;
        }
        const hit = byTitle.get(cur);
        if (hit) thumbs.set(orig, hit);
      }
      return { ok: true, thumbs };
    } catch {
      return { ok: false, thumbs };
    }
  }

  async function fetchBatchedPlayerPhotos(names: string[]): Promise<Record<string, string>> {
    const now = Date.now();
    const result: Record<string, string> = {};
    const missing: string[] = [];
    for (const raw of names.slice(0, 60)) {
      const clean = String(raw || '').trim();
      if (!clean || clean.length < 3 || clean.length > 80) continue;
      const key = normalizePlayerLookupKey(clean);
      const cached = photoCache.get(key);
      if (cached && now - cached.cachedAt < (cached.url ? PHOTO_TTL_MS : PHOTO_MISS_TTL_MS)) {
        if (cached.url) result[clean] = cached.url;
      } else {
        missing.push(clean);
      }
    }
    const stillMissing: string[] = [];
    for (let i = 0; i < missing.length; i += 40) {
      const chunk = missing.slice(i, i + 40);
      const direct = await fetchWikiBatchThumbs(chunk);
      for (const name of chunk) {
        const url = direct.thumbs.get(name) || '';
        if (url) {
          photoCache.set(normalizePlayerLookupKey(name), { url, cachedAt: now });
          result[name] = url;
        } else if (direct.ok) {
          stillMissing.push(name);
        }
      }
    }
    for (let i = 0; i < stillMissing.length; i += 25) {
      const chunk = stillMissing.slice(i, i + 25);
      const dis = await fetchWikiBatchThumbs(chunk.map((n) => `${n} (footballer)`));
      for (const name of chunk) {
        const url = dis.thumbs.get(`${name} (footballer)`) || '';
        if (url) {
          photoCache.set(normalizePlayerLookupKey(name), { url, cachedAt: now });
          result[name] = url;
        } else if (dis.ok) {
          photoCache.set(normalizePlayerLookupKey(name), { url: '', cachedAt: now });
        }
      }
    }
    return result;
  }

  async function fetchBbcFeed(): Promise<NewsArticle[]> {
    try {
      const xml = await fetchText(BBC_SPORT_RSS_URL, 4500);
      return parseBbcRssNews(xml, 60);
    } catch {
      return [];
    }
  }

  async function fetchEspnFeed(slug: LeagueSlug, limit: number, teamId?: string): Promise<NewsArticle[]> {
    try {
      const teamParam = teamId ? `&team=${encodeURIComponent(teamId)}` : '';
      const raw = await fetchJson(`${ESPN_SITE_BASE}/${slug}/news?limit=${limit}${teamParam}`);
      return normalizeEspnNews(raw, LEAGUE_MAP[slug]);
    } catch {
      return [];
    }
  }

  async function fetchTeamProfile(league: LeagueSlug, teamId: string): Promise<TeamProfilePayload> {
    const res = await cachedFetch<TeamProfilePayload>(`team:${league}:${teamId}`, 600_000, async () => {
      const [rosterRes, schedRes, infoRes] = await Promise.allSettled([
        fetchJson(`${ESPN_SITE_BASE}/${encodeURIComponent(league)}/teams/${encodeURIComponent(teamId)}/roster`),
        fetchJson(`${ESPN_SITE_BASE}/${encodeURIComponent(league)}/teams/${encodeURIComponent(teamId)}/schedule`),
        fetchJson(`${ESPN_SITE_BASE}/${encodeURIComponent(league)}/teams/${encodeURIComponent(teamId)}`),
      ]);
      const rawRoster = rosterRes.status === 'fulfilled' ? rosterRes.value : null;
      const rawSchedule = schedRes.status === 'fulfilled' ? schedRes.value : null;
      const rawInfo = infoRes.status === 'fulfilled' ? infoRes.value?.team : null;
      if (!rawRoster && !rawSchedule && !rawInfo) throw new Error('Team data unavailable');
      const profile = normalizeTeamProfile(rawRoster, rawSchedule, LEAGUE_MAP[league], teamId);
      if (rawInfo?.nickname) profile.nickname = String(rawInfo.nickname);
      if (!profile.standingSummary && rawInfo?.standingSummary) profile.standingSummary = String(rawInfo.standingSummary);
      if (!profile.recordSummary && rawInfo?.record?.items?.[0]?.summary) {
        profile.recordSummary = String(rawInfo.record.items[0].summary);
      }
      if (profile.squad.length > 0) {
        const photos = await Promise.race([
          fetchBatchedPlayerPhotos(profile.squad.slice(0, 40).map((p) => p.name)),
          new Promise<Record<string, string>>((r) => window.setTimeout(() => r({}), 1500)),
        ]);
        for (const p of profile.squad) if (photos[p.name]) p.headshot = photos[p.name];
      }
      profile.available = profile.squad.length > 0 || profile.fixtures.length > 0 || Boolean(profile.summary);
      return profile;
    });
    return res.data;
  }

  async function handleApiRequest(url: URL, init?: RequestInit): Promise<Response> {
    const pathname = url.pathname;
    const method = (init?.method || 'GET').toUpperCase();
    const q = url.searchParams;
    const forceFresh = q.get('fresh') === '1';

    if (pathname === '/api/health') {
      try {
        const cfg = await ensureAndroidEngineReady(4_000);
        return jsonResponse({
          ok: true,
          android: true,
          desktop: false,
          engine: 'tauri-ipc-axum',
          mediaBase: cfg.base,
        });
      } catch {
        return jsonResponse({ ok: false, android: true }, 503);
      }
    }

    if (pathname === '/api/admin/cache/clear' && method === 'POST') {
      cache.clear();
      lastGoodLeagueScores.clear();
      bbcUrnCache.clear();
      photoCache.clear();
      breaker.reset();
      cricifyClient.invalidateConfig();
      cricifyConfigStorage.removeItem?.(CRICIFY_DIR_STORAGE_KEY);
      if (isTauriRuntime() || customInvokeFn) {
        await invokeTauri('clear_android_cache').catch(() => {});
        return jsonResponse({ ok: true });
      }
      const cfg = await ensureAndroidEngineReady();
      return rawFetch(`${cfg.base}/api/admin/cache/clear`, { method: 'POST' });
    }

    if (pathname === '/api/leagues') {
      return jsonResponse({ leagues: LEAGUES });
    }

    if (pathname === '/api/streams/live') {
      const cfg = await ensureAndroidEngineReady().catch(() => ({ token: '', base: '' }));
      const payload: LiveStreamsResponse = {
        channels: LIVE_FOOTBALL_CHANNELS.map((ch) => ({
          ...ch,
          streamUrl: qualifyMediaUrl(buildHlsProxyUrl(ch.streamUrl), cfg.base),
        })),
        updatedAt: new Date().toISOString(),
      };
      return jsonResponse(payload);
    }

    if (pathname === '/api/scores') {
      const rawDate = (q.get('date') || '').trim();
      const dateKey = rawDate ? (isValidDateKey(rawDate) ? rawDate : '') : formatDateKey(new Date());
      if (!dateKey) return jsonResponse({ error: 'Invalid date format.' }, 400);
      const rawLeague = (q.get('league') || 'all').trim();
      const targets: LeagueSlug[] =
        !rawLeague || rawLeague === 'all'
          ? LEAGUES.map((l) => l.slug)
          : isValidLeagueSlug(rawLeague)
            ? [rawLeague]
            : [];
      if (targets.length === 0) return jsonResponse({ error: 'Unsupported league.' }, 400);

      const results = await Promise.allSettled(
        targets.map((slug) => fetchLeagueScores(slug, dateKey, forceFresh))
      );
      const matches: MatchListItem[] = [];
      const errors: string[] = [];
      let stale = false;
      results.forEach((r, i) => {
        if (r.status === 'fulfilled') {
          matches.push(...r.value.matches);
          if (r.value.stale) stale = true;
        } else {
          errors.push(targets[i]);
        }
      });
      const order = { in: 0, pre: 1, post: 2 };
      matches.sort((a, b) => {
        const s = order[a.state] - order[b.state];
        if (s !== 0) return s;
        const tA = Date.parse(a.date) || 0;
        const tB = Date.parse(b.date) || 0;
        return a.state === 'post' ? tB - tA : tA - tB;
      });
      const payload: ScoresResponse = {
        date: dateKey,
        league: rawLeague || 'all',
        matches,
        liveCount: matches.filter((m) => m.state === 'in').length,
        updatedAt: new Date().toISOString(),
        stale: stale || undefined,
        leaguesWithErrors: errors.length > 0 ? errors : undefined,
      };
      return jsonResponse(payload);
    }

    const matchVideosParams = matchRouteParams('/api/match/:league/:eventId/videos', pathname);
    if (matchVideosParams) {
      const { league, eventId } = matchVideosParams;
      if (!isValidLeagueSlug(league) || !isValidEventId(eventId)) {
        return jsonResponse({ error: 'Invalid match parameters.' }, 400);
      }
      try {
        const detail = await fetchMatchDetail(league, eventId, forceFresh);
        const ttlMs = detail.state === 'in' ? 6_000 : detail.state === 'post' ? 30_000 : 60_000;
        const teamIds = [detail.home.id, detail.away.id].filter((id) => /^\d+$/.test(id));
        const espnClipsPromise = (async (): Promise<MatchVideoClip[]> => {
          if (teamIds.length === 0) return [];
          const feeds = await Promise.allSettled(
            teamIds.map((tid) =>
              cachedFetch(`espn-media:${league}:${tid}`, ttlMs, () =>
                fetchJson(`${ESPN_SITE_BASE}/${league}/news?team=${encodeURIComponent(tid)}&limit=25`, 4000)
              )
            )
          );
          const allArticles = feeds.flatMap((r) =>
            r.status === 'fulfilled' && Array.isArray(r.value.data?.articles) ? r.value.data.articles : []
          );
          const cands = extractEspnMediaArticlesForMatch(allArticles, eventId, detail.home.id, detail.away.id).slice(0, 6);
          const resolved = await Promise.allSettled(
            cands.map((c) => cachedFetch(`espn-clip:${c.id}`, 300_000, () => fetchJson(c.clipApiUrl, 3500)))
          );
          const out: MatchVideoClip[] = [];
          resolved.forEach((r, idx) => {
            if (r.status === 'fulfilled') {
              const clip = normalizeEspnClipPayload(r.value.data, cands[idx]);
              if (clip) out.push(clip);
            }
          });
          return out;
        })();

        const plClipsPromise = (async (): Promise<MatchVideoClip[]> => {
          if (league !== 'eng.1') return [];
          try {
            const headers = { Origin: 'https://www.premierleague.com', Referer: 'https://www.premierleague.com/' };
            const matchDate = detail.date ? new Date(detail.date) : new Date();
            const seasonYear = matchDate.getUTCMonth() >= 6 ? matchDate.getUTCFullYear() : matchDate.getUTCFullYear() - 1;
            const sdpRaw = await cachedFetch(`pl-sdp:${seasonYear}`, 300_000, async () => {
              const weeks = [14, 15, 16, 17, 18, 19, 20];
              const resWeeks = await Promise.allSettled(
                weeks.map((wk) =>
                  fetchJson(`${PL_SDP_BASE}/competitions/8/seasons/${seasonYear}/matchweeks/${wk}/matches`, 3000, headers)
                )
              );
              return resWeeks.flatMap((r) =>
                r.status === 'fulfilled' && Array.isArray(r.value?.data) ? r.value.data : []
              );
            });
            const sdpMatch = findPlSdpMatch(
              sdpRaw.data,
              detail.home.name,
              detail.home.shortName,
              detail.away.name,
              detail.away.shortName,
              detail.date
            );
            if (!sdpMatch?.matchId) return [];
            const vidRaw = await fetchJson(
              `${PL_CONTENT_VIDEO_URL}?references=${encodeURIComponent(`SDP_FOOTBALL_MATCH:${sdpMatch.matchId}`)}&pageSize=12`,
              4000,
              headers
            );
            const items = Array.isArray(vidRaw?.content) ? vidRaw.content : [];
            return normalizePlPulseLiveVideos(items, sdpMatch, detail.date);
          } catch {
            return [];
          }
        })();

        const dmClipsPromise = (async (): Promise<MatchVideoClip[]> => {
          try {
            const matchMs = Date.parse(detail.date);
            const nowSec = Math.floor(Date.now() / 1000);
            const matchSec = Number.isFinite(matchMs) ? Math.floor(matchMs / 1000) : nowSec;
            const createdAfter = Math.max(0, matchSec - 6 * 3600);
            const createdBefore = Math.min(nowSec + 60, matchSec + 120 * 3600);
            const query = `${detail.home.shortName} ${detail.away.shortName}`.trim();
            if (!query) return [];
            const res = await fetchJson(
              `${DAILYMOTION_API_BASE}?fields=id,title,owner.username,owner.verified,duration,created_time,thumbnail_480_url` +
                `&channel=sport&verified=1&flags=no_live&created_after=${createdAfter}&created_before=${createdBefore}` +
                `&search=${encodeURIComponent(query)}&sort=recent&limit=6`,
              4000
            );
            const list: any[] = Array.isArray(res?.list) ? res.list : [];
            const homeAliases = buildTeamMatchAliases(detail.home.name, detail.home.shortName, detail.home.abbreviation);
            const awayAliases = buildTeamMatchAliases(detail.away.name, detail.away.shortName, detail.away.abbreviation);
            const clips: MatchVideoClip[] = [];
            for (const item of list.slice(0, 4)) {
              const vid = String(item?.id || '').trim();
              if (!/^[a-z0-9]+$/i.test(vid)) continue;
              const meta = await fetchJson(`${DAILYMOTION_META_BASE}/${vid}`, 3000);
              const extracted = extractDailymotionHlsClip(item, meta, detail.date, homeAliases, awayAliases);
              if (extracted) clips.push(extracted);
            }
            return clips;
          } catch {
            return [];
          }
        })();

        const [espnC, plC, dmC] = await Promise.allSettled([espnClipsPromise, plClipsPromise, dmClipsPromise]);
        const cfg = await ensureAndroidEngineReady().catch(() => ({ token: '', base: '' }));
        const videos = qualifyMatchVideosForAndroid(
          mergeAndSortMatchVideos(
            [
              ...(detail.videos || []),
              ...(espnC.status === 'fulfilled' ? espnC.value : []),
              ...(plC.status === 'fulfilled' ? plC.value : []),
              ...(dmC.status === 'fulfilled' ? dmC.value : []),
            ],
            detail.state
          ),
          cfg.base
        );
        const goalHighlights = extractGoalHighlighterMoments(detail, videos);
        const payload: MatchVideosResponse = {
          league,
          eventId,
          videos,
          goalHighlights,
          updatedAt: new Date().toISOString(),
        };
        return jsonResponse(payload);
      } catch {
        return jsonResponse({ error: 'Unable to load match videos.' }, 502);
      }
    }

    const matchParams = matchRouteParams('/api/match/:league/:eventId', pathname);
    if (matchParams) {
      const { league, eventId } = matchParams;
      if (!isValidLeagueSlug(league) || !isValidEventId(eventId)) {
        return jsonResponse({ error: 'Invalid match parameters.' }, 400);
      }
      try {
        const detail = await fetchMatchDetail(league, eventId, forceFresh);
        return jsonResponse(detail);
      } catch {
        return jsonResponse({ error: 'Unable to load match data right now.' }, 502);
      }
    }

    const standParams = matchRouteParams('/api/standings/:league', pathname);
    if (standParams) {
      const { league } = standParams;
      if (!isValidLeagueSlug(league)) return jsonResponse({ error: 'Unsupported league.' }, 400);
      try {
        const res = await cachedFetch<StandingsResponse>(`tbl:${league}`, 180_000, async () => {
          const raw = await fetchJson(`${ESPN_V2_BASE}/${encodeURIComponent(league)}/standings`);
          return normalizeStandings(raw, LEAGUE_MAP[league]);
        });
        return jsonResponse({ ...res.data, stale: res.stale });
      } catch {
        return jsonResponse({ error: 'Unable to load standings.' }, 502);
      }
    }

    const teamParams = matchRouteParams('/api/team/:league/:teamId', pathname);
    if (teamParams) {
      const { league, teamId } = teamParams;
      if (!isValidLeagueSlug(league) || !isValidTeamId(teamId)) {
        return jsonResponse({ error: 'Invalid team parameters.' }, 400);
      }
      try {
        const profile = await fetchTeamProfile(league, teamId);
        return jsonResponse(profile, profile.available === false ? 404 : 200);
      } catch {
        return jsonResponse({ error: 'Club profile unavailable.', available: false }, 404);
      }
    }

    if (pathname === '/api/players/photos' && method === 'POST') {
      try {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const names = Array.isArray(body?.names) ? body.names : [];
        const photos = await fetchBatchedPlayerPhotos(names);
        return jsonResponse({ photos });
      } catch {
        return jsonResponse({ photos: {} });
      }
    }

    const playerParams = matchRouteParams('/api/player/:league/:playerKey', pathname);
    if (playerParams) {
      const { league, playerKey } = playerParams;
      if (!isValidLeagueSlug(league)) return jsonResponse({ error: 'Unsupported league.' }, 400);
      const name = (q.get('name') || '').trim().slice(0, 80);
      const teamId = (q.get('teamId') || '').trim();
      const club = (q.get('club') || '').trim().slice(0, 80);
      let espnId = /^\d{1,10}$/.test(playerKey) ? playerKey : '';
      if (!espnId && isValidTeamId(teamId) && name) {
        try {
          const team = await fetchTeamProfile(league, teamId);
          const hit = team.squad.find((p) => playerMatchesName(p.name, name) || playerMatchesName(p.shortName, name));
          if (hit && /^\d{1,10}$/.test(hit.id)) espnId = hit.id;
        } catch {
          // continue without espnId
        }
      }
      const cacheKey = espnId ? `ply:espn:${espnId}` : `ply:name:${league}:${normalizePlayerLookupKey(name)}`;
      try {
        const res = await cachedFetch<PlayerProfilePayload>(cacheKey, 20 * 60_000, async () => {
          const [bioRes, ovRes, stRes, glRes] = espnId
            ? await Promise.allSettled([
                fetchJson(`${ESPN_WEB_BASE}/athletes/${encodeURIComponent(espnId)}`),
                fetchJson(`${ESPN_WEB_BASE}/athletes/${encodeURIComponent(espnId)}/overview`),
                fetchJson(`${ESPN_WEB_BASE}/athletes/${encodeURIComponent(espnId)}/stats`),
                fetchJson(`${ESPN_WEB_BASE}/athletes/${encodeURIComponent(espnId)}/gamelog`),
              ])
            : [
                { status: 'rejected' as const, reason: null },
                { status: 'rejected' as const, reason: null },
                { status: 'rejected' as const, reason: null },
                { status: 'rejected' as const, reason: null },
              ];
          const ath = bioRes.status === 'fulfilled' ? bioRes.value?.athlete : null;
          const fullName = String(ath?.displayName || ath?.fullName || name).trim();
          let headshot = sanitizePortraitUrl(ath?.headshot?.href);
          let bio: string | undefined;
          let description: string | undefined;
          let careerClubs: PlayerCareerClub[] = [];
          if (fullName) {
            let wikiSum = await fetchWikiSummary(fullName);
            const isFb = (s: any) => Boolean(s?.extract) && /footballer|soccer|midfielder|defender|forward|striker|goalkeeper|winger/i.test(`${s.description || ''} ${s.extract || ''}`);
            if (!isFb(wikiSum)) {
              const alt = await fetchWikiSummary(`${fullName} (footballer)`);
              wikiSum = isFb(alt) ? alt : null;
            }
            if (wikiSum) {
              if (!headshot) headshot = sanitizePortraitUrl(wikiSum?.thumbnail?.source || wikiSum?.originalimage?.source);
              if (wikiSum.description) description = String(wikiSum.description);
              if (wikiSum.extract) bio = String(wikiSum.extract).split(/(?<=\.)\s+/).slice(0, 2).join(' ');
              const qid = typeof wikiSum.wikibase_item === 'string' ? wikiSum.wikibase_item : '';
              if (qid) {
                const ent = await fetchWikidataEntity(qid);
                const p54: any[] = Array.isArray(ent?.claims?.P54) ? ent.claims.P54 : [];
                if (p54.length > 0) {
                  const labels = await fetchWikiLabels(p54.map((c) => c?.mainsnak?.datavalue?.value?.id).filter(Boolean));
                  careerClubs = parseWikidataCareerClubs(p54, labels);
                }
              }
            }
          }
          const seasonSplits = parseEspnAthleteSplits(ovRes.status === 'fulfilled' ? ovRes.value : null);
          const careerSeasons = parseEspnAthleteCareerSeasons(stRes.status === 'fulfilled' ? stRes.value : null);
          const recentGames = parseEspnAthleteGameLog(glRes.status === 'fulfilled' ? glRes.value : null);
          return {
            id: espnId || playerKey,
            league,
            name: fullName || 'Unknown player',
            shortName: String(ath?.shortName || fullName || 'Player'),
            jersey: String(ath?.jersey ?? ''),
            position: String(ath?.position?.displayName || ath?.position?.name || ''),
            teamId: ath?.team?.id ? String(ath.team.id) : teamId || undefined,
            teamName: ath?.team?.displayName ? String(ath.team.displayName) : club || undefined,
            teamLogo: sanitizePortraitUrl(ath?.team?.logos?.[0]?.href || '') || undefined,
            headshot: headshot || undefined,
            description,
            bio,
            age: typeof ath?.age === 'number' ? ath.age : undefined,
            dob: typeof ath?.displayDOB === 'string' ? ath.displayDOB : undefined,
            height: typeof ath?.displayHeight === 'string' ? ath.displayHeight : undefined,
            weight: typeof ath?.displayWeight === 'string' ? ath.displayWeight : undefined,
            nationality: typeof ath?.citizenship === 'string' ? ath.citizenship : undefined,
            seasonSplits,
            careerSeasons,
            careerClubs,
            recentGames,
            available: Boolean(ath || bio || seasonSplits.length || careerSeasons.length || careerClubs.length || recentGames.length),
            updatedAt: new Date().toISOString(),
          };
        });
        return jsonResponse(res.data, res.data.available ? 200 : 404);
      } catch {
        return jsonResponse({ error: 'Player profile unavailable.', available: false }, 404);
      }
    }

    if (pathname === '/api/news/categories') {
      try {
        const res = await cachedFetch<NewsCategoriesResponse>(
          'news:categories',
          35_000,
          async () => {
            const [bbc, leagueRes, clubRes] = await Promise.all([
              fetchBbcFeed(),
              Promise.allSettled(LEAGUES.map(async (lg) => ({ league: lg, articles: await fetchEspnFeed(lg.slug, 20) }))),
              Promise.allSettled(ALL_NEWS_CLUBS.map(async (club) => ({ club, articles: await fetchEspnFeed(club.league, 12, club.id) }))),
            ]);
            const clubMap = new Map<string, NewsArticle[]>();
            for (const r of clubRes) {
              if (r.status === 'fulfilled') clubMap.set(`${r.value.club.league}:${r.value.club.id}`, r.value.articles);
            }
            const pick = (arr: NewsArticle[]) => arr.find((a) => Boolean(a.image)) || arr[0] || null;
            const buildClub = (club: (typeof ALL_NEWS_CLUBS)[number]): NewsCategoryHighlight => {
              const merged = mergeAndDedupeNews([clubMap.get(`${club.league}:${club.id}`) || [], bbc.filter((a) => articleMatchesClub(a, club))], 30);
              return {
                key: `team:${club.league}:${club.id}`,
                kind: 'team',
                id: club.id,
                name: club.name,
                shortName: club.shortName,
                league: club.league,
                logoUrl: club.logoUrl,
                group: club.group === 'top6' ? 'top6' : 'more',
                latest: pick(merged),
                count: merged.length,
              };
            };
            const competitions: NewsCategoryHighlight[] = [];
            for (const r of leagueRes) {
              if (r.status !== 'fulfilled') continue;
              const lists = [r.value.articles];
              if (r.value.league.slug === 'eng.1' && bbc.length) lists.push(bbc.slice(0, 20));
              const merged = mergeAndDedupeNews(lists, 40);
              competitions.push({
                key: `league:${r.value.league.slug}`,
                kind: 'league',
                id: r.value.league.slug,
                name: r.value.league.name,
                shortName: r.value.league.shortName,
                league: r.value.league.slug,
                logoUrl: r.value.league.logoUrl,
                group: 'competitions',
                latest: pick(merged),
                count: merged.length,
              });
            }
            return {
              top6: NEWS_TOP6_CLUBS.map(buildClub),
              competitions,
              more: [
                ...NEWS_MORE_CLUBS.map(buildClub),
                {
                  key: 'bbc',
                  kind: 'bbc',
                  id: 'bbc',
                  name: 'BBC Sport Football',
                  shortName: 'BBC Sport',
                  group: 'more',
                  latest: pick(bbc),
                  count: bbc.length,
                },
              ],
              updatedAt: new Date().toISOString(),
            };
          },
          forceFresh
        );
        return jsonResponse({ ...res.data, stale: res.stale || undefined });
      } catch {
        return jsonResponse({ error: 'Unable to load news categories.' }, 502);
      }
    }

    if (pathname === '/api/news') {
      const rawLeague = (q.get('league') || 'all').trim();
      const rawTeam = (q.get('team') || '').trim();
      const rawLimit = Number(q.get('limit'));
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(120, Math.floor(rawLimit))) : 90;
      const cacheKey = rawTeam ? `news:team:${rawLeague}:${rawTeam}` : `news:${rawLeague}`;
      try {
        const res = await cachedFetch<NewsResponse>(
          cacheKey,
          25_000,
          async () => {
            const lists: NewsArticle[][] = [];
            const sources = new Set<NewsSource>();
            if (rawTeam && isValidLeagueSlug(rawLeague)) {
              const club = ALL_NEWS_CLUBS.find((c) => c.id === rawTeam && c.league === rawLeague) || null;
              const [eRes, bRes] = await Promise.allSettled([fetchEspnFeed(rawLeague, 45, rawTeam), club ? fetchBbcFeed() : Promise.resolve([])]);
              if (eRes.status === 'fulfilled' && eRes.value.length) { lists.push(eRes.value); sources.add('ESPN'); }
              if (club && bRes.status === 'fulfilled' && bRes.value.length) {
                const matched = bRes.value.filter((a) => articleMatchesClub(a, club));
                if (matched.length) { lists.push(matched); sources.add('BBC Sport'); }
              }
              const articles = mergeAndDedupeNews(lists, 60);
              return { league: rawLeague, teamId: rawTeam, teamName: club?.name, articles, total: articles.length, sources: Array.from(sources), updatedAt: new Date().toISOString() };
            }
            if (rawLeague === 'bbc') {
              const bbc = await fetchBbcFeed();
              if (bbc.length) { lists.push(bbc); sources.add('BBC Sport'); }
            } else if (rawLeague === 'all') {
              const [bbc, ...espns] = await Promise.allSettled([fetchBbcFeed(), ...LEAGUES.map((l) => fetchEspnFeed(l.slug, 35))]);
              if (bbc.status === 'fulfilled' && bbc.value.length) { lists.push(bbc.value); sources.add('BBC Sport'); }
              for (const r of espns) if (r.status === 'fulfilled' && r.value.length) { lists.push(r.value); sources.add('ESPN'); }
            } else if (isValidLeagueSlug(rawLeague)) {
              const [eRes, bRes] = await Promise.allSettled([fetchEspnFeed(rawLeague, 50), rawLeague === 'eng.1' ? fetchBbcFeed() : Promise.resolve([])]);
              if (eRes.status === 'fulfilled' && eRes.value.length) { lists.push(eRes.value); sources.add('ESPN'); }
              if (rawLeague === 'eng.1' && bRes.status === 'fulfilled' && bRes.value.length) { lists.push(bRes.value.slice(0, 25)); sources.add('BBC Sport'); }
            }
            const articles = mergeAndDedupeNews(lists, 120);
            return { league: rawLeague as 'all' | 'bbc' | LeagueSlug, articles, total: articles.length, sources: Array.from(sources), updatedAt: new Date().toISOString() };
          },
          forceFresh
        );
        return jsonResponse({ ...res.data, articles: res.data.articles.slice(0, limit), total: res.data.articles.length, stale: res.stale || undefined });
      } catch {
        return jsonResponse({ error: 'Unable to load news feed.' }, 502);
      }
    }

    // --- Cricify Live TV & Event routes ---
    if (pathname === '/api/cricify/bootstrap') {
      try { return jsonResponse(await cricifyClient.bootstrap(forceFresh)); }
      catch { return jsonResponse({ error: 'Unable to bootstrap Cricify.' }, 502); }
    }
    if (pathname === '/api/cricify/app') {
      try { return jsonResponse(await cricifyClient.getAppData(forceFresh)); }
      catch { return jsonResponse({ error: 'Unable to load Cricify app metadata.' }, 502); }
    }
    if (pathname === '/api/cricify/categories') {
      try {
        const categories = await cricifyClient.getCategories(forceFresh);
        if (categories.length > 0) persistCricifyDirSnapshot({ cats: categories });
        return jsonResponse({
          categories,
          rawCategories: categories,
          total: categories.length,
          updatedAt: new Date().toISOString(),
        });
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to load Cricify categories.' },
          502
        );
      }
    }
    if (pathname === '/api/cricify/events') {
      try {
        const cat = (q.get('cat') || '').trim() || undefined;
        const [evCatsRes, evRes] = await Promise.allSettled([
          cricifyClient.getEventCategories(forceFresh),
          cricifyClient.getLiveEvents(cat, forceFresh),
        ]);
        if (evCatsRes.status === 'rejected' && evRes.status === 'rejected') {
          throw evRes.reason || evCatsRes.reason;
        }
        const eventCats = evCatsRes.status === 'fulfilled' ? evCatsRes.value : [];
        const events = evRes.status === 'fulfilled' ? evRes.value : [];
        if (eventCats.length > 0 || (!cat && events.length > 0)) {
          persistCricifyDirSnapshot({
            eventCats: eventCats.length > 0 ? eventCats : undefined,
            liveEvents: !cat && events.length > 0 ? events : undefined,
          });
        }
        return jsonResponse({ eventCats, events, total: events.length, updatedAt: new Date().toISOString() });
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to load Cricify events.' },
          502
        );
      }
    }
    if (pathname === '/api/cricify/channels') {
      try {
        const cat = (q.get('cat') || 'sports').trim() || 'sports';
        const channels = await cricifyClient.getChannelsByCategory(cat, forceFresh);
        if (channels.length > 0) {
          persistCricifyDirSnapshot({ channels: { [cat.toLowerCase().replace(/\s+/g, '-')]: channels } });
        }
        return jsonResponse({ category: cat, channels, total: channels.length, updatedAt: new Date().toISOString() });
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to load Cricify channels.' },
          502
        );
      }
    }
    const chParams = matchRouteParams('/api/cricify/channel/:slug', pathname);
    if (chParams) {
      const slug = chParams.slug.trim();
      if (!isValidCricifySlug(slug)) return jsonResponse({ error: 'Invalid slug.' }, 400);
      try {
        const cfg = await ensureAndroidEngineReady().catch(() => ({ token: '', base: '' }));
        const detail = await cricifyClient.getChannelDetail(slug, forceFresh);
        const streamHints = detail.streamUrls.map((s) => {
          const { url: cleanUrl, headers } = parseStreamPipeHeaders(s.link, s.headers);
          const { drm } = resolveDrmConfig({ link: s.link, api: s.api, type: s.type, drmType: s.drmType, drmLicense: s.drmLicense });
          return {
            title: s.title,
            cleanUrl,
            drm,
            proxyUrl: qualifyMediaUrl(
              buildCricifyProxyUrl({ url: cleanUrl, headers, tokenApi: s.type === 4 && s.api ? s.api : undefined }),
              cfg.base
            ),
          };
        });
        return jsonResponse({ ...detail, streamHints, updatedAt: new Date().toISOString() });
      } catch { return jsonResponse({ error: 'Unable to load channel.' }, 502); }
    }
    if (pathname === '/api/cricify/playlist') {
      const catId = (q.get('catId') || '').trim();
      const path = (q.get('path') || '').trim();
      const fallback = (q.get('fallback') || '').trim();
      if (!catId && !path) return jsonResponse({ error: 'Provide catId or path.' }, 400);
      try {
        const playlist = await cricifyClient.getPlaylistItems(
          { catId: catId || undefined, path: path || undefined, fallbackPath: fallback || undefined },
          forceFresh
        );
        return jsonResponse({ ...playlist, total: playlist.items.length, updatedAt: new Date().toISOString() });
      } catch { return jsonResponse({ error: 'Unable to load playlist.' }, 502); }
    }
    if (pathname === '/api/cricify/match') {
      const homeName = (q.get('home') || '').trim();
      const awayName = (q.get('away') || '').trim();
      const broadcasts = (q.get('broadcasts') || '').split('||').map((s) => s.trim()).filter(Boolean);
      try {
        const [evRes, spRes, catRes] = await Promise.allSettled([
          cricifyClient.getLiveEvents(undefined, forceFresh),
          cricifyClient.getChannelsByCategory('sports', forceFresh),
          cricifyClient.getCategories(forceFresh),
        ]);
        const events = evRes.status === 'fulfilled' ? evRes.value : [];
        const sports = spRes.status === 'fulfilled' ? spRes.value : [];
        const cats = catRes.status === 'fulfilled' ? catRes.value : [];
        const matchedRaw = homeName && awayName ? matchCricifyEvents(events, {
          homeName,
          homeShort: (q.get('homeShort') || '').trim(),
          awayName,
          awayShort: (q.get('awayShort') || '').trim(),
          league: (q.get('league') || '').trim(),
          leagueName: (q.get('leagueName') || '').trim(),
          broadcasts,
          date: (q.get('date') || '').trim() || undefined,
        }) : [];
        const matchedEvents = await Promise.all(
          matchedRaw.slice(0, 4).map(async (ev) => {
            if (ev.links.length > 0 || !ev.slug || !isValidCricifySlug(ev.slug)) return ev;
            try { return { ...ev, links: (await cricifyClient.getChannelDetail(ev.slug, forceFresh)).streamUrls }; }
            catch { return ev; }
          })
        );
        const { matchedChannels, orderedChannels } = matchCricifyChannels(sports, {
          homeName,
          homeShort: (q.get('homeShort') || '').trim(),
          awayName,
          awayShort: (q.get('awayShort') || '').trim(),
          league: (q.get('league') || '').trim(),
          leagueName: (q.get('leagueName') || '').trim(),
          broadcasts,
        });
        return jsonResponse({
          matchedEvents,
          footballEvents: events.filter((e) => e.eventCat.toLowerCase() === 'football').slice(0, 24),
          matchedChannels,
          tvChannels: orderedChannels,
          vodCategories: selectCricifyVodCategories(cats),
          updatedAt: new Date().toISOString(),
        });
      } catch { return jsonResponse({ error: 'Unable to load match streams.' }, 502); }
    }
    if (pathname === '/api/cricify/resolve') {
      try {
        const body = method === 'POST' && init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : Object.fromEntries(q.entries());
        const rawLink = String(body?.link ?? body?.url ?? '').trim();
        if (!rawLink) return jsonResponse({ error: 'Missing stream link.' }, 400);
        const parsedHeaders =
          body?.headers && typeof body.headers === 'object' && !Array.isArray(body.headers)
            ? Object.fromEntries(Object.entries(body.headers as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]))
            : typeof body?.h === 'string'
              ? decodeHeaderBlob(body.h)
              : undefined;
        const cfg = await ensureAndroidEngineReady().catch(() => ({ token: '', base: '' }));
        const resolved = await cricifyClient.resolveStream({
          link: rawLink,
          api: typeof body?.api === 'string' ? body.api.trim() : null,
          type: typeof body?.type === 'number' || typeof body?.type === 'string' ? body.type : 0,
          title: typeof body?.title === 'string' ? body.title : null,
          headers: parsedHeaders ?? null,
          drmType: typeof body?.drmType === 'string' ? body.drmType : null,
          drmLicense: typeof body?.drmLicense === 'string' ? body.drmLicense : null,
          geo: typeof body?.geo === 'string' ? body.geo : null,
        });
        return jsonResponse({
          ...resolved,
          proxyUrl: qualifyMediaUrl(resolved.proxyUrl, cfg.base),
        });
      } catch {
        return jsonResponse({ error: 'Unable to resolve Cricify stream.' }, 502);
      }
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      const rawUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const parsed = new URL(rawUrl, window.location.origin);
      if (parsed.origin === window.location.origin && shouldInterceptApiPath(parsed.pathname)) {
        return await handleApiRequest(parsed, init);
      }
    } catch {
      // fall through to native fetch
    }
    return rawFetch(input, init);
  };

  return true;
}
