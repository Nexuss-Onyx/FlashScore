/**
 * Safe Tauri v2 desktop bridge + Eco/Smooth performance profile helpers.
 * Falls back gracefully when running in a standard browser tab.
 */

export type PerfMode = 'auto' | 'smooth' | 'eco';

export interface DesktopServerStatus {
  url: string;
  port: number;
  running: boolean;
  healthy: boolean;
  restarts: number;
  lastError: string | null;
}

const PERF_MODE_KEY = 'flashscore_perf_mode_v1';

let androidMediaOriginCache = '';

export function setAndroidMediaOrigin(origin: string): void {
  const clean = origin.trim().replace(/\/+$/, '');
  if (clean) {
    androidMediaOriginCache = clean;
  }
}

export function getAndroidMediaOrigin(): string {
  if (androidMediaOriginCache) return androidMediaOriginCache;
  if (typeof window !== 'undefined' && window.__FLASHSCORE_NATIVE_BRIDGE__?.base) {
    return window.__FLASHSCORE_NATIVE_BRIDGE__.base.trim().replace(/\/+$/, '');
  }
  return '';
}

export function qualifyMediaUrl(url: string, explicitOrigin?: string): string {
  if (!url || !url.startsWith('/api/')) return url;
  const base = (explicitOrigin ?? getAndroidMediaOrigin()).trim().replace(/\/+$/, '');
  if (!base) return url;
  return `${base}${url}`;
}

export function isAndroidApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.__FLASHSCORE_NATIVE_BRIDGE__?.token) return true;
  return isTauriRuntime() && /android/i.test(navigator.userAgent || '');
}

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ ||
      (window as unknown as Record<string, unknown>).__TAURI__
  );
}

export function isDesktopTauri(): boolean {
  return isTauriRuntime() && !isAndroidApp();
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const mod = await import('@tauri-apps/api/core');
  return mod.invoke<T>(cmd, args);
}

export async function getDesktopServerStatus(): Promise<DesktopServerStatus | null> {
  if (!isDesktopTauri()) return null;
  try {
    return await tauriInvoke<DesktopServerStatus>('get_server_status');
  } catch {
    return null;
  }
}

export async function restartDesktopServer(): Promise<DesktopServerStatus | null> {
  if (!isDesktopTauri()) return null;
  return tauriInvoke<DesktopServerStatus>('restart_local_server');
}

export async function clearAllCaches(): Promise<boolean> {
  try {
    if (isAndroidApp()) {
      const res = await fetch('/api/admin/cache/clear', { method: 'POST' });
      return res.ok;
    }
    if (isDesktopTauri()) {
      await tauriInvoke('clear_desktop_cache');
      return true;
    }
    const res = await fetch('/api/admin/cache/clear', { method: 'POST' });
    return res.ok;
  } catch {
    return false;
  }
}

export async function setDesktopAlwaysOnTop(enabled: boolean): Promise<boolean> {
  if (!isDesktopTauri()) return false;
  try {
    await tauriInvoke('set_always_on_top', { enabled });
    return true;
  } catch {
    return false;
  }
}

export async function openStreamInExternalPlayer(
  url: string,
  title?: string
): Promise<{ ok: boolean; player?: string; error?: string }> {
  if (!isDesktopTauri()) {
    return { ok: false, error: 'External player launch is available in the Linux desktop app.' };
  }
  try {
    const absUrl = /^https?:\/\//i.test(url)
      ? url
      : new URL(url, window.location.origin).toString();
    const player = await tauriInvoke<string>('open_in_external_player', {
      url: absUrl,
      title: title || 'FlashScore Live',
    });
    return { ok: true, player };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function loadPerfMode(): PerfMode {
  try {
    const raw = localStorage.getItem(PERF_MODE_KEY);
    if (raw === 'auto' || raw === 'smooth' || raw === 'eco') return raw;
  } catch {
    // ignore
  }
  return 'auto';
}

export function savePerfMode(mode: PerfMode): void {
  try {
    localStorage.setItem(PERF_MODE_KEY, mode);
  } catch {
    // ignore
  }
}

export function resolveEffectiveEcoMode(mode: PerfMode): boolean {
  if (mode === 'eco') return true;
  if (mode === 'smooth') return false;
  if (typeof window === 'undefined') return false;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const cores = navigator.hardwareConcurrency || 8;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 8;
  return Boolean(reducedMotion || cores <= 4 || mem <= 4);
}

export function applyPerfModeAttribute(mode: PerfMode): boolean {
  const eco = resolveEffectiveEcoMode(mode);
  if (typeof document !== 'undefined') {
    if (eco) document.documentElement.setAttribute('data-perf', 'low');
    else document.documentElement.removeAttribute('data-perf');
  }
  return eco;
}
