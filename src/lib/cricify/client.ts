import {
  CRICIFY_ACCESS_HEADER,
  unwrapDrakeResponse,
  utcAccessToken,
} from './crypto.ts';
import {
  CricifyConfigManager,
  DEFAULT_CRICIFY_USER_AGENT,
  type CricifyConfigStorage,
} from './config.ts';
import {
  parsePlaylist,
  parseStreamPipeHeaders,
  slugifyCategoryTitle,
} from './parser.ts';
import {
  PlaylistTokenManager,
  resolveCricifyStream,
} from './resolver.ts';
import { safeFetch, type LookupAllFn } from './ssrf.ts';
import type {
  CricifyAppConfig,
  CricifyBootstrapData,
  CricifyCategory,
  CricifyChannelDetail,
  CricifyChannelSummary,
  CricifyEvent,
  CricifyEventCategory,
  CricifyPlaylistResult,
  CricifyResolveInput,
  CricifyResolvedStream,
  CricifyStreamItem,
} from './types.ts';

const PLAYLIST_DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; rv:78.0) Gecko/20100101 Firefox/78.0';

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,120}$/i;

export function isValidCricifySlug(slug: string): boolean {
  return SLUG_RE.test((slug || '').trim());
}

export function cleanImageUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (lower === 'null' || lower === 'undefined' || lower === 'none' || lower === 'n/a') {
    return '';
  }
  return trimmed;
}

function looksLikeHtmlOrChallenge(body: string, contentType: string): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) {
    return true;
  }
  const head = body.trimStart().slice(0, 256).toLowerCase();
  if (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<head') ||
    head.startsWith('<script') ||
    head.includes('just a moment...') ||
    head.includes('cf-browser-verification')
  ) {
    return true;
  }
  return false;
}

interface CacheRecord<T> {
  value: T;
  expiresAt: number;
}

export interface CricifyClientOptions {
  countryCode?: string;
  configTtlMs?: number;
  fallbackTtlMs?: number;
  fallbackBaseUrls?: string[];
  dataTtlMs?: number;
  fetchFn?: typeof fetch;
  lookupFn?: LookupAllFn;
  storage?: CricifyConfigStorage;
  storageKey?: string;
  onCacheWrite?: (key: string, value: unknown) => void;
}

function normalizeStreamItem(raw: Record<string, unknown>): CricifyStreamItem {
  const rawHeaders =
    raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)
      ? (raw.headers as Record<string, unknown>)
      : {};
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (typeof v === 'string' && v.length > 0) {
      headers[k] = v;
    }
  }

  return {
    title: String(raw.title ?? raw.name ?? 'Stream').trim() || 'Stream',
    link: String(raw.link ?? raw.url ?? '').trim(),
    api: typeof raw.api === 'string' && raw.api.trim() ? raw.api.trim() : null,
    type: Number(raw.type ?? 0) || 0,
    headers,
    drmType:
      typeof raw.drmType === 'string' && raw.drmType.trim()
        ? raw.drmType.trim()
        : null,
    drmLicense:
      typeof raw.drmLicense === 'string' && raw.drmLicense.trim()
        ? raw.drmLicense.trim()
        : null,
    geo: typeof raw.geo === 'string' && raw.geo.trim() ? raw.geo.trim() : null,
  };
}

export class CricifyClient {
  private readonly configManager: CricifyConfigManager;
  private readonly tokenManager: PlaylistTokenManager;
  private readonly dataTtlMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly lookupFn?: LookupAllFn;
  private readonly cache = new Map<string, CacheRecord<unknown>>();
  private readonly lastGood = new Map<string, unknown>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly onCacheWrite?: (key: string, value: unknown) => void;

  constructor(options: CricifyClientOptions = {}) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.lookupFn = options.lookupFn;
    this.dataTtlMs = options.dataTtlMs ?? 60_000;
    this.onCacheWrite = options.onCacheWrite;
    this.configManager = new CricifyConfigManager({
      countryCode: options.countryCode,
      ttlMs: options.configTtlMs,
      fallbackTtlMs: options.fallbackTtlMs,
      fallbackBaseUrls: options.fallbackBaseUrls,
      fetchFn: this.fetchFn,
      lookupFn: this.lookupFn,
      storage: options.storage,
      storageKey: options.storageKey,
    });
    this.tokenManager = new PlaylistTokenManager({
      fetchFn: this.fetchFn,
      lookupFn: this.lookupFn,
    });
  }

  getTokenManager(): PlaylistTokenManager {
    return this.tokenManager;
  }

  invalidateConfig(): void {
    this.configManager.invalidate();
  }

  hydrateLastGood(key: string, value: unknown): void {
    if (value !== undefined && value !== null) {
      this.lastGood.set(key, value);
    }
  }

  getLastGood<T>(key: string): T | undefined {
    return this.lastGood.get(key) as T | undefined;
  }

  async bootstrap(force = false): Promise<CricifyBootstrapData> {
    return this.configManager.getBootstrapData(force);
  }

  private async cachedLoad<T>(
    key: string,
    ttlMs: number,
    force: boolean,
    loader: () => Promise<T>
  ): Promise<T> {
    const now = Date.now();
    const hit = this.cache.get(key) as CacheRecord<T> | undefined;
    if (!force && hit && now < hit.expiresAt) {
      return hit.value;
    }
    if (!force) {
      const pending = this.inflight.get(key) as Promise<T> | undefined;
      if (pending) return pending;
    }
    const p = loader()
      .then((value) => {
        const hasUsableData = Array.isArray(value)
          ? value.length > 0 || !this.lastGood.has(key)
          : true;
        if (hasUsableData) {
          this.cache.set(key, { value, expiresAt: Date.now() + ttlMs });
          this.lastGood.set(key, value);
          try {
            this.onCacheWrite?.(key, value);
          } catch {
            // never let persistence errors break live fetches
          }
        }
        return value;
      })
      .catch((err) => {
        // Stale-while-revalidate backup so transient mobile blips never blank the UI
        const backup = this.lastGood.get(key) as T | undefined;
        if (backup !== undefined) {
          return backup;
        }
        throw err;
      })
      .finally(() => {
        this.inflight.delete(key);
      });
    this.inflight.set(key, p);
    return p;
  }

  private async fetchDrakeEndpoint<T>(
    relativePath: string,
    useSecondary = false
  ): Promise<T> {
    const cleanRel = relativePath.replace(/^\/+/, '');
    const attemptedBases = new Set<string>();
    let lastError: unknown;

    const tryBase = async (base: string, userAgent: string): Promise<T> => {
      const targetUrl = `${base}/${cleanRel}`;
      let attemptErr: unknown;

      for (let attempt = 0; attempt <= 1; attempt++) {
        try {
          const res = await safeFetch(targetUrl, {
            timeoutMs: 12_000,
            fetchFn: this.fetchFn,
            lookupFn: this.lookupFn,
            headers: {
              'User-Agent': userAgent || DEFAULT_CRICIFY_USER_AGENT,
              Accept: 'application/json, text/plain, */*',
            },
          });

          if (!res.ok) {
            attemptErr = new Error(`Cricify API HTTP ${res.status} for ${cleanRel}`);
            if ((res.status === 429 || res.status >= 500) && attempt === 0) {
              await new Promise((r) => setTimeout(r, 250));
              continue;
            }
            throw attemptErr;
          }

          const ct = res.headers?.get?.('content-type') || '';
          const rawBody = await res.text();
          if (!rawBody || !rawBody.trim()) {
            throw new Error(`Cricify API returned empty body for ${cleanRel}`);
          }
          if (looksLikeHtmlOrChallenge(rawBody, ct)) {
            throw new Error(`Cricify API returned HTML/challenge page from ${base}`);
          }

          const unwrapped = unwrapDrakeResponse<T>(rawBody);
          this.configManager.recordWorkingBase(base);
          return unwrapped;
        } catch (err) {
          attemptErr = err;
          if (attempt === 0) {
            const msg = err instanceof Error ? err.message : '';
            const isNonRetryableContent =
              msg.includes('HTML/challenge') ||
              msg.includes('decrypt') ||
              msg.includes('HTTP 404');
            if (!isNonRetryableContent) {
              await new Promise((r) => setTimeout(r, 250));
              continue;
            }
          }
          throw err;
        }
      }

      throw attemptErr instanceof Error
        ? attemptErr
        : new Error(`Cricify API failed for ${cleanRel}`);
    };

    const runAcrossBases = async (forceRefreshConfig: boolean): Promise<T> => {
      const cfg = await this.configManager.getConfig(forceRefreshConfig);
      const candidates = this.configManager.getCandidateBases(cfg);
      const ordered =
        useSecondary && cfg.cricApi1
          ? [cfg.cricApi1, ...candidates.filter((b) => b !== cfg.cricApi1)]
          : candidates;

      for (const base of ordered) {
        if (attemptedBases.has(base)) continue;
        attemptedBases.add(base);
        try {
          return await tryBase(base, cfg.userAgent || DEFAULT_CRICIFY_USER_AGENT);
        } catch (err) {
          lastError = err;
        }
      }

      throw lastError instanceof Error
        ? lastError
        : new Error(`All Cricify API hosts failed for ${cleanRel}`);
    };

    try {
      return await runAcrossBases(false);
    } catch (firstErr) {
      lastError = firstErr;
      // Domain may have rotated — force-rebootstrap Firebase RC once and retry any new bases
      try {
        return await runAcrossBases(true);
      } catch {
        throw lastError instanceof Error
          ? lastError
          : new Error(`Cricify API failed for ${cleanRel}`);
      }
    }
  }

  async getAppData(force = false): Promise<CricifyAppConfig> {
    return this.cachedLoad('app_new', this.dataTtlMs, force, async () => {
      const raw = await this.fetchDrakeEndpoint<Record<string, unknown>>(
        'app_new.txt'
      );
      return {
        version: typeof raw.version === 'number' ? raw.version : undefined,
        cu: typeof raw.cu === 'string' ? raw.cu : undefined,
        fu: typeof raw.fu === 'string' ? raw.fu : undefined,
        watermark: typeof raw.watermark === 'string' ? raw.watermark : undefined,
        website: typeof raw.website === 'string' ? raw.website : undefined,
        telegram: typeof raw.telegram === 'string' ? raw.telegram : undefined,
        alert:
          raw.alert && typeof raw.alert === 'object'
            ? (raw.alert as CricifyAppConfig['alert'])
            : null,
        sponsor:
          raw.sponsor && typeof raw.sponsor === 'object'
            ? (raw.sponsor as CricifyAppConfig['sponsor'])
            : null,
        raw,
      };
    });
  }

  async getCategories(force = false): Promise<CricifyCategory[]> {
    return this.cachedLoad('cats', this.dataTtlMs, force, async () => {
      const rawList = await this.fetchDrakeEndpoint<Array<Record<string, unknown>>>(
        'cats.txt'
      );
      if (!Array.isArray(rawList)) return [];

      return rawList.map((item, idx) => {
        const title = String(item.title ?? `Category ${idx + 1}`).trim();
        const slug = slugifyCategoryTitle(title) || `category-${idx + 1}`;
        const rawCatLink =
          typeof item.catLink === 'string' ? item.catLink.trim() : '';
        const rawCatLinkHeaders =
          typeof item.catLinkHeaders === 'string'
            ? item.catLinkHeaders.trim()
            : '';

        const catLink = /^https?:\/\//i.test(rawCatLink) ? rawCatLink : null;
        const catLinkHeaders = /^https?:\/\//i.test(rawCatLinkHeaders)
          ? rawCatLinkHeaders
          : null;
        const hasPlaylist = Boolean(catLink || catLinkHeaders);

        return {
          id: String(item.id ?? item._id ?? idx + 1),
          title,
          slug,
          image: cleanImageUrl(item.image ?? item.logo),
          catLink,
          catLinkHeaders,
          hasPlaylist,
          isEncrypted: Boolean(item.isEncrypted),
          playlistPath: catLinkHeaders || catLink,
          playlistFallbackPath:
            catLinkHeaders && catLink && catLinkHeaders !== catLink
              ? catLink
              : null,
          channelEndpoint: `categories/${slug}.txt`,
        };
      });
    });
  }

  async getEventCategories(force = false): Promise<CricifyEventCategory[]> {
    return this.cachedLoad('eventCats', this.dataTtlMs, force, async () => {
      const rawList = await this.fetchDrakeEndpoint<Array<Record<string, unknown>>>(
        'eventCats.txt'
      );
      if (!Array.isArray(rawList)) return [];

      return rawList.map((item, idx) => {
        const title = String(item.title ?? item.name ?? `Cat ${idx + 1}`).trim();
        const img = cleanImageUrl(item.image ?? item.logo);
        return {
          id: String(item.id ?? item._id ?? idx + 1),
          title,
          slug: slugifyCategoryTitle(title),
          image: img || undefined,
        };
      });
    });
  }

  async getLiveEvents(
    categoryFilter?: string,
    force = false
  ): Promise<CricifyEvent[]> {
    const all = await this.cachedLoad(
      'live_events',
      30_000,
      force,
      async () => {
        const rawList = await this.fetchDrakeEndpoint<
          Array<Record<string, unknown>>
        >('categories/live-events.txt');
        if (!Array.isArray(rawList)) return [];

        return rawList.map((ev, idx) => {
          const rawLinks = Array.isArray(ev.links)
            ? ev.links
            : Array.isArray(ev.streamUrls)
              ? ev.streamUrls
              : [];
          const infoObj =
            ev.eventInfo && typeof ev.eventInfo === 'object' && !Array.isArray(ev.eventInfo)
              ? (ev.eventInfo as Record<string, unknown>)
              : null;
          const rawFormats = Array.isArray(ev.formats) ? ev.formats : [];
          const formats = rawFormats
            .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
            .map((f) => ({
              title: String(f.title ?? 'Stream').trim() || 'Stream',
              webLink: typeof f.webLink === 'string' && f.webLink.trim() ? f.webLink.trim() : undefined,
              geo: typeof f.geo === 'string' && f.geo.trim() ? f.geo.trim() : null,
            }));

          const eventCat = String(infoObj?.eventCat ?? ev.eventCat ?? ev.cat ?? 'All').trim();
          const eventType = String(infoObj?.eventType ?? ev.eventType ?? '').trim();
          const eventInfoStr =
            typeof ev.eventInfo === 'string'
              ? ev.eventInfo.trim()
              : [eventCat, eventType].filter(Boolean).join(' · ');

          return {
            id: String(ev.id ?? ev._id ?? `ev-${idx}`),
            slug: typeof ev.slug === 'string' && ev.slug.trim() ? ev.slug.trim() : undefined,
            title: String(ev.title ?? '').trim(),
            eventLogo: cleanImageUrl(infoObj?.eventLogo ?? ev.eventLogo ?? ev.image ?? ev.logo),
            eventInfo: eventInfoStr,
            eventType,
            eventCat,
            teamAName: String(infoObj?.teamA ?? ev.teamAName ?? '').trim(),
            teamALogo: cleanImageUrl(infoObj?.teamAFlag ?? ev.teamALogo),
            teamBName: String(infoObj?.teamB ?? ev.teamBName ?? '').trim(),
            teamBLogo: cleanImageUrl(infoObj?.teamBFlag ?? ev.teamBLogo),
            startTime: String(infoObj?.startTime ?? ev.startTime ?? '').trim(),
            endTime: String(infoObj?.endTime ?? ev.endTime ?? '').trim(),
            priority: Number(infoObj?.isHot ?? ev.priority ?? 0) || 0,
            geo: typeof ev.geo === 'string' && ev.geo.trim() ? ev.geo.trim() : null,
            formats: formats.length > 0 ? formats : undefined,
            links: rawLinks.map((lnk) =>
              normalizeStreamItem((lnk ?? {}) as Record<string, unknown>)
            ),
          };
        });
      }
    );

    const filter = (categoryFilter || '').trim().toLowerCase();
    if (!filter || filter === 'all') return all;

    return all.filter(
      (ev) =>
        ev.eventCat.toLowerCase() === filter ||
        ev.eventType.toLowerCase() === filter ||
        slugifyCategoryTitle(ev.eventCat) === filter
    );
  }

  async getChannelsByCategory(
    categorySlugOrTitle = 'sports',
    force = false
  ): Promise<CricifyChannelSummary[]> {
    const slug = slugifyCategoryTitle(categorySlugOrTitle || 'sports');
    if (!isValidCricifySlug(slug)) {
      throw new Error('Invalid Cricify category slug.');
    }

    return this.cachedLoad(
      `cat_channels:${slug}`,
      this.dataTtlMs,
      force,
      async () => {
        const rawList = await this.fetchDrakeEndpoint<
          Array<Record<string, unknown>>
        >(`categories/${slug}.txt`);
        if (!Array.isArray(rawList)) return [];

        return rawList
          .filter((ch) => ch && ch.publish !== '0' && ch.publish !== false)
          .map((ch, idx) => ({
            id: String(ch.id ?? ch._id ?? `ch-${idx}`),
            title: String(ch.title ?? ch.name ?? '').trim(),
            slug: String(ch.slug ?? '').trim(),
            channelLogo: cleanImageUrl(ch.channelLogo ?? ch.logo ?? ch.image),
            category: String(ch.category ?? ch.cat ?? slug).trim(),
          }));
      }
    );
  }

  async getChannelDetail(
    slug: string,
    force = false
  ): Promise<CricifyChannelDetail> {
    const cleanSlug = (slug || '').trim();
    if (!isValidCricifySlug(cleanSlug)) {
      throw new Error('Invalid Cricify channel slug.');
    }

    return this.cachedLoad(
      `channel:${cleanSlug}`,
      this.dataTtlMs,
      force,
      async () => {
        const raw = await this.fetchDrakeEndpoint<Record<string, unknown>>(
          `channels/${cleanSlug}.txt`
        );
        const rawStreams = Array.isArray(raw.streamUrls) ? raw.streamUrls : [];
        return {
          id: String(raw.id ?? raw._id ?? cleanSlug),
          title: String(raw.title ?? raw.name ?? cleanSlug).trim(),
          slug: String(raw.slug ?? cleanSlug).trim(),
          channelLogo: cleanImageUrl(raw.channelLogo ?? raw.logo ?? raw.image),
          category: String(raw.category ?? raw.cat ?? '').trim(),
          streamUrls: rawStreams.map((s) =>
            normalizeStreamItem((s ?? {}) as Record<string, unknown>)
          ),
        };
      }
    );
  }

  async getPlaylistItems(
    params: { path?: string; fallbackPath?: string; catId?: string },
    force = false
  ): Promise<CricifyPlaylistResult> {
    let primary = (params.path || '').trim();
    let fallback = (params.fallbackPath || '').trim();

    if (params.catId && !primary) {
      const cats = await this.getCategories(force);
      const found = cats.find(
        (c) =>
          c.id === params.catId ||
          c.slug === slugifyCategoryTitle(params.catId || '')
      );
      if (!found || !found.hasPlaylist) {
        throw new Error('Playlist category not found or has no playlist.');
      }
      primary = found.playlistPath || '';
      fallback = found.playlistFallbackPath || '';
    }

    const candidates = Array.from(
      new Set(
        [primary, fallback].filter((u) => /^https?:\/\//i.test(u))
      )
    );
    if (candidates.length === 0) {
      throw new Error('No valid HTTP playlist URL provided.');
    }

    const cacheKey = `playlist:${candidates.join('|')}`;
    return this.cachedLoad(cacheKey, 45_000, force, async () => {
      let lastError: unknown;
      for (const candidate of candidates) {
        try {
          const { url: cleanUrl, headers: pipeHeaders } =
            parseStreamPipeHeaders(candidate, {}, PLAYLIST_DEFAULT_UA);
          const primaryHeaders: Record<string, string> = {
            'User-Agent': PLAYLIST_DEFAULT_UA,
            Accept: '*/*',
            ...pipeHeaders,
            [CRICIFY_ACCESS_HEADER]: utcAccessToken(),
          };

          let res = await safeFetch(cleanUrl, {
            timeoutMs: 12_000,
            fetchFn: this.fetchFn,
            lookupFn: this.lookupFn,
            headers: primaryHeaders,
          });

          // Some playlist CDNs reject Firefox 78 or the x-test header with 403/429
          if (res.status === 403 || res.status === 429) {
            const altHeaders: Record<string, string> = {
              Accept: '*/*',
              ...pipeHeaders,
              'User-Agent': pipeHeaders['User-Agent'] || DEFAULT_CRICIFY_USER_AGENT,
            };
            delete altHeaders[CRICIFY_ACCESS_HEADER];
            await new Promise((r) => setTimeout(r, 300));
            res = await safeFetch(cleanUrl, {
              timeoutMs: 12_000,
              fetchFn: this.fetchFn,
              lookupFn: this.lookupFn,
              headers: altHeaders,
            });
          }

          if (!res.ok) {
            throw new Error(`Playlist HTTP ${res.status}`);
          }
          const rawText = await res.text();
          return parsePlaylist(rawText, { sourceUrl: cleanUrl });
        } catch (err) {
          lastError = err;
        }
      }
      throw lastError instanceof Error
        ? lastError
        : new Error('Playlist fetch failed.');
    });
  }

  async resolveStream(input: CricifyResolveInput): Promise<CricifyResolvedStream> {
    const cfg = await this.configManager.getConfig();
    return resolveCricifyStream(input, {
      tokenManager: this.tokenManager,
      fallbackUserAgent: cfg.userAgent,
      fetchFn: this.fetchFn,
      lookupFn: this.lookupFn,
    });
  }

  async resolveUserAgent(): Promise<string> {
    const cfg = await this.configManager.getConfig();
    return cfg.userAgent || DEFAULT_CRICIFY_USER_AGENT;
  }
}
