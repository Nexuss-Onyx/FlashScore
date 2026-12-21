import crypto from 'node:crypto';
import {
  CRICIFY_ACCESS_HEADER,
  unwrapDrakeResponse,
  utcAccessToken,
} from './crypto.ts';
import {
  DEFAULT_CRICIFY_USER_AGENT,
  normalizeOutgoingUserAgent,
} from './config.ts';
import {
  detectMediaKind,
  parseStreamPipeHeaders,
  resolveDrmConfig,
} from './parser.ts';
import { safeFetch, type LookupAllFn } from './ssrf.ts';
import type { CricifyResolveInput, CricifyResolvedStream } from './types.ts';

export const CRICIFY_EMBED_CHROME_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

export const BLOCKED_AD_DOMAINS = [
  'popcash.net',
  'propellerads.com',
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'popads.net',
];

export interface CachedTokenEntry {
  token: string;
  softExpiresAt: number;
  hardExpiresAt: number;
}

export class PlaylistTokenManager {
  private readonly cache = new Map<string, CachedTokenEntry>();
  private readonly inflight = new Map<string, Promise<CachedTokenEntry>>();
  private readonly fetchFn: typeof fetch;
  private readonly lookupFn?: LookupAllFn;

  constructor(options: { fetchFn?: typeof fetch; lookupFn?: LookupAllFn } = {}) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.lookupFn = options.lookupFn;
  }

  private buildCacheKey(tokenApi: string, headers: Record<string, string>): string {
    const headerSig = Object.entries(headers)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k.toLowerCase()}=${v}`)
      .join('&');
    return `${tokenApi}|${headerSig}`;
  }

  invalidate(tokenApi: string, headers: Record<string, string> = {}): void {
    this.cache.delete(this.buildCacheKey(tokenApi, headers));
  }

  static applyTokenToUrl(
    rawUrl: string,
    token: string,
    nowMs: number = Date.now()
  ): string {
    const u = new URL(rawUrl);
    u.searchParams.delete('t');
    u.searchParams.delete('_');
    u.searchParams.set('t', token);
    u.searchParams.set('_', String(nowMs));
    return u.toString();
  }

  async getToken(
    tokenApi: string,
    headers: Record<string, string> = {},
    options: { forceRefresh?: boolean; includeXTest?: boolean; fallbackUserAgent?: string } = {}
  ): Promise<CachedTokenEntry> {
    const key = this.buildCacheKey(tokenApi, headers);
    const now = Date.now();
    const existing = this.cache.get(key);

    if (!options.forceRefresh && existing && now < existing.softExpiresAt) {
      return existing;
    }

    if (!options.forceRefresh) {
      const pending = this.inflight.get(key);
      if (pending) return pending;
    }

    const reqHeaders = new Headers();
    for (const [k, v] of Object.entries(headers)) {
      if (v) reqHeaders.set(k, v);
    }
    reqHeaders.set(
      'User-Agent',
      normalizeOutgoingUserAgent(
        reqHeaders.get('User-Agent'),
        options.fallbackUserAgent || DEFAULT_CRICIFY_USER_AGENT
      )
    );
    if (!reqHeaders.has('Accept')) {
      reqHeaders.set('Accept', 'application/json, text/plain, */*');
    }
    if (options.includeXTest) {
      reqHeaders.set(CRICIFY_ACCESS_HEADER, utcAccessToken());
    }

    const promise = (async (): Promise<CachedTokenEntry> => {
      try {
        const res = await safeFetch(tokenApi, {
          timeoutMs: 8_000,
          headers: reqHeaders,
          fetchFn: this.fetchFn,
          lookupFn: this.lookupFn,
        });

        if (!res.ok) {
          throw new Error(`Token API returned HTTP ${res.status}`);
        }
        const text = await res.text();
        const json = unwrapDrakeResponse<Record<string, unknown>>(text);
        const token =
          typeof json?.token === 'string' ? json.token.trim() : '';
        if (!token) {
          throw new Error('Token API response missing token field');
        }
        const rawTtl = Number(json?.ttl);
        const ttlSec = Number.isFinite(rawTtl)
          ? Math.max(20, Math.min(2_147_483_647, Math.floor(rawTtl)))
          : 120;
        const ts = Date.now();
        const entry: CachedTokenEntry = {
          token,
          softExpiresAt: ts + ttlSec * 500,
          hardExpiresAt: ts + ttlSec * 1000 - 2000,
        };
        this.cache.set(key, entry);
        return entry;
      } catch (err) {
        if (existing && Date.now() < existing.hardExpiresAt) {
          return existing;
        }
        throw err;
      }
    })().finally(() => {
      this.inflight.delete(key);
    });

    this.inflight.set(key, promise);
    return promise;
  }

  async getSignedUrl(
    rawUrl: string,
    tokenApi: string,
    headers: Record<string, string> = {},
    options: { forceRefresh?: boolean; includeXTest?: boolean; fallbackUserAgent?: string } = {}
  ): Promise<{ signedUrl: string; entry: CachedTokenEntry }> {
    const entry = await this.getToken(tokenApi, headers, options);
    return {
      signedUrl: PlaylistTokenManager.applyTokenToUrl(rawUrl, entry.token),
      entry,
    };
  }
}

export interface EdgePlayerMatch {
  manifestUrl: string;
  tokenApi: string;
  origin: string;
  edge: string;
  channel: string;
  src?: string;
}

function extractJsVar(body: string, name: string): string | null {
  const re = new RegExp(
    `\\b(?:const|let|var)\\s+${name}\\s*=\\s*(["'])(.*?)\\1`,
    'm'
  );
  const match = re.exec(body);
  return match?.[2]?.trim() || null;
}

export function extractEdgePlayer(
  html: string,
  pageUrl: string
): EdgePlayerMatch | null {
  if (!html) return null;
  const edge = extractJsVar(html, 'EDGE');
  const channel = extractJsVar(html, 'CHANNEL');
  const src = extractJsVar(html, 'SRC') ?? undefined;

  if (!edge || !channel) return null;
  const cleanEdge = edge.replace(/\/+$/, '');
  const cleanChannel = channel.replace(/^\/+/, '');
  if (!/^https?:\/\//i.test(cleanEdge) || !cleanChannel) {
    return null;
  }

  let origin = cleanEdge;
  try {
    origin = new URL(pageUrl).origin;
  } catch {
    try {
      origin = new URL(cleanEdge).origin;
    } catch {
      origin = cleanEdge;
    }
  }

  return {
    manifestUrl: `${cleanEdge}/${cleanChannel}/index.m3u8`,
    tokenApi: `${cleanEdge}/api/playlist-token?slug=${encodeURIComponent(cleanChannel)}`,
    origin,
    edge: cleanEdge,
    channel: cleanChannel,
    src,
  };
}

export function isBlockedAdHost(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return BLOCKED_AD_DOMAINS.some(
      (ad) => host === ad || host.endsWith(`.${ad}`)
    );
  } catch {
    return true;
  }
}

export function extractNestedIframes(
  html: string,
  pageUrl: string,
  maxCount = 4
): string[] {
  if (!html) return [];
  const results: string[] = [];
  const seen = new Set<string>();
  const iframeRe = /<iframe\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;

  let match: RegExpExecArray | null;
  while ((match = iframeRe.exec(html)) !== null) {
    const rawSrc = (match[1] || match[2] || match[3] || '').trim();
    if (!rawSrc || rawSrc.startsWith('javascript:') || rawSrc.startsWith('about:')) {
      continue;
    }
    try {
      const resolved = new URL(rawSrc, pageUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
        continue;
      }
      const urlStr = resolved.toString();
      if (isBlockedAdHost(urlStr) || seen.has(urlStr)) continue;
      seen.add(urlStr);
      results.push(urlStr);
      if (results.length >= maxCount) break;
    } catch {
      // ignore invalid URLs
    }
  }
  return results;
}

export function extractYouTubeHlsManifest(html: string): string | null {
  if (!html) return null;
  const match = /"hlsManifestUrl"\s*:\s*"([^"]+)"/.exec(html);
  if (!match?.[1]) return null;
  return match[1].replace(/\\u0026/g, '&').replace(/\\\//g, '/');
}

function scoreMediaCandidate(url: string): number {
  const lower = url.toLowerCase();
  if (lower.includes('.m3u8')) return 100;
  if (lower.includes('.mpd')) return 95;
  if (/\.php\?.*(?:m3u8|mpd)/i.test(lower)) return 90;
  if (lower.includes('.mp4')) return 50;
  if (lower.includes('.webm') || lower.includes('.mkv')) return 40;
  return 10;
}

export function extractHtmlStreamCandidates(
  html: string,
  pageUrl: string
): string[] {
  if (!html) return [];
  const found = new Set<string>();

  const tryAdd = (raw: string) => {
    const cleaned = raw.replace(/\\\//g, '/').replace(/\\u0026/g, '&').trim();
    if (!cleaned || cleaned.length < 10) return;
    try {
      const resolved = new URL(cleaned, pageUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
      const str = resolved.toString();
      if (isBlockedAdHost(str)) return;
      if (
        /\.(?:m3u8|mpd|mp4|webm|mkv)(?:$|[?#&])/i.test(str) ||
        /\.php\?.*(?:m3u8|mpd)/i.test(str)
      ) {
        found.add(str);
      }
    } catch {
      // ignore invalid candidate
    }
  };

  // 1. Direct URLs in HTML / scripts
  const urlRe = /https?:\/\/[^\s"'<>\\]+?\.(?:m3u8|mpd|mp4|webm|mkv)(?:\?[^\s"'<>\\]*)?/gi;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(html)) !== null) {
    tryAdd(m[0]);
  }

  const phpStreamRe = /https?:\/\/[^\s"'<>\\]+\.php\?[^\s"'<>\\]*(?:m3u8|mpd)[^\s"'<>\\]*/gi;
  while ((m = phpStreamRe.exec(html)) !== null) {
    tryAdd(m[0]);
  }

  // 2. <video>/<source> & data-* attributes
  const attrRe = /(?:src|data-hls|data-m3u8|data-mpd|data-src|data-url)\s*=\s*["']([^"']+)["']/gi;
  while ((m = attrRe.exec(html)) !== null) {
    tryAdd(m[1]);
  }

  // 3. Player config keys: file/src/source/hls/dash/url
  const playerKeyRe = /["']?(?:file|src|source|hls|dash|url)["']?\s*:\s*["']([^"']+)["']/gi;
  while ((m = playerKeyRe.exec(html)) !== null) {
    tryAdd(m[1]);
  }

  // 4. Base64 >= 30 chars decoding to HTTP media URL
  const b64Re = /["']([A-Za-z0-9+/=]{30,300})["']/g;
  while ((m = b64Re.exec(html)) !== null) {
    try {
      const decoded = Buffer.from(m[1], 'base64').toString('utf8');
      if (/^https?:\/\//i.test(decoded)) {
        tryAdd(decoded);
      }
    } catch {
      // ignore invalid base64
    }
  }

  return Array.from(found).sort(
    (a, b) => scoreMediaCandidate(b) - scoreMediaCandidate(a)
  );
}

export async function resolveDokoplay(
  channelId: string,
  options: { fetchFn?: typeof fetch; lookupFn?: LookupAllFn } = {}
): Promise<{ url: string; headers: Record<string, string> }> {
  const cleanId = encodeURIComponent(channelId.trim());
  const lookupUrl = `https://dokoplay.xyz/server_lookup.php?channel_id=premium${cleanId}`;
  const res = await safeFetch(lookupUrl, {
    timeoutMs: 8_000,
    fetchFn: options.fetchFn,
    lookupFn: options.lookupFn,
    headers: { 'User-Agent': CRICIFY_EMBED_CHROME_UA },
  });
  if (!res.ok) {
    throw new Error(`Dokoplay lookup failed (${res.status})`);
  }
  const data = (await res.json()) as { server_key?: string };
  const serverKey = (data?.server_key || '').trim();
  if (!serverKey) {
    throw new Error('Dokoplay lookup returned empty server_key');
  }
  return {
    url: `https://${serverKey}new.newkso.ru/${serverKey}/premium${cleanId}/mono.m3u8?`,
    headers: {
      Referer: 'https://newembedplay.xyz',
      Origin: 'https://newembedplay.xyz',
      'User-Agent':
        'Mozilla/5.0 (Linux; Android 13; 22101316I) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.6261.105 Mobile Safari/537.36',
    },
  };
}

export async function resolveNewEmbedPlay(
  slug: string,
  template = 'https://newembedplay.xyz/%s',
  options: { fetchFn?: typeof fetch; lookupFn?: LookupAllFn } = {}
): Promise<string> {
  const cleanSlug = encodeURIComponent(slug.replace(/^\/+|\/+$/g, ''));
  const targetUrl = template.includes('%s')
    ? template.replace('%s', cleanSlug)
    : `${template.replace(/\/+$/, '')}/${cleanSlug}`;

  const res = await safeFetch(targetUrl, {
    timeoutMs: 8_000,
    fetchFn: options.fetchFn,
    lookupFn: options.lookupFn,
    headers: { 'User-Agent': CRICIFY_EMBED_CHROME_UA },
  });
  if (!res.ok) {
    throw new Error(`NewEmbedPlay returned HTTP ${res.status}`);
  }
  const data = (await res.json()) as { playback_url?: string };
  const playbackUrl = (data?.playback_url || '').trim();
  if (!playbackUrl) {
    throw new Error('NewEmbedPlay response missing playback_url');
  }
  return playbackUrl;
}

export function buildRapidStreamzTokenBody(salt: string): {
  token: string;
  hash: string;
} {
  const rawToken = crypto.randomBytes(16).toString('hex');
  const hash = crypto
    .createHash('md5')
    .update(`${rawToken}${salt}`, 'utf8')
    .digest('hex');
  return { token: rawToken, hash };
}

export function encodeHeaderBlob(headers: Record<string, string>): string {
  const entries = Object.entries(headers).filter(([, v]) => Boolean(v));
  if (entries.length === 0) return '';
  return Buffer.from(JSON.stringify(Object.fromEntries(entries)), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function decodeHeaderBlob(encoded: string): Record<string, string> {
  if (!encoded || encoded.length > 4096) return {};
  try {
    const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const pad = (4 - (normalized.length % 4)) % 4;
    const json = Buffer.from(normalized + '='.repeat(pad), 'base64').toString(
      'utf8'
    );
    const obj = JSON.parse(json) as Record<string, unknown>;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string' && k.length > 0 && k.length <= 64 && v.length <= 1024) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function buildCricifyProxyUrl(params: {
  url: string;
  headers?: Record<string, string>;
  tokenApi?: string;
}): string {
  const qs = new URLSearchParams();
  qs.set('url', params.url);
  if (params.headers) {
    const h = encodeHeaderBlob(params.headers);
    if (h) qs.set('h', h);
  }
  if (params.tokenApi) {
    qs.set('tokenApi', params.tokenApi);
  }
  return `/api/cricify/hls?${qs.toString()}`;
}

function isYouTubeUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtu.be' ||
      host.endsWith('.youtu.be')
    );
  } catch {
    return false;
  }
}

export interface ResolveStreamDeps {
  tokenManager: PlaylistTokenManager;
  fallbackUserAgent?: string;
  fetchFn?: typeof fetch;
  lookupFn?: LookupAllFn;
}

export async function resolveCricifyStream(
  input: CricifyResolveInput,
  deps: ResolveStreamDeps
): Promise<CricifyResolvedStream> {
  const fetchFn = deps.fetchFn ?? fetch;
  const fallbackUa = deps.fallbackUserAgent || DEFAULT_CRICIFY_USER_AGENT;

  const { url: cleanUrl, headers } = parseStreamPipeHeaders(
    input.link,
    input.headers ?? {},
    fallbackUa
  );
  const { drm } = resolveDrmConfig({
    link: input.link,
    api: input.api,
    type: input.type,
    drmType: input.drmType,
    drmLicense: input.drmLicense,
  });

  if (!headers['User-Agent'] && !headers['user-agent']) {
    headers['User-Agent'] = fallbackUa;
  }

  const typeNum = Number(input.type ?? 0);
  const api = (input.api || '').trim();
  const initialKind = detectMediaKind(cleanUrl);

  // 1. Tokenized manifest stream (type == 4 + tokenApi)
  if (typeNum === 4 && api && /^https?:\/\//i.test(api)) {
    const { signedUrl, entry } = await deps.tokenManager.getSignedUrl(
      cleanUrl,
      api,
      headers,
      { fallbackUserAgent: fallbackUa }
    );
    return {
      url: signedUrl,
      rawLink: input.link,
      mediaKind: detectMediaKind(signedUrl) === 'unknown' ? 'hls' : detectMediaKind(signedUrl),
      method: 'tokenized_api',
      title: input.title ?? undefined,
      tokenApi: api,
      initialToken: entry.token,
      tokenExpiresAt: entry.hardExpiresAt,
      headers,
      drm,
      proxyUrl: buildCricifyProxyUrl({ url: cleanUrl, headers, tokenApi: api }),
    };
  }

  // 2. YouTube live HLS extraction (Lho case 16)
  if (isYouTubeUrl(cleanUrl)) {
    try {
      const res = await safeFetch(cleanUrl, {
        timeoutMs: 8_000,
        fetchFn,
        lookupFn: deps.lookupFn,
        headers: {
          'User-Agent': fallbackUa,
          Accept: 'text/html,application/xhtml+xml',
        },
      });
      if (res.ok) {
        const html = await res.text();
        const manifest = extractYouTubeHlsManifest(html);
        if (manifest) {
          return {
            url: manifest,
            rawLink: input.link,
            mediaKind: 'hls',
            method: 'youtube_hls',
            title: input.title ?? undefined,
            headers,
            drm,
            proxyUrl: buildCricifyProxyUrl({ url: manifest, headers }),
          };
        }
      }
    } catch {
      // fall through
    }
  }

  // 3. Direct playable URLs (.m3u8, .mpd, .mp4, rtmp/rtsp, or explicit DRM stream)
  if (
    initialKind === 'hls' ||
    initialKind === 'dash' ||
    initialKind === 'progressive' ||
    initialKind === 'rtmp' ||
    initialKind === 'rtsp' ||
    drm !== null
  ) {
    const resolvedKind =
      initialKind === 'embed' && drm ? 'dash' : initialKind;
    return {
      url: cleanUrl,
      rawLink: input.link,
      mediaKind: resolvedKind,
      method: 'direct',
      title: input.title ?? undefined,
      headers,
      drm,
      proxyUrl:
        resolvedKind === 'hls' || resolvedKind === 'dash' || resolvedKind === 'progressive'
          ? buildCricifyProxyUrl({ url: cleanUrl, headers })
          : cleanUrl,
    };
  }

  // 4. Embed HTML BFS resolution (Lw44 / Lx44: EDGE/CHANNEL/SRC, HTML sniffers, nested iframes)
  if (cleanUrl.startsWith('http://') || cleanUrl.startsWith('https://')) {
    const queue: Array<{ url: string; depth: number; referer?: string }> = [
      { url: cleanUrl, depth: 0, referer: headers.Referer || headers.referer },
    ];
    const visited = new Set<string>();
    let requestsUsed = 0;
    const MAX_REQUESTS = 6;

    while (queue.length > 0 && requestsUsed < MAX_REQUESTS) {
      const current = queue.shift()!;
      if (visited.has(current.url)) continue;
      visited.add(current.url);
      requestsUsed++;

      let html = '';
      let finalUrl = current.url;
      let ct = '';
      try {
        const reqHeaders: Record<string, string> = {
          ...headers,
          'User-Agent': CRICIFY_EMBED_CHROME_UA,
          Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        };
        if (current.referer) reqHeaders.Referer = current.referer;

        const res = await safeFetch(current.url, {
          timeoutMs: 8_000,
          fetchFn,
          lookupFn: deps.lookupFn,
          headers: reqHeaders,
        });
        if (!res.ok) continue;
        finalUrl = res.url || current.url;
        ct = (res.headers.get('content-type') || '').toLowerCase();

        if (ct.includes('mpegurl') || ct.includes('application/dash+xml')) {
          const directKind = ct.includes('dash') ? 'dash' : 'hls';
          return {
            url: finalUrl,
            rawLink: input.link,
            mediaKind: directKind,
            method: current.depth > 0 ? 'iframe_bfs' : 'direct',
            title: input.title ?? undefined,
            headers,
            drm,
            proxyUrl: buildCricifyProxyUrl({ url: finalUrl, headers }),
          };
        }

        html = await res.text();
      } catch {
        continue;
      }

      // 4a. Check Lx44.k EDGE/CHANNEL/SRC player
      const edge = extractEdgePlayer(html, finalUrl);
      if (edge) {
        const edgeHeaders: Record<string, string> = {
          ...headers,
          Origin: edge.origin,
          Referer: `${edge.origin}/`,
          'User-Agent': CRICIFY_EMBED_CHROME_UA,
        };
        try {
          const { signedUrl, entry } = await deps.tokenManager.getSignedUrl(
            edge.manifestUrl,
            edge.tokenApi,
            edgeHeaders,
            { fallbackUserAgent: CRICIFY_EMBED_CHROME_UA }
          );
          return {
            url: signedUrl,
            rawLink: input.link,
            mediaKind: 'hls',
            method: 'edge_player',
            title: input.title ?? undefined,
            tokenApi: edge.tokenApi,
            initialToken: entry.token,
            tokenExpiresAt: entry.hardExpiresAt,
            headers: edgeHeaders,
            drm,
            proxyUrl: buildCricifyProxyUrl({
              url: edge.manifestUrl,
              headers: edgeHeaders,
              tokenApi: edge.tokenApi,
            }),
          };
        } catch {
          return {
            url: edge.manifestUrl,
            rawLink: input.link,
            mediaKind: 'hls',
            method: 'edge_player',
            title: input.title ?? undefined,
            tokenApi: edge.tokenApi,
            headers: edgeHeaders,
            drm,
            proxyUrl: buildCricifyProxyUrl({
              url: edge.manifestUrl,
              headers: edgeHeaders,
              tokenApi: edge.tokenApi,
            }),
          };
        }
      }

      // 4b. Check JS/DOM stream candidates
      const candidates = extractHtmlStreamCandidates(html, finalUrl);
      if (candidates.length > 0) {
        const top = candidates[0];
        const topOrigin = new URL(finalUrl).origin;
        const embedHeaders: Record<string, string> = {
          ...headers,
          Origin: headers.Origin || topOrigin,
          Referer: headers.Referer || `${topOrigin}/`,
        };
        const kind = detectMediaKind(top);
        return {
          url: top,
          rawLink: input.link,
          mediaKind: kind === 'unknown' ? 'hls' : kind,
          method: current.depth > 0 ? 'iframe_bfs' : 'html_sniffer',
          title: input.title ?? undefined,
          headers: embedHeaders,
          drm,
          proxyUrl: buildCricifyProxyUrl({ url: top, headers: embedHeaders }),
          candidates,
        };
      }

      // 4c. Enqueue nested iframes (depth < 2)
      if (current.depth < 2) {
        const iframes = extractNestedIframes(html, finalUrl, 4);
        for (const iframeUrl of iframes) {
          if (!visited.has(iframeUrl)) {
            queue.push({
              url: iframeUrl,
              depth: current.depth + 1,
              referer: finalUrl,
            });
          }
        }
      }
    }
  }

  return {
    url: cleanUrl,
    rawLink: input.link,
    mediaKind: 'embed',
    method: 'webview_required',
    title: input.title ?? undefined,
    headers,
    drm,
    proxyUrl: cleanUrl,
  };
}
