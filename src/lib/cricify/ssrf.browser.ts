/**
 * Browser / Android WebView shim for ./ssrf.ts.
 * Performs strict URL scheme & literal private-IP checks synchronously; on Tauri
 * Android, the native Rust loopback proxy enforces full DNS + IP SSRF checks.
 */

export type LookupAllFn = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

export class InvalidExternalUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidExternalUrlError';
  }
}

export function isBlockedIpAddress(ip: string): boolean {
  const lower = (ip || '').trim().toLowerCase();
  if (!lower) return true;
  if (lower === 'localhost' || lower === '::1' || lower === '::') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) {
    return true;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
  }
  return false;
}

export function assertSafeExternalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL((rawUrl || '').trim());
  } catch {
    throw new InvalidExternalUrlError('Invalid external URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new InvalidExternalUrlError('Only HTTP and HTTPS URLs are permitted.');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new SsrfBlockedError('Blocked local or private host.');
  }
  if (isBlockedIpAddress(host)) {
    throw new SsrfBlockedError('Blocked private or reserved IP address.');
  }
  return parsed;
}

export async function resolveAndAssertSafeUrl(rawUrl: string): Promise<URL> {
  return assertSafeExternalUrl(rawUrl);
}

export interface SafeFetchOptions extends RequestInit {
  timeoutMs?: number;
  maxRedirects?: number;
  fetchFn?: typeof fetch;
  lookupFn?: LookupAllFn;
}

export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions = {}
): Promise<Response> {
  const { timeoutMs = 8_000, fetchFn = fetch, maxRedirects: _mr, lookupFn: _lf, ...init } = options;
  assertSafeExternalUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(rawUrl, {
      ...init,
      signal: init.signal ?? controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}
