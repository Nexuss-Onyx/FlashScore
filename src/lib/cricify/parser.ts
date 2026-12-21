import { gunzipSync, unzlibSync } from 'fflate';
import {
  asciiDecode,
  asciiEncode,
  bytesEqual,
  bytesToBase64,
  bytesToBase64UrlNoPad,
  concatBytes,
  hexToBytes,
  indexOfBytes,
  readUint32BE,
  readUint32LE,
  utf8Encode,
} from './bytes.ts';
import {
  CRICIFY_PLAYLIST_PREFIX,
  decryptLegacyPlaylistBlob,
  playlistCipherOpen,
} from './crypto.ts';
import type {
  CricifyClearKeyEntry,
  CricifyDrmConfig,
  CricifyMediaKind,
  CricifyPlaylistItem,
  CricifyPlaylistResult,
} from './types.ts';

const DEFAULT_SMART_TV_UA = 'Mozilla/5.0 (Web0S; Linux/SmartTV)';
const DEFAULT_VKVSD_ACCEPT =
  'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.9';
const DEFAULT_PLAYLIST_UA =
  'Mozilla/5.0 (Windows NT 10.0; rv:78.0) Gecko/20100101 Firefox/78.0';

export function slugifyCategoryTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, '-');
}

function setHeaderCaseInsensitive(
  target: Record<string, string>,
  key: string,
  value: string
): void {
  const lower = key.toLowerCase();
  for (const existingKey of Object.keys(target)) {
    if (existingKey.toLowerCase() === lower && existingKey !== key) {
      delete target[existingKey];
    }
  }
  target[key] = value;
}

function hasHeaderCaseInsensitive(
  target: Record<string, string>,
  key: string
): boolean {
  const lower = key.toLowerCase();
  return Object.keys(target).some((k) => k.toLowerCase() === lower);
}

function safeDecodeUriComponent(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

export function parseStreamPipeHeaders(
  rawLink: string,
  baseHeaders: Record<string, string> = {},
  fallbackUserAgent: string = DEFAULT_PLAYLIST_UA
): { url: string; headers: Record<string, string> } {
  const trimmed = (rawLink || '').trim();
  const pipeIdx = trimmed.indexOf('|');
  const cleanUrl = pipeIdx >= 0 ? trimmed.slice(0, pipeIdx).trim() : trimmed;
  const pipeBlob = pipeIdx >= 0 ? trimmed.slice(pipeIdx + 1) : '';

  const pipeHeaders: Record<string, string> = {};
  if (pipeBlob) {
    const pairs = pipeBlob.includes('&') ? pipeBlob.split('&') : [pipeBlob];
    for (const pair of pairs) {
      const eqIdx = pair.indexOf('=');
      if (eqIdx <= 0) continue;
      const k = pair.slice(0, eqIdx).trim();
      const v = safeDecodeUriComponent(pair.slice(eqIdx + 1));
      if (k) {
        setHeaderCaseInsensitive(pipeHeaders, k, v);
      }
    }
  }

  let parsedHost = '';
  try {
    parsedHost = new URL(cleanUrl).hostname.toLowerCase();
  } catch {
    parsedHost = '';
  }

  if (
    parsedHost.includes('pscp.tv') &&
    !hasHeaderCaseInsensitive(pipeHeaders, 'Referer')
  ) {
    setHeaderCaseInsensitive(pipeHeaders, 'Referer', 'https://pscp.tv');
  }

  const autoHeaders: Record<string, string> = {};
  const lowerUrl = cleanUrl.toLowerCase();
  if (lowerUrl.includes('//vkvsd')) {
    autoHeaders['User-Agent'] = fallbackUserAgent || DEFAULT_PLAYLIST_UA;
    autoHeaders.Accept = DEFAULT_VKVSD_ACCEPT;
  } else if (
    lowerUrl.includes('hotstar.com') ||
    lowerUrl.includes('.cdn.hotstar.com')
  ) {
    autoHeaders.Referer = 'https://www.hotstar.com/';
    autoHeaders['User-Agent'] = DEFAULT_SMART_TV_UA;
  }

  // Precedence: autoHeaders < baseHeaders < pipeHeaders
  const merged: Record<string, string> = {};
  for (const source of [autoHeaders, baseHeaders, pipeHeaders]) {
    for (const [k, v] of Object.entries(source)) {
      if (typeof v === 'string' && v.length > 0) {
        setHeaderCaseInsensitive(merged, k, v);
      }
    }
  }

  return { url: cleanUrl, headers: merged };
}

export function hexToBase64UrlNoPad(hex: string): string {
  const clean = hex.trim().replace(/[^0-9a-fA-F]/g, '');
  if (clean.length === 0 || clean.length % 2 !== 0) {
    throw new Error('Invalid hex string for ClearKey conversion.');
  }
  return bytesToBase64UrlNoPad(hexToBytes(clean));
}

export function formatClearKeyJwk(license: string): {
  jwkJson: string;
  licenseDataUri: string;
  keys: CricifyClearKeyEntry[];
} | null {
  const trimmed = (license || '').trim();
  if (
    !trimmed ||
    trimmed.toLowerCase().startsWith('http') ||
    trimmed.startsWith('{') ||
    !trimmed.includes(':')
  ) {
    return null;
  }

  const entries = trimmed
    .split(/[,;|\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.includes(':'));

  const keys: CricifyClearKeyEntry[] = [];
  for (const entry of entries) {
    const colon = entry.indexOf(':');
    const kidHex = entry.slice(0, colon).trim();
    const keyHex = entry.slice(colon + 1).trim();
    if (!/^[0-9a-fA-F]{16,64}$/.test(kidHex) || !/^[0-9a-fA-F]{16,64}$/.test(keyHex)) {
      continue;
    }
    keys.push({
      kid: hexToBase64UrlNoPad(kidHex),
      k: hexToBase64UrlNoPad(keyHex),
      kidHex: kidHex.toLowerCase(),
      kHex: keyHex.toLowerCase(),
    });
  }

  if (keys.length === 0) return null;

  const jwk = {
    keys: keys.map((entry) => ({
      kty: 'oct',
      kid: entry.kid,
      k: entry.k,
    })),
    type: 'temporary',
  };
  const jwkJson = JSON.stringify(jwk);
  const licenseDataUri = `data:application/json;base64,${bytesToBase64(utf8Encode(jwkJson))}`;
  return { jwkJson, licenseDataUri, keys };
}

function normalizeDrmScheme(
  raw: string | null | undefined
): CricifyDrmConfig['scheme'] | null {
  const lower = (raw || '').toLowerCase();
  if (lower.includes('widevine')) return 'widevine';
  if (lower.includes('playready')) return 'playready';
  if (lower.includes('clearkey')) return 'clearkey';
  return null;
}

function enrichClearKey(
  scheme: CricifyDrmConfig['scheme'],
  license: string
): CricifyDrmConfig {
  if (scheme !== 'clearkey') {
    return { scheme, license };
  }
  const parsed = formatClearKeyJwk(license);
  if (!parsed) {
    return { scheme, license };
  }
  return {
    scheme,
    license,
    licenseDataUri: parsed.licenseDataUri,
    keys: parsed.keys,
  };
}

export function resolveDrmConfig(input: {
  link: string;
  api?: string | null;
  type?: number | string | null;
  drmType?: string | null;
  drmLicense?: string | null;
}): { cleanLink: string; drm: CricifyDrmConfig | null } {
  const rawLink = (input.link || '').trim();
  const pipeIdx = rawLink.indexOf('|');
  const cleanLink = pipeIdx >= 0 ? rawLink.slice(0, pipeIdx).trim() : rawLink;
  const pipePart = pipeIdx >= 0 ? rawLink.slice(pipeIdx + 1) : '';
  const api = (input.api || '').trim();
  const typeNum = Number(input.type ?? 0);

  const explicitScheme = normalizeDrmScheme(input.drmType);
  const explicitLicense = (input.drmLicense || '').trim() || api;
  if (explicitScheme && explicitLicense) {
    return {
      cleanLink,
      drm: enrichClearKey(explicitScheme, explicitLicense),
    };
  }

  if (typeNum === 7 && api) {
    if (api.includes('*')) {
      const starIdx = api.indexOf('*');
      const left = api.slice(0, starIdx);
      const right = api.slice(starIdx + 1);
      const leftScheme = normalizeDrmScheme(left);
      const rightScheme = normalizeDrmScheme(right);
      if (rightScheme) {
        return { cleanLink, drm: enrichClearKey(rightScheme, left) };
      }
      if (leftScheme) {
        return { cleanLink, drm: enrichClearKey(leftScheme, right) };
      }
    }
    return { cleanLink, drm: enrichClearKey('clearkey', api) };
  }

  if (pipePart.includes('drmScheme=') && pipePart.includes('drmLicense=')) {
    const params = new URLSearchParams(pipePart);
    const pipeScheme = normalizeDrmScheme(params.get('drmScheme'));
    const pipeLicense = (params.get('drmLicense') || '').trim();
    if (pipeScheme && pipeLicense) {
      return {
        cleanLink,
        drm: enrichClearKey(pipeScheme, pipeLicense),
      };
    }
  }

  return { cleanLink, drm: null };
}

export function detectMediaKind(
  rawUrl: string,
  contentType?: string
): CricifyMediaKind {
  const clean = (rawUrl || '').split('|')[0].trim();
  const lower = clean.toLowerCase();
  const ct = (contentType || '').toLowerCase();

  if (lower.startsWith('rtmp://')) return 'rtmp';
  if (lower.startsWith('rtsp://')) return 'rtsp';

  let pathname = '';
  try {
    pathname = new URL(clean).pathname.toLowerCase();
  } catch {
    pathname = lower.split('?')[0];
  }

  if (
    ct.includes('application/dash+xml') ||
    pathname.endsWith('.mpd') ||
    lower.includes('.mpd?')
  ) {
    return 'dash';
  }

  if (
    ct.includes('mpegurl') ||
    pathname.endsWith('.m3u8') ||
    pathname.endsWith('.php') ||
    pathname.endsWith('.txt') ||
    lower.includes('.m3u8')
  ) {
    return 'hls';
  }

  if (
    ct.startsWith('video/') ||
    pathname.endsWith('.mp4') ||
    pathname.endsWith('.webm') ||
    pathname.endsWith('.mkv') ||
    pathname.endsWith('.ts')
  ) {
    return 'progressive';
  }

  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    return 'embed';
  }

  return 'unknown';
}

function normalizeJsonPlaylistItem(
  raw: Record<string, unknown>,
  idx: number
): CricifyPlaylistItem | null {
  const link = String(raw.link ?? raw.url ?? '').trim();
  const name = String(raw.name ?? raw.title ?? '').trim();
  if (!link || !name) return null;

  return {
    id: String(raw.id ?? `item-${idx}`),
    name,
    link,
    groupTitle: String(raw.groupTitle ?? raw.group ?? 'All').trim() || 'All',
    logo: String(raw.logo ?? raw.tvgLogo ?? '').trim(),
    userAgent:
      typeof raw.userAgent === 'string' && raw.userAgent.trim()
        ? raw.userAgent.trim()
        : null,
    referrer:
      typeof raw.referrer === 'string' && raw.referrer.trim()
        ? raw.referrer.trim()
        : null,
    origin:
      typeof raw.origin === 'string' && raw.origin.trim()
        ? raw.origin.trim()
        : null,
    cookie:
      typeof raw.cookie === 'string' && raw.cookie.trim()
        ? raw.cookie.trim()
        : null,
    drmLicense:
      typeof raw.drmLicense === 'string' && raw.drmLicense.trim()
        ? raw.drmLicense.trim()
        : null,
    drmScheme:
      typeof raw.drmScheme === 'string' && raw.drmScheme.trim()
        ? raw.drmScheme.trim()
        : null,
  };
}

function parseM3uPlaylist(
  text: string,
  sourceUrl?: string
): CricifyPlaylistResult {
  const lines = text.split(/\r?\n/);
  const items: CricifyPlaylistItem[] = [];
  const groupsSet = new Set<string>(['All']);

  let pendingName: string | null = null;
  let pendingGroup: string | null = null;
  let pendingLogo: string | null = null;
  let pendingId: string | null = null;
  let pendingUserAgent: string | null = null;
  let pendingReferrer: string | null = null;
  let pendingOrigin: string | null = null;
  let pendingCookie: string | null = null;
  let pendingDrmLicense: string | null = null;
  let pendingDrmScheme: string | null = null;

  const resetPending = () => {
    pendingName = null;
    pendingGroup = null;
    pendingLogo = null;
    pendingId = null;
    pendingUserAgent = null;
    pendingReferrer = null;
    pendingOrigin = null;
    pendingCookie = null;
    pendingDrmLicense = null;
    pendingDrmScheme = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#')) {
      if (line.includes('inputstream.adaptive.license_type=')) {
        pendingDrmScheme = line
          .split('inputstream.adaptive.license_type=')[1]
          ?.trim() || null;
      } else if (line.includes('inputstream.adaptive.license_key=')) {
        pendingDrmLicense = line
          .split('inputstream.adaptive.license_key=')[1]
          ?.trim() || null;
      } else if (line.includes('http-referrer=')) {
        pendingReferrer = line.split('http-referrer=')[1]?.trim() || null;
      } else if (line.includes('http-user-agent=')) {
        pendingUserAgent = line.split('http-user-agent=')[1]?.trim() || null;
      } else if (line.includes('http-origin=')) {
        pendingOrigin = line.split('http-origin=')[1]?.trim() || null;
      } else if (line.startsWith('#EXTHTTP:')) {
        const jsonPart = line.slice('#EXTHTTP:'.length).trim();
        try {
          const obj = JSON.parse(jsonPart) as Record<string, unknown>;
          if (typeof obj.cookie === 'string') pendingCookie = obj.cookie;
          if (typeof obj.Cookie === 'string') pendingCookie = obj.Cookie;
          if (typeof obj['user-agent'] === 'string') {
            pendingUserAgent = obj['user-agent'];
          }
          if (typeof obj['User-Agent'] === 'string') {
            pendingUserAgent = obj['User-Agent'];
          }
          if (typeof obj.referer === 'string') pendingReferrer = obj.referer;
          if (typeof obj.Referer === 'string') pendingReferrer = obj.Referer;
        } catch {
          // ignore malformed #EXTHTTP metadata
        }
      } else if (line.startsWith('#EXTINF:')) {
        const logoMatch = line.match(/tvg-logo="(.*?)"/i);
        const groupMatch = line.match(/group-title="([^"]+)"/i);
        const idMatch = line.match(/tvg-id="(.*?)"/i);
        const nameMatch = line.match(/tvg-name="(.*?)"/i);
        const commaIdx = line.lastIndexOf(',');
        const tailName =
          commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';

        pendingLogo = logoMatch?.[1]?.trim() || null;
        pendingGroup = groupMatch?.[1]?.trim() || null;
        pendingId = idMatch?.[1]?.trim() || null;
        pendingName = tailName || nameMatch?.[1]?.trim() || null;
      }
      continue;
    }

    if (/^https?:\/\//i.test(line) && pendingName) {
      const groupTitle = pendingGroup || 'All';
      groupsSet.add(groupTitle);
      items.push({
        id: pendingId || `m3u-${items.length}`,
        name: pendingName,
        link: line,
        groupTitle,
        logo: pendingLogo || '',
        userAgent: pendingUserAgent,
        referrer: pendingReferrer,
        origin: pendingOrigin,
        cookie: pendingCookie,
        drmLicense: pendingDrmLicense,
        drmScheme: pendingDrmScheme,
      });
      resetPending();
    } else if (/^https?:\/\//i.test(line)) {
      resetPending();
    }
  }

  return {
    format: 'm3u',
    groups: Array.from(groupsSet),
    items,
    sourceUrl,
  };
}

export function parsePlaylist(
  rawText: string,
  options: { sourceUrl?: string; masterKeyB64?: string; _depth?: number } = {}
): CricifyPlaylistResult {
  const depth = options._depth ?? 0;
  if (depth > 3) {
    throw new Error('Maximum playlist unwrapping depth exceeded.');
  }

  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    return { format: 'm3u', groups: ['All'], items: [], sourceUrl: options.sourceUrl };
  }

  if (trimmed.startsWith(CRICIFY_PLAYLIST_PREFIX)) {
    const opened = playlistCipherOpen(trimmed, options.masterKeyB64);
    const inner = parsePlaylist(opened, {
      ...options,
      _depth: depth + 1,
    });
    return { ...inner, format: 'cfp1' };
  }

  if (trimmed.startsWith('[')) {
    const arr = JSON.parse(trimmed) as Array<Record<string, unknown>>;
    const items = arr
      .map((entry, idx) => normalizeJsonPlaylistItem(entry, idx))
      .filter((x): x is CricifyPlaylistItem => Boolean(x));
    const groups = Array.from(
      new Set(['All', ...items.map((i) => i.groupTitle)])
    );
    return {
      format: 'json_array',
      groups,
      items,
      sourceUrl: options.sourceUrl,
    };
  }

  if (trimmed.startsWith('{')) {
    const obj = JSON.parse(trimmed) as { channels?: Array<Record<string, unknown>> };
    const rawChannels = Array.isArray(obj.channels) ? obj.channels : [];
    const items = rawChannels
      .map((entry, idx) => normalizeJsonPlaylistItem(entry, idx))
      .filter((x): x is CricifyPlaylistItem => Boolean(x));
    const groups = Array.from(
      new Set(['All', ...items.map((i) => i.groupTitle)])
    );
    return {
      format: 'json_object',
      groups,
      items,
      sourceUrl: options.sourceUrl,
    };
  }

  if (!trimmed.startsWith('#') && trimmed.length > 78) {
    const decrypted = decryptLegacyPlaylistBlob(trimmed);
    if (decrypted) {
      const inner = parsePlaylist(decrypted, {
        ...options,
        _depth: depth + 1,
      });
      return { ...inner, format: 'legacy_aes' };
    }
  }

  return parseM3uPlaylist(trimmed, options.sourceUrl);
}

// --- Lin0 disguised media unpacker ---

const TAG_TIKTIK = asciiEncode('TIKTIK');
const TAG_TIKTIK_PX = asciiEncode('TIKTIKPX');
const TAG_TIKTIK_TSGZ = asciiEncode('TIKTIKTSGZ');
const TAG_TIKTIK_RAW = asciiEncode('TIKTIKRAW');
const TAG_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const TAG_RIFF = asciiEncode('RIFF');
const TAG_WEBP = asciiEncode('WEBP');
const TAG_EXIF = asciiEncode('EXIF');

export function isValidMpegTsAt(buf: Uint8Array, offset: number): boolean {
  if (offset < 0 || offset > buf.length - 188) return false;
  if (buf[offset] !== 0x47) return false;
  if (offset + 188 < buf.length && buf[offset + 188] !== 0x47) return false;
  return true;
}

function isWebpContainer(buf: Uint8Array): boolean {
  return (
    buf.length >= 12 &&
    bytesEqual(buf.subarray(0, 4), TAG_RIFF) &&
    bytesEqual(buf.subarray(8, 12), TAG_WEBP)
  );
}

function isPngContainer(buf: Uint8Array): boolean {
  return buf.length >= 8 && bytesEqual(buf.subarray(0, 8), TAG_PNG);
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function extractPayloadFromPngChunks(buf: Uint8Array): Uint8Array | null {
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Uint8Array[] = [];

  let pos = 8;
  while (pos + 12 <= buf.length) {
    const len = readUint32BE(buf, pos);
    const type = asciiDecode(buf.subarray(pos + 4, pos + 8));
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) break;

    if (type === 'IHDR' && len >= 13) {
      width = readUint32BE(buf, dataStart);
      height = readUint32BE(buf, dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }

    pos = dataEnd + 4;
  }

  if (
    width <= 0 ||
    height <= 0 ||
    bitDepth !== 8 ||
    (colorType !== 2 && colorType !== 6) ||
    idatChunks.length === 0
  ) {
    return null;
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const maxOut = (stride + 1) * height + 1024;
  let raw: Uint8Array;
  try {
    raw = unzlibSync(concatBytes(...idatChunks));
    if (raw.length > maxOut) return null;
  } catch {
    return null;
  }

  if (raw.length < (stride + 1) * height) return null;

  const rgbBytes = new Uint8Array(width * height * 3);
  let prevRow = new Uint8Array(stride);
  let outPos = 0;

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    const row = new Uint8Array(stride);

    for (let x = 0; x < stride; x++) {
      const val = raw[rowStart + 1 + x];
      const a = x >= bpp ? row[x - bpp] : 0;
      const b = prevRow[x];
      const c = x >= bpp ? prevRow[x - bpp] : 0;

      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paethPredictor(a, b, c)) & 0xff;
      row[x] = recon;
    }

    prevRow = row;
    for (let px = 0; px < width; px++) {
      const base = px * bpp;
      rgbBytes[outPos++] = row[base];
      rgbBytes[outPos++] = row[base + 1];
      rgbBytes[outPos++] = row[base + 2];
    }
  }

  if (
    rgbBytes.length < TAG_TIKTIK_RAW.length + 4 ||
    !bytesEqual(rgbBytes.subarray(0, TAG_TIKTIK_RAW.length), TAG_TIKTIK_RAW)
  ) {
    return null;
  }

  const payloadLen = readUint32BE(rgbBytes, TAG_TIKTIK_RAW.length);
  const payloadStart = TAG_TIKTIK_RAW.length + 4;
  if (payloadLen <= 0 || payloadStart + payloadLen > rgbBytes.length) {
    return null;
  }

  return rgbBytes.subarray(payloadStart, payloadStart + payloadLen);
}

function asInputView(input: Uint8Array, out: Uint8Array): Uint8Array {
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(input) && !Buffer.isBuffer(out)) {
    return Buffer.from(out.buffer, out.byteOffset, out.byteLength);
  }
  return out;
}

function isNonTsMediaOrText(buf: Uint8Array): boolean {
  if (buf.length >= 8) {
    // ISO BMFF / fMP4 / DASH segments (ftyp, styp, moof, sidx, emsg, free, mdat)
    const box = asciiDecode(buf.subarray(4, 8));
    if (
      box === 'ftyp' ||
      box === 'styp' ||
      box === 'moof' ||
      box === 'sidx' ||
      box === 'emsg' ||
      box === 'free' ||
      box === 'mdat'
    ) {
      return true;
    }
  }
  // WebM / Matroska EBML magic header
  if (
    buf.length >= 4 &&
    buf[0] === 0x1a &&
    buf[1] === 0x45 &&
    buf[2] === 0xdf &&
    buf[3] === 0xa3
  ) {
    return true;
  }
  // Leading text manifests / JSON / HTML / XML
  let start = 0;
  while (
    start < Math.min(buf.length, 32) &&
    (buf[start] === 0x20 ||
      buf[start] === 0x09 ||
      buf[start] === 0x0d ||
      buf[start] === 0x0a)
  ) {
    start++;
  }
  if (start < buf.length) {
    const ch = buf[start];
    if (ch === 0x7b || ch === 0x5b) {
      // '{' or '['
      return true;
    }
    const prefix = asciiDecode(buf.subarray(start, Math.min(buf.length, start + 16))).toLowerCase();
    if (
      prefix.startsWith('#extm3u') ||
      prefix.startsWith('<?xml') ||
      prefix.startsWith('<mpd') ||
      prefix.startsWith('<!doctype') ||
      prefix.startsWith('<html') ||
      prefix.startsWith('webvtt')
    ) {
      return true;
    }
  }
  return false;
}

export function stripDecoyMediaHeader<T extends Uint8Array>(buf: T): T | Uint8Array {
  if (!(buf instanceof Uint8Array) || buf.length < 10) return buf;

  const hasTikTikPx = indexOfBytes(buf, TAG_TIKTIK_PX, 0, Math.min(4096, buf.length)) !== -1;
  const webp = isWebpContainer(buf);
  const png = isPngContainer(buf);

  if (!webp && !png && !hasTikTikPx && isValidMpegTsAt(buf, 0)) {
    return buf;
  }

  // 1. WEBP EXIF chunk payload
  if (webp) {
    let pos = 12;
    while (pos <= buf.length - 8) {
      const chunkTag = buf.subarray(pos, pos + 4);
      const chunkLen = readUint32LE(buf, pos + 4);
      const dataStart = pos + 8;
      if (chunkLen > buf.length - dataStart) break;
      if (bytesEqual(chunkTag, TAG_EXIF) && chunkLen > 188 && isValidMpegTsAt(buf, dataStart)) {
        return asInputView(buf, buf.subarray(dataStart, dataStart + chunkLen));
      }
      pos = dataStart + chunkLen + (chunkLen & 1);
    }
  }

  // 2. PNG with TIKTIKPX or TIKTIKRAW steganography
  if (png) {
    const pxIdx = indexOfBytes(buf, TAG_TIKTIK_PX);
    if (pxIdx >= 0) {
      const afterPx = pxIdx + TAG_TIKTIK_PX.length;
      if (isValidMpegTsAt(buf, afterPx)) {
        return asInputView(buf, buf.subarray(afterPx));
      }
    }
    const pngExtracted = extractPayloadFromPngChunks(buf);
    if (pngExtracted && isValidMpegTsAt(pngExtracted, 0)) {
      return asInputView(buf, pngExtracted);
    }
  }

  // 3. TIKTIKTSGZ raw marker
  const tsgzIdx = indexOfBytes(buf, TAG_TIKTIK_TSGZ);
  if (tsgzIdx >= 0) {
    const after = tsgzIdx + TAG_TIKTIK_TSGZ.length;
    if (after < buf.length && buf[after] === 0x47) {
      return asInputView(buf, buf.subarray(after));
    }
  }

  // 4. TIKTIK + gzipped MPEG-TS
  const tikIdx = indexOfBytes(buf, TAG_TIKTIK);
  if (tikIdx >= 0) {
    const gzStart = tikIdx + TAG_TIKTIK.length;
    if (gzStart + 2 < buf.length && buf[gzStart] === 0x1f && buf[gzStart + 1] === 0x8b) {
      try {
        const inflated = gunzipSync(buf.subarray(gzStart));
        if (inflated.length >= 188 && inflated.length <= 24 * 1024 * 1024) {
          return asInputView(buf, inflated);
        }
      } catch {
        // fall through to generic scan
      }
    }
  }

  // 5. Fallback scan: skip known non-TS containers/text and require 3 consecutive sync bytes
  if (!webp && !png && isNonTsMediaOrText(buf)) {
    return buf;
  }

  const requireThree = buf.length >= 377;
  for (let i = 0; i <= buf.length - 188; i++) {
    if (buf[i] !== 0x47) continue;
    if (requireThree) {
      if (i + 376 < buf.length && buf[i + 188] === 0x47 && buf[i + 376] === 0x47) {
        return i === 0 ? buf : asInputView(buf, buf.subarray(i));
      }
    } else if (isValidMpegTsAt(buf, i)) {
      return i === 0 ? buf : asInputView(buf, buf.subarray(i));
    }
  }

  return buf;
}

export function rewriteCricifyHlsManifest(
  manifestText: string,
  manifestUrl: string,
  buildProxyUrl: (resolvedTargetUrl: string) => string
): string {
  const resolveTarget = (rawUri: string): string | null => {
    const clean = rawUri.trim();
    if (!clean || clean.startsWith('data:') || clean.startsWith('blob:')) {
      return null;
    }
    try {
      const target = new URL(clean, manifestUrl);
      if (target.protocol !== 'http:' && target.protocol !== 'https:') {
        return null;
      }
      return target.toString();
    } catch {
      return null;
    }
  };

  return manifestText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (full, rawUri: string) => {
          const resolved = resolveTarget(rawUri);
          return resolved ? `URI="${buildProxyUrl(resolved)}"` : full;
        });
      }

      const resolved = resolveTarget(trimmed);
      return resolved ? buildProxyUrl(resolved) : line;
    })
    .join('\n');
}

function escapeXmlAttrText(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Ensures an MPEG-DASH MPD fetched through our server proxy carries an explicit
 * absolute <BaseURL> pointing to the resolved upstream manifest directory so
 * Shaka Player can resolve relative SegmentTemplate/SegmentList URIs properly.
 */
export function rewriteCricifyDashManifest(
  mpdText: string,
  resolvedManifestUrl: string
): string {
  if (!mpdText || !resolvedManifestUrl) return mpdText;
  if (/<BaseURL[^>]*>\s*https?:\/\//i.test(mpdText)) {
    return mpdText;
  }
  let dirUrl = '';
  try {
    dirUrl = new URL('./', resolvedManifestUrl).toString();
  } catch {
    return mpdText;
  }
  if (!/^https?:\/\//i.test(dirUrl)) return mpdText;

  return mpdText.replace(/<MPD\b([^>]*)>/i, (full, attrs: string) => {
    return `<MPD${attrs}><BaseURL>${escapeXmlAttrText(dirUrl)}</BaseURL>`;
  });
}

