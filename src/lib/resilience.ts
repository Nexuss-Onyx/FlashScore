/**
 * Pure resilience helpers: per-host circuit breakers, HLS manifest micro-cache,
 * and deterministic exponential backoff. Zero Node-only dependencies so unit
 * tests and server bundles stay fast and portable.
 */

export type CircuitState = 'closed' | 'open' | 'half-open';

export interface CircuitSnapshot {
  host: string;
  state: CircuitState;
  consecutiveFailures: number;
  openedAt: number | null;
  lastError: string | null;
}

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  cooldownMs?: number;
}

export function classifyHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase() || 'unknown';
  } catch {
    return 'unknown';
  }
}

export function computeRetryDelayMs(
  attempt: number,
  baseMs = 250,
  maxMs = 5_000
): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const scaled = baseMs * Math.pow(2, safeAttempt);
  return Math.min(maxMs, Math.max(0, Math.round(scaled)));
}

interface HostEntry {
  state: CircuitState;
  consecutiveFailures: number;
  openedAt: number | null;
  lastError: string | null;
}

export class CircuitBreaker {
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly hosts = new Map<string, HostEntry>();

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = Math.max(1, options.failureThreshold ?? 4);
    this.cooldownMs = Math.max(500, options.cooldownMs ?? 12_000);
  }

  canRequest(host: string, now = Date.now()): boolean {
    const entry = this.hosts.get(host);
    if (!entry || entry.state === 'closed') return true;
    if (entry.state === 'open') {
      if (entry.openedAt !== null && now - entry.openedAt >= this.cooldownMs) {
        entry.state = 'half-open';
        return true;
      }
      return false;
    }
    // half-open allows one probe through
    return true;
  }

  recordSuccess(host: string): void {
    const entry = this.hosts.get(host);
    if (!entry) return;
    entry.state = 'closed';
    entry.consecutiveFailures = 0;
    entry.openedAt = null;
    entry.lastError = null;
  }

  recordFailure(host: string, reason?: string, now = Date.now()): void {
    let entry = this.hosts.get(host);
    if (!entry) {
      entry = {
        state: 'closed',
        consecutiveFailures: 0,
        openedAt: null,
        lastError: null,
      };
      this.hosts.set(host, entry);
    }
    entry.consecutiveFailures += 1;
    entry.lastError = reason ? reason.slice(0, 120) : entry.lastError;
    if (entry.state === 'half-open' || entry.consecutiveFailures >= this.failureThreshold) {
      entry.state = 'open';
      entry.openedAt = now;
    }
  }

  getState(host: string, now = Date.now()): CircuitState {
    const entry = this.hosts.get(host);
    if (!entry) return 'closed';
    if (entry.state === 'open' && entry.openedAt !== null && now - entry.openedAt >= this.cooldownMs) {
      return 'half-open';
    }
    return entry.state;
  }

  getSnapshot(now = Date.now()): CircuitSnapshot[] {
    const out: CircuitSnapshot[] = [];
    for (const [host, entry] of this.hosts.entries()) {
      const state = this.getState(host, now);
      if (state === 'closed' && entry.consecutiveFailures === 0) continue;
      out.push({
        host,
        state,
        consecutiveFailures: entry.consecutiveFailures,
        openedAt: entry.openedAt,
        lastError: entry.lastError,
      });
    }
    return out;
  }

  reset(): void {
    this.hosts.clear();
  }
}

export class CircuitOpenError extends Error {
  readonly host: string;
  constructor(host: string) {
    super(`Circuit open for upstream host: ${host}`);
    this.name = 'CircuitOpenError';
    this.host = host;
  }
}

interface ManifestEntry {
  body: string;
  expiresAt: number;
}

export class HlsManifestCache {
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly entries = new Map<string, ManifestEntry>();

  constructor(maxEntries = 24, ttlMs = 1_200) {
    this.maxEntries = Math.max(1, maxEntries);
    this.ttlMs = Math.max(100, ttlMs);
  }

  get(key: string, now = Date.now()): string | null {
    const hit = this.entries.get(key);
    if (!hit) return null;
    if (now >= hit.expiresAt) {
      this.entries.delete(key);
      return null;
    }
    // Refresh insertion order for simple LRU behavior
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.body;
  }

  set(key: string, body: string, now = Date.now()): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, { body, expiresAt: now + this.ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}
