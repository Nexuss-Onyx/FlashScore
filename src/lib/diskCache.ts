/**
 * HDD-friendly atomic disk snapshot cache for instant cold-boot hydration.
 * Writes are coalesced via debounce and committed using temp-file + rename so
 * sudden crashes or power loss never leave corrupt JSON behind.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface SnapshotRecord<T = unknown> {
  data: T;
  savedAt: number;
}

export interface DiskSnapshotOptions {
  dir?: string;
  fileName?: string;
  maxEntries?: number;
  maxAgeMs?: number;
  flushDelayMs?: number;
  maxBytes?: number;
}

export function resolveDefaultCacheDir(appDirName = 'flashscore-desktop'): string {
  const xdg = process.env.XDG_CACHE_HOME;
  if (xdg && path.isAbsolute(xdg)) {
    return path.join(xdg, appDirName);
  }
  const home = os.homedir();
  if (home && path.isAbsolute(home)) {
    return path.join(home, '.cache', appDirName);
  }
  return path.join(os.tmpdir(), appDirName);
}

export class DiskSnapshotCache {
  readonly filePath: string;
  private readonly dir: string;
  private readonly maxEntries: number;
  private readonly maxAgeMs: number;
  private readonly flushDelayMs: number;
  private readonly maxBytes: number;
  private readonly store = new Map<string, SnapshotRecord>();
  private loaded = false;
  private dirty = false;
  private flushTimer: NodeJS.Timeout | null = null;

  constructor(options: DiskSnapshotOptions = {}) {
    this.dir = options.dir || resolveDefaultCacheDir();
    this.filePath = path.join(this.dir, options.fileName || 'snapshot-cache-v1.json');
    this.maxEntries = Math.max(1, options.maxEntries ?? 96);
    this.maxAgeMs = Math.max(60_000, options.maxAgeMs ?? 6 * 60 * 60_000);
    this.flushDelayMs = Math.max(50, options.flushDelayMs ?? 4_000);
    this.maxBytes = Math.max(32_768, options.maxBytes ?? 2 * 1024 * 1024);
  }

  load(now = Date.now()): number {
    this.loaded = true;
    this.store.clear();
    try {
      if (!fs.existsSync(this.filePath)) return 0;
      const stat = fs.statSync(this.filePath);
      if (stat.size <= 0 || stat.size > this.maxBytes * 2) return 0;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, SnapshotRecord>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 0;
      for (const [k, rec] of Object.entries(parsed)) {
        if (
          rec &&
          typeof rec === 'object' &&
          typeof rec.savedAt === 'number' &&
          now - rec.savedAt <= this.maxAgeMs &&
          rec.data !== undefined
        ) {
          this.store.set(k, rec);
        }
      }
      this.prune(now);
      return this.store.size;
    } catch {
      // Corrupt or unreadable snapshot must never break server startup
      return 0;
    }
  }

  get<T>(key: string, maxAgeMs?: number, now = Date.now()): SnapshotRecord<T> | null {
    if (!this.loaded) this.load(now);
    const rec = this.store.get(key) as SnapshotRecord<T> | undefined;
    if (!rec) return null;
    const limit = maxAgeMs ?? this.maxAgeMs;
    if (now - rec.savedAt > limit) {
      this.store.delete(key);
      return null;
    }
    return rec;
  }

  set<T>(key: string, data: T, now = Date.now()): void {
    if (!this.loaded) this.load(now);
    this.store.set(key, { data, savedAt: now });
    this.prune(now);
    this.dirty = true;
    this.scheduleFlush();
  }

  delete(key: string): boolean {
    if (!this.loaded) this.load();
    const removed = this.store.delete(key);
    if (removed) {
      this.dirty = true;
      this.scheduleFlush();
    }
    return removed;
  }

  entries(): IterableIterator<[string, SnapshotRecord]> {
    if (!this.loaded) this.load();
    return this.store.entries();
  }

  clear(): void {
    this.store.clear();
    this.dirty = false;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    try {
      if (fs.existsSync(this.filePath)) fs.unlinkSync(this.filePath);
    } catch {
      // Ignore cleanup errors
    }
  }

  get size(): number {
    return this.store.size;
  }

  private prune(now = Date.now()): void {
    for (const [k, rec] of this.store.entries()) {
      if (now - rec.savedAt > this.maxAgeMs) {
        this.store.delete(k);
      }
    }
    if (this.store.size > this.maxEntries) {
      const sorted = Array.from(this.store.entries()).sort((a, b) => a[1].savedAt - b[1].savedAt);
      const drop = this.store.size - this.maxEntries;
      for (let i = 0; i < drop; i++) {
        this.store.delete(sorted[i][0]);
      }
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushNow();
    }, this.flushDelayMs);
    this.flushTimer.unref?.();
  }

  flushNow(): boolean {
    if (!this.dirty) return false;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      let obj: Record<string, SnapshotRecord> = {};
      for (const [k, v] of this.store.entries()) {
        obj[k] = v;
      }
      let serialized = JSON.stringify(obj);
      if (Buffer.byteLength(serialized, 'utf8') > this.maxBytes) {
        // Trim oldest half to stay strictly under disk budget
        const sorted = Array.from(this.store.entries())
          .sort((a, b) => b[1].savedAt - a[1].savedAt)
          .slice(0, Math.max(4, Math.floor(this.store.size / 2)));
        this.store.clear();
        obj = {};
        for (const [k, v] of sorted) {
          this.store.set(k, v);
          obj[k] = v;
        }
        serialized = JSON.stringify(obj);
      }
      const tmpPath = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, serialized, 'utf8');
      fs.renameSync(tmpPath, this.filePath);
      this.dirty = false;
      return true;
    } catch {
      return false;
    }
  }
}
