import {
  CRICIFY_ACCESS_HEADER,
  unwrapDrakeResponse,
  utcAccessToken,
} from './crypto.ts';
import {
  CricifyConfigManager,
  DEFAULT_CRICIFY_USER_AGENT,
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

interface CacheRecord<T> {
  value: T;
  expiresAt: number;
}

export interface CricifyClientOptions {
  countryCode?: string;
  configTtlMs?: number;
  dataTtlMs?: number;
  fetchFn?: typeof fetch;
  lookupFn?: LookupAllFn;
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
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(options: CricifyClientOptions = {}) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.lookupFn = options.lookupFn;
    this.dataTtlMs = options.dataTtlMs ?? 60_000;
    this.configManager = new CricifyConfigManager({
      countryCode: options.countryCode,
      ttlMs: options.configTtlMs,
      fetchFn: this.fetchFn,
      lookupFn: this.lookupFn,
    });
    this.tokenManager = new PlaylistTokenManager({
      fetchFn: this.fetchFn,
      lookupFn: this.lookupFn,
    });
  }

  getTokenManager(): PlaylistTokenManager {
    return this.tokenManager;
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
        this.cache.set(key, { value, expiresAt: Date.now() + ttlMs });
        return value;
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
    const cfg = await this.configManager.getConfig();
    const base =
      useSecondary && cfg.cricApi1 ? cfg.cricApi1 : cfg.cricApi2;
    const cleanRel = relativePath.replace(/^\/+/, '');
    const targetUrl = `${base}/${cleanRel}`;

    const attempt = async (url: string): Promise<T> => {
      const res = await safeFetch(url, {
        timeoutMs: 10_000,
        fetchFn: this.fetchFn,
        lookupFn: this.lookupFn,
        headers: {
          'User-Agent': cfg.userAgent || DEFAULT_CRICIFY_USER_AGENT,
          Accept: 'application/json, text/plain, */*',
        },
      });
      if (!res.ok) {
        throw new Error(`Cricify API HTTP ${res.status} for ${cleanRel}`);
      }
      const rawBody = await res.text();
      return unwrapDrakeResponse<T>(rawBody);
    };

    try {
      return await attempt(targetUrl);
    } catch (err) {
      if (!useSecondary && cfg.cricApi1 && cfg.cricApi1 !== cfg.cricApi2) {
        return attempt(`${cfg.cricApi1}/${cleanRel}`);
      }
      throw err;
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
          image: String(item.image ?? '').trim(),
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
        return {
          id: String(item.id ?? item._id ?? idx + 1),
          title,
          slug: slugifyCategoryTitle(title),
          image: typeof item.image === 'string' ? item.image.trim() : undefined,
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
            eventLogo: String(infoObj?.eventLogo ?? ev.eventLogo ?? ev.image ?? ev.logo ?? '').trim(),
            eventInfo: eventInfoStr,
            eventType,
            eventCat,
            teamAName: String(infoObj?.teamA ?? ev.teamAName ?? '').trim(),
            teamALogo: String(infoObj?.teamAFlag ?? ev.teamALogo ?? '').trim(),
            teamBName: String(infoObj?.teamB ?? ev.teamBName ?? '').trim(),
            teamBLogo: String(infoObj?.teamBFlag ?? ev.teamBLogo ?? '').trim(),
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

        return rawList.map((ch, idx) => ({
          id: String(ch.id ?? ch._id ?? `ch-${idx}`),
          title: String(ch.title ?? ch.name ?? '').trim(),
          slug: String(ch.slug ?? '').trim(),
          channelLogo: String(ch.channelLogo ?? ch.logo ?? '').trim(),
          category: String(ch.category ?? slug).trim(),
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
          channelLogo: String(raw.channelLogo ?? raw.logo ?? '').trim(),
          category: String(raw.category ?? '').trim(),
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
          const reqHeaders: Record<string, string> = {
            'User-Agent': PLAYLIST_DEFAULT_UA,
            Accept: '*/*',
            ...pipeHeaders,
            [CRICIFY_ACCESS_HEADER]: utcAccessToken(),
          };

          const res = await safeFetch(cleanUrl, {
            timeoutMs: 10_000,
            fetchFn: this.fetchFn,
            lookupFn: this.lookupFn,
            headers: reqHeaders,
          });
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
