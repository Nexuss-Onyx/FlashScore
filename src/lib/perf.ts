import type { MatchListItem, ScoresResponse } from './types';

export const SCORES_STORAGE_PREFIX = 'flashscore_scores_cache_v1:';
export const SCORES_STORAGE_MAX_AGE_MS = 15 * 60_000;
const SOON_KICKOFF_WINDOW_MS = 20 * 60_000;

export function hasUpcomingKickoffSoon(
  matches: Pick<MatchListItem, 'state' | 'date'>[],
  nowMs: number = Date.now(),
  windowMs: number = SOON_KICKOFF_WINDOW_MS
): boolean {
  return matches.some((m) => {
    if (m.state !== 'pre') return false;
    const t = Date.parse(m.date);
    if (!Number.isFinite(t)) return false;
    const diff = t - nowMs;
    return diff >= -5 * 60_000 && diff <= windowMs;
  });
}

/**
 * Adaptive client-side polling interval for the scoreboard.
 * Avoids hammering upstream APIs when there are no live games.
 */
export function getScoresPollIntervalMs(
  matches: Pick<MatchListItem, 'state' | 'date'>[],
  isToday: boolean,
  nowMs: number = Date.now()
): number | null {
  if (!isToday) return null;
  if (matches.some((m) => m.state === 'in')) return 10_000;
  if (hasUpcomingKickoffSoon(matches, nowMs)) return 20_000;
  return 60_000;
}

/**
 * Adaptive server-side cache TTL for a league scoreboard.
 * Paired with Stale-While-Revalidate (SWR), visitors always get an instant
 * response while background refreshes stay respectful to upstream APIs.
 */
export function getScoresCacheTtlMs(
  matches: Pick<MatchListItem, 'state' | 'date'>[],
  isToday: boolean,
  hasError = false,
  nowMs: number = Date.now()
): number {
  if (hasError) return 3_000;
  if (!isToday) return 120_000;
  if (matches.some((m) => m.state === 'in')) return 8_000;
  if (hasUpcomingKickoffSoon(matches, nowMs)) return 15_000;
  return 45_000;
}

/**
 * Determines whether a fresh scores payload represents a total upstream outage
 * (every requested league failed and zero matches returned).
 */
export function isTotalScoresFailure(
  payload: Pick<ScoresResponse, 'matches' | 'leaguesWithErrors'>,
  totalLeagueCount: number
): boolean {
  return (
    payload.matches.length === 0 &&
    Array.isArray(payload.leaguesWithErrors) &&
    payload.leaguesWithErrors.length >= totalLeagueCount &&
    totalLeagueCount > 0
  );
}

/**
 * Prevents a transient total failure from wiping out already-displayed fixtures.
 */
export function shouldAcceptScoresPayload(
  prevMatches: MatchListItem[],
  nextPayload: ScoresResponse,
  totalLeagueCount: number
): boolean {
  if (nextPayload.matches.length > 0) return true;
  if (isTotalScoresFailure(nextPayload, totalLeagueCount)) {
    return false;
  }
  if (prevMatches.length > 0 && nextPayload.leaguesWithErrors && nextPayload.leaguesWithErrors.length > 0) {
    return false;
  }
  return true;
}

interface StoredScoresEnvelope {
  savedAt: number;
  payload: ScoresResponse;
}

export function loadCachedScoresFromStorage(
  dateKey: string,
  maxAgeMs: number = SCORES_STORAGE_MAX_AGE_MS,
  nowMs: number = Date.now()
): ScoresResponse | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(`${SCORES_STORAGE_PREFIX}${dateKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredScoresEnvelope>;
    if (!parsed || typeof parsed.savedAt !== 'number' || !parsed.payload) return null;
    if (nowMs - parsed.savedAt > maxAgeMs) return null;
    if (!Array.isArray(parsed.payload.matches) || parsed.payload.date !== dateKey) return null;
    return parsed.payload;
  } catch {
    return null;
  }
}

export function saveCachedScoresToStorage(
  dateKey: string,
  payload: ScoresResponse,
  nowMs: number = Date.now()
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!Array.isArray(payload.matches) || payload.matches.length === 0) return;
    const envelope: StoredScoresEnvelope = { savedAt: nowMs, payload };
    localStorage.setItem(`${SCORES_STORAGE_PREFIX}${dateKey}`, JSON.stringify(envelope));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

/**
 * Picks the best supported HTTP encoding from Accept-Encoding.
 */
export function selectCompressionEncoding(acceptEncodingHeader: string | undefined): 'br' | 'gzip' | null {
  if (!acceptEncodingHeader) return null;
  const header = acceptEncodingHeader.toLowerCase();
  if (/\bbr\b/.test(header)) return 'br';
  if (/\bgzip\b/.test(header)) return 'gzip';
  return null;
}

/**
 * Returns true for MIME types that benefit from text compression.
 */
export function isCompressibleContentType(contentType: string | undefined): boolean {
  if (!contentType) return false;
  const ct = contentType.toLowerCase();
  if (ct.includes('text/event-stream')) return false;
  return (
    ct.includes('application/json') ||
    ct.includes('text/') ||
    ct.includes('application/javascript') ||
    ct.includes('application/xml') ||
    ct.includes('image/svg+xml') ||
    ct.includes('application/manifest+json')
  );
}
