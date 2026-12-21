import dns from 'node:dns/promises';
import net from 'node:net';

export class SsrfBlockedError extends Error {
  readonly statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

export class InvalidExternalUrlError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'InvalidExternalUrlError';
  }
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  '169.254.169.254',
]);

function ipv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let out = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    out = (out << 8) | n;
  }
  return out >>> 0;
}

function inCidr4(ipNum: number, base: string, prefixLen: number): boolean {
  const baseNum = ipv4ToUint32(base);
  if (baseNum === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipNum & mask) === (baseNum & mask);
}

export function isPrivateOrReservedIpv4(ip: string): boolean {
  const n = ipv4ToUint32(ip);
  if (n === null) return true;
  return (
    inCidr4(n, '0.0.0.0', 8) || // "this" network
    inCidr4(n, '10.0.0.0', 8) || // RFC1918
    inCidr4(n, '100.64.0.0', 10) || // CGNAT RFC6598
    inCidr4(n, '127.0.0.0', 8) || // loopback
    inCidr4(n, '169.254.0.0', 16) || // link-local / cloud metadata
    inCidr4(n, '172.16.0.0', 12) || // RFC1918
    inCidr4(n, '192.0.0.0', 24) || // IETF protocol assignments
    inCidr4(n, '192.0.2.0', 24) || // TEST-NET-1
    inCidr4(n, '192.88.99.0', 24) || // 6to4 relay anycast
    inCidr4(n, '192.168.0.0', 16) || // RFC1918
    inCidr4(n, '198.18.0.0', 15) || // benchmarking
    inCidr4(n, '198.51.100.0', 24) || // TEST-NET-2
    inCidr4(n, '203.0.113.0', 24) || // TEST-NET-3
    inCidr4(n, '224.0.0.0', 4) || // multicast
    inCidr4(n, '240.0.0.0', 4) // reserved / broadcast
  );
}

function expandIpv6Groups(raw: string): number[] | null {
  const zoneIdx = raw.indexOf('%');
  const clean = (zoneIdx >= 0 ? raw.slice(0, zoneIdx) : raw).toLowerCase();

  // Check for embedded IPv4 tail (e.g. ::ffff:127.0.0.1)
  const lastColon = clean.lastIndexOf(':');
  let embeddedIpv4Hi = -1;
  let embeddedIpv4Lo = -1;
  let v6Part = clean;

  if (lastColon >= 0 && clean.slice(lastColon + 1).includes('.')) {
    const v4Str = clean.slice(lastColon + 1);
    const v4Num = ipv4ToUint32(v4Str);
    if (v4Num === null) return null;
    embeddedIpv4Hi = (v4Num >>> 16) & 0xffff;
    embeddedIpv4Lo = v4Num & 0xffff;
    v6Part = clean.slice(0, lastColon);
    if (v6Part.endsWith(':')) {
      v6Part += '0';
    }
  }

  const sides = v6Part.split('::');
  if (sides.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const nums: number[] = [];
    for (const tok of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
      nums.push(parseInt(tok, 16));
    }
    return nums;
  };

  const left = parseSide(sides[0]);
  if (!left) return null;

  const tailCount = embeddedIpv4Hi >= 0 ? 2 : 0;
  let groups: number[];

  if (sides.length === 2) {
    const right = parseSide(sides[1]);
    if (!right) return null;
    const missing = 8 - tailCount - left.length - right.length;
    if (missing < 1) return null;
    groups = [...left, ...Array<number>(missing).fill(0), ...right];
  } else {
    if (left.length + tailCount !== 8) return null;
    groups = left;
  }

  if (embeddedIpv4Hi >= 0) {
    groups.push(embeddedIpv4Hi, embeddedIpv4Lo);
  }
  return groups.length === 8 ? groups : null;
}

export function isPrivateOrReservedIpv6(ip: string): boolean {
  const groups = expandIpv6Groups(ip);
  if (!groups) return true;

  const isAllZero = groups.every((g) => g === 0);
  if (isAllZero) return true; // ::

  // ::1 loopback
  if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return true;

  // ::ffff:0:0/96 IPv4-mapped IPv6 or 64:ff9b::/96 NAT64 or ::/96 IPv4-compat
  const isV4Mapped =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    (groups[5] === 0xffff || groups[5] === 0);
  const isNat64 =
    groups[0] === 0x0064 &&
    groups[1] === 0xff9b &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0;

  if (isV4Mapped || isNat64) {
    const hi = groups[6];
    const lo = groups[7];
    const v4 = `${(hi >>> 8) & 0xff}.${hi & 0xff}.${(lo >>> 8) & 0xff}.${lo & 0xff}`;
    return isPrivateOrReservedIpv4(v4);
  }

  // Unique local fc00::/7
  if ((groups[0] & 0xfe00) === 0xfc00) return true;
  // Link-local fe80::/10
  if ((groups[0] & 0xffc0) === 0xfe80) return true;
  // Site-local deprecated fec0::/10
  if ((groups[0] & 0xffc0) === 0xfec0) return true;
  // Multicast ff00::/8
  if ((groups[0] & 0xff00) === 0xff00) return true;
  // Documentation 2001:db8::/32
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;

  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, '').split('%')[0];
  const ver = net.isIP(clean);
  if (ver === 4) return isPrivateOrReservedIpv4(clean);
  if (ver === 6) return isPrivateOrReservedIpv6(clean);
  return true;
}

export interface SafeUrlOptions {
  allowHttp?: boolean;
}

export function assertSafeExternalUrl(rawUrl: string, options: SafeUrlOptions = {}): URL {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new InvalidExternalUrlError('Missing external URL.');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new InvalidExternalUrlError('Malformed external URL.');
  }

  const allowHttp = options.allowHttp !== false;
  if (parsed.protocol !== 'https:' && (!allowHttp || parsed.protocol !== 'http:')) {
    throw new SsrfBlockedError('Unsupported URL scheme.');
  }

  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError('Embedded URL credentials are not permitted.');
  }

  const rawHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!rawHost) {
    throw new InvalidExternalUrlError('Missing URL hostname.');
  }

  if (
    BLOCKED_HOSTNAMES.has(rawHost) ||
    rawHost.endsWith('.localhost') ||
    rawHost.endsWith('.local') ||
    rawHost.endsWith('.internal') ||
    rawHost.endsWith('.arpa')
  ) {
    throw new SsrfBlockedError('Target host is not permitted.');
  }

  const ipVer = net.isIP(rawHost.split('%')[0]);
  if (ipVer !== 0 && isPrivateOrReservedIp(rawHost)) {
    throw new SsrfBlockedError('Private or reserved IP targets are not permitted.');
  }

  return parsed;
}

export type LookupAllFn = (
  hostname: string,
  options: { all: true }
) => Promise<Array<{ address: string; family: number }>>;

export async function resolveAndAssertSafeUrl(
  rawUrl: string,
  options: SafeUrlOptions & { lookupFn?: LookupAllFn } = {}
): Promise<URL> {
  const parsed = assertSafeExternalUrl(rawUrl, options);
  const host = parsed.hostname.replace(/^\[|\]$/g, '').split('%')[0];
  if (net.isIP(host) !== 0) {
    return parsed;
  }

  const lookupFn: LookupAllFn =
    options.lookupFn ??
    ((hostname, opts) => dns.lookup(hostname, { ...opts, verbatim: true }));

  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookupFn(host, { all: true });
  } catch {
    throw new SsrfBlockedError('Target hostname could not be resolved.');
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new SsrfBlockedError('Target hostname resolved to no addresses.');
  }

  for (const rec of records) {
    if (!rec?.address || isPrivateOrReservedIp(rec.address)) {
      throw new SsrfBlockedError('Resolved target IP is private or reserved.');
    }
  }

  return parsed;
}

export interface SafeFetchOptions extends RequestInit {
  timeoutMs?: number;
  maxRedirects?: number;
  allowHttp?: boolean;
  fetchFn?: typeof fetch;
  lookupFn?: LookupAllFn;
}

function stripSensitiveHeadersOnOriginChange(
  headersInit: HeadersInit | undefined,
  prevOrigin: string,
  nextOrigin: string
): Headers {
  const out = new Headers(headersInit);
  if (prevOrigin !== nextOrigin) {
    out.delete('authorization');
    out.delete('cookie');
    out.delete('x-test');
  }
  return out;
}

export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions = {}
): Promise<Response> {
  const {
    timeoutMs = 10_000,
    maxRedirects = 5,
    allowHttp = true,
    fetchFn = fetch,
    lookupFn,
    ...requestInit
  } = options;

  let currentUrl = (
    await resolveAndAssertSafeUrl(rawUrl, { allowHttp, lookupFn })
  ).toString();
  let currentHeaders = new Headers(requestInit.headers);
  let method = (requestInit.method || 'GET').toUpperCase();
  let body = requestInit.body;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (requestInit.signal) {
    if (requestInit.signal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      requestInit.signal.addEventListener('abort', () => controller.abort(), {
        once: true,
      });
    }
  }

  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const response = await fetchFn(currentUrl, {
        ...requestInit,
        method,
        headers: currentHeaders,
        body: method === 'GET' || method === 'HEAD' ? undefined : body,
        redirect: 'manual',
        signal: controller.signal,
      });

      const isRedirect =
        response.status >= 300 &&
        response.status < 400 &&
        response.headers.has('location');

      if (!isRedirect) {
        return response;
      }

      if (hop === maxRedirects) {
        throw new Error('Too many redirects from upstream host.');
      }

      const location = response.headers.get('location') || '';
      const resolvedNext = new URL(location, currentUrl);
      const prevOrigin = new URL(currentUrl).origin;
      const safeNext = await resolveAndAssertSafeUrl(resolvedNext.toString(), {
        allowHttp,
        lookupFn,
      });

      currentHeaders = stripSensitiveHeadersOnOriginChange(
        currentHeaders,
        prevOrigin,
        safeNext.origin
      );
      if (
        response.status === 301 ||
        response.status === 302 ||
        response.status === 303
      ) {
        if (method !== 'GET' && method !== 'HEAD') {
          method = 'GET';
          body = undefined;
        }
      }
      currentUrl = safeNext.toString();
    }

    throw new Error('Redirect resolution failed.');
  } finally {
    clearTimeout(timer);
  }
}
