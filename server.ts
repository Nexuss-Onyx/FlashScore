import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import {
  ALL_NEWS_CLUBS,
  articleMatchesClub,
  BBC_TOURNAMENT_MAP,
  buildHlsProxyUrl,
  buildTeamMatchAliases,
  classifyMatchVideoCategory,
  computeMatchDetailSignature,
  extractDailymotionHlsClip,
  extractEspnMediaArticlesForMatch,
  extractGoalHighlighterMoments,
  findMatchingBbcEventUrn,
  findPlSdpMatch,
  formatDateKey,
  getAdaptiveMatchTtlMs,
  hasConfirmedLineups,
  isAllowedHlsUpstreamUrl,
  isInLineupWindow,
  isValidBbcEventUrn,
  isValidDateKey,
  isValidEventId,
  isValidLeagueSlug,
  LEAGUE_MAP,
  LEAGUES,
  LIVE_FOOTBALL_CHANNELS,
  mergeAndDedupeNews,
  mergeAndSortMatchVideos,
  NEWS_MORE_CLUBS,
  NEWS_TOP6_CLUBS,
  normalizeBbcLineups,
  normalizeEspnClipPayload,
  normalizeEspnNews,
  normalizePlayerLookupKey,
  normalizePlPulseLiveVideos,
  normalizeScoreboard,
  normalizeStandings,
  normalizeSummary,
  normalizeTeamProfile,
  parseBbcRssNews,
  parseEspnAthleteCareerSeasons,
  parseEspnAthleteGameLog,
  parseEspnAthleteSplits,
  parseWikidataCareerClubs,
  playerMatchesName,
  rewriteHlsManifest,
  sanitizePortraitUrl,
} from './src/lib/football.ts';
import type {
  LeagueSlug,
  LiveStreamsResponse,
  MatchDetailPayload,
  MatchListItem,
  MatchTeamRoster,
  MatchVideoClip,
  MatchVideosResponse,
  NewsArticle,
  NewsCategoriesResponse,
  NewsCategoryHighlight,
  NewsResponse,
  NewsSource,
  PlayerCareerClub,
  PlayerProfilePayload,
  ScoresResponse,
  StandingsResponse,
  TeamProfilePayload,
} from './src/lib/types.ts';
import {
  buildCricifyProxyUrl,
  createCricifyRouter,
  getDefaultCricifyClient,
  isValidCricifySlug,
  matchCricifyChannels,
  matchCricifyEvents,
  matchCricifyPlaylistVideos,
  parseStreamPipeHeaders,
  selectCricifyVodCategories,
} from './src/lib/cricify/index.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Hardcoded upstream base URLs (no user-supplied URLs)
const ESPN_SITE_BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const ESPN_WEB_BASE = 'https://site.web.api.espn.com/apis/common/v3/sports/soccer';
const ESPN_V2_BASE = 'https://site.api.espn.com/apis/v2/sports/soccer';
const BBC_CDN_BASE = 'https://web-cdn.api.bbci.co.uk/wc-poll-data/container';
const BBC_SPORT_RSS_URL = 'https://feeds.bbci.co.uk/sport/football/rss.xml';
const PL_SDP_BASE = 'https://sdp-prem-prod.premier-league-prod.pulselive.com/api/v1';
const PL_CONTENT_VIDEO_URL = 'https://footballapi.pulselive.com/content/PremierLeague/video/en';
const DAILYMOTION_API_BASE = 'https://api.dailymotion.com/videos';
const DAILYMOTION_META_BASE = 'https://www.dailymotion.com/player/metadata/video';
const WIKI_API_BASE = 'https://en.wikipedia.org/w/api.php';
const WIKI_REST_BASE = 'https://en.wikipedia.org/api/rest_v1/page/summary';
const WIKIDATA_API_BASE = 'https://www.wikidata.org/w/api.php';
const WIKIDATA_ENTITY_BASE = 'https://www.wikidata.org/wiki/Special:EntityData';
const UPSTREAM_TIMEOUT_MS = 5000;
const BBC_TIMEOUT_MS = 3500;
const WIKI_TIMEOUT_MS = 4500;

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
  cachedAt: number;
}

const cache = new Map<string, CacheEntry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();
// Remember ESPN eventId -> BBC event URN to avoid re-scanning fixtures on every poll
const bbcUrnCache = new Map<string, { urn: string | null; checkedAt: number }>();
// Long-lived player headshot cache (normalized name -> HTTPS portrait URL or '')
const photoCache = new Map<string, { url: string; cachedAt: number }>();
const PHOTO_TTL_MS = 24 * 60 * 60_000;
const PHOTO_MISS_TTL_MS = 10 * 60_000;

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs = UPSTREAM_TIMEOUT_MS,
  extraHeaders?: Record<string, string>
): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const isWikimedia = url.includes('wikipedia.org') || url.includes('wikidata.org');
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': isWikimedia
          ? 'FlashScoreFootballViewer/1.0 (https://github.com/flashscore-viewer; contact@flashscore-viewer.example)'
          : 'Mozilla/5.0 (compatible; FlashScore/1.0)',
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
        ...extraHeaders,
      },
    });
    if (!res.ok) {
      throw new Error(`Upstream HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(url: string, timeoutMs = UPSTREAM_TIMEOUT_MS): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; FlashScore/1.0)',
        Accept: 'application/xml, application/atom+xml, text/xml, */*',
        'Cache-Control': 'no-cache',
      },
    });
    if (!res.ok) {
      throw new Error(`Upstream HTTP ${res.status}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function cachedFetch<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
  forceFresh = false
): Promise<{ data: T; stale: boolean }> {
  const now = Date.now();
  const existing = cache.get(key) as CacheEntry<T> | undefined;
  if (!forceFresh && existing && now < existing.expiresAt) {
    return { data: existing.data, stale: false };
  }

  let promise = inflight.get(key) as Promise<T> | undefined;
  if (!promise || forceFresh) {
    const nextPromise = loader()
      .then((fresh) => {
        cache.set(key, {
          data: fresh,
          cachedAt: Date.now(),
          expiresAt: Date.now() + ttlMs,
        });
        return fresh;
      })
      .finally(() => {
        if (inflight.get(key) === nextPromise) {
          inflight.delete(key);
        }
      });
    inflight.set(key, nextPromise);
    promise = nextPromise;
  }

  try {
    const data = await promise;
    return { data, stale: false };
  } catch (err) {
    if (existing) {
      return { data: existing.data, stale: true };
    }
    throw err;
  }
}

function getLeagueScoreboardUrl(league: LeagueSlug, dateKey: string): string {
  const base = `${ESPN_SITE_BASE}/${encodeURIComponent(league)}/scoreboard`;
  return `${base}?dates=${encodeURIComponent(dateKey)}&limit=100`;
}

function getMatchSummaryUrl(league: LeagueSlug, eventId: string): string {
  return `${ESPN_SITE_BASE}/${encodeURIComponent(league)}/summary?event=${encodeURIComponent(eventId)}`;
}

function getStandingsUrl(league: LeagueSlug): string {
  return `${ESPN_V2_BASE}/${encodeURIComponent(league)}/standings`;
}

function getTeamRosterUrl(league: LeagueSlug, teamId: string): string {
  return `${ESPN_SITE_BASE}/${encodeURIComponent(league)}/teams/${encodeURIComponent(teamId)}/roster`;
}

function getTeamScheduleUrl(league: LeagueSlug, teamId: string): string {
  return `${ESPN_SITE_BASE}/${encodeURIComponent(league)}/teams/${encodeURIComponent(teamId)}/schedule`;
}

function getBbcFixturesUrl(league: LeagueSlug, isoDate: string): string {
  const slug = BBC_TOURNAMENT_MAP[league];
  const urn = `urn:bbc:sportsdata:football:tournament:${slug}`;
  const d = encodeURIComponent(isoDate);
  return `${BBC_CDN_BASE}/sport-data-scores-fixtures?selectedEndDate=${d}&selectedStartDate=${d}&todayDate=${d}&urn=${encodeURIComponent(urn)}`;
}

function getBbcLineupsUrl(eventUrn: string): string {
  return `${BBC_CDN_BASE}/match-lineups?urn=${encodeURIComponent(eventUrn)}`;
}

function isValidTeamId(value: string): boolean {
  return /^\d{1,10}$/.test(value);
}

function toIsoDateOnly(isoTimestamp: string): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return d.toISOString().slice(0, 10);
}

async function fetchBbcFixtures(league: LeagueSlug, isoDate: string): Promise<any | null> {
  const cacheKey = `bbc-fx:${league}:${isoDate}`;
  try {
    const res = await cachedFetch<any>(
      cacheKey,
      25_000,
      () => fetchJsonWithTimeout(getBbcFixturesUrl(league, isoDate), BBC_TIMEOUT_MS),
      false
    );
    return res.data;
  } catch {
    return null;
  }
}

async function resolveBbcLineups(
  detail: MatchDetailPayload,
  forceFresh: boolean
): Promise<{ home: MatchTeamRoster | null; away: MatchTeamRoster | null } | null> {
  const cacheKey = `bbc-ln:${detail.league}:${detail.id}`;
  const cachedUrn = bbcUrnCache.get(cacheKey);
  let urn: string | null = null;

  if (cachedUrn && (cachedUrn.urn || Date.now() - cachedUrn.checkedAt < 180_000)) {
    urn = cachedUrn.urn;
  } else {
    const isoDate = toIsoDateOnly(detail.date);
    const fx = await fetchBbcFixtures(detail.league, isoDate);
    if (fx) {
      urn = findMatchingBbcEventUrn(
        fx,
        [detail.home.name, detail.home.shortName],
        [detail.away.name, detail.away.shortName],
        detail.date
      );
      bbcUrnCache.set(cacheKey, { urn, checkedAt: Date.now() });
    }
  }

  if (!urn || !isValidBbcEventUrn(urn)) return null;

  try {
    const res = await cachedFetch<any>(
      `bbc-lineup:${urn}`,
      1_000,
      () => fetchJsonWithTimeout(getBbcLineupsUrl(urn!), BBC_TIMEOUT_MS),
      forceFresh
    );
    const normalized = normalizeBbcLineups(res.data, detail.home, detail.away);
    if (normalized.home || normalized.away) {
      return normalized;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchLeagueScores(
  league: LeagueSlug,
  dateKey: string,
  forceFresh = false
): Promise<{ matches: MatchListItem[]; stale: boolean }> {
  const todayKey = formatDateKey(new Date());
  const ttlMs = dateKey === todayKey ? 900 : 90_000;
  const cacheKey = `sb:${league}:${dateKey}`;
  const res = await cachedFetch<MatchListItem[]>(
    cacheKey,
    ttlMs,
    async () => {
      const raw = await fetchJsonWithTimeout(getLeagueScoreboardUrl(league, dateKey));
      return normalizeScoreboard(raw, LEAGUE_MAP[league]);
    },
    forceFresh
  );
  return { matches: res.data, stale: res.stale };
}

async function fetchMatchDetail(
  league: LeagueSlug,
  eventId: string,
  forceFresh = false
): Promise<{ detail: MatchDetailPayload; stale: boolean }> {
  const cacheKey = `sum:${league}:${eventId}`;
  const existing = cache.get(cacheKey) as CacheEntry<MatchDetailPayload> | undefined;
  const ttlMs = getAdaptiveMatchTtlMs(existing?.data);

  const res = await cachedFetch<MatchDetailPayload>(
    cacheKey,
    ttlMs,
    async () => {
      const raw = await fetchJsonWithTimeout(getMatchSummaryUrl(league, eventId));
      const detail = normalizeSummary(raw, LEAGUE_MAP[league], eventId);

      // Fast-path Opta lineups via BBC CDN when ESPN rosters are missing or still empty
      const needsLineups = !hasConfirmedLineups(detail);
      const shouldCheckBbc =
        needsLineups &&
        (detail.state === 'in' ||
          detail.state === 'post' ||
          isInLineupWindow(detail.date));

      if (shouldCheckBbc) {
        const bbcRosters = await resolveBbcLineups(detail, forceFresh);
        if (bbcRosters) {
          detail.rosters = {
            home: bbcRosters.home || detail.rosters.home,
            away: bbcRosters.away || detail.rosters.away,
          };
        }
      } else if (
        detail.rosters.home &&
        detail.rosters.away &&
        (!detail.rosters.home.formation || !detail.rosters.away.formation) &&
        (detail.state === 'in' || isInLineupWindow(detail.date))
      ) {
        // Fill missing formation string from BBC if ESPN dropped players without formation
        const bbcRosters = await resolveBbcLineups(detail, false);
        if (bbcRosters?.home?.formation && !detail.rosters.home.formation) {
          detail.rosters.home.formation = bbcRosters.home.formation;
          detail.rosters.home.manager = detail.rosters.home.manager || bbcRosters.home.manager;
        }
        if (bbcRosters?.away?.formation && !detail.rosters.away.formation) {
          detail.rosters.away.formation = bbcRosters.away.formation;
          detail.rosters.away.manager = detail.rosters.away.manager || bbcRosters.away.manager;
        }
      }

      return detail;
    },
    forceFresh
  );

  // If existing cached entry already lacks lineups in the lineup window, keep adaptive TTL tight
  const effectiveEntry = cache.get(cacheKey) as CacheEntry<MatchDetailPayload> | undefined;
  if (effectiveEntry) {
    const targetTtl = getAdaptiveMatchTtlMs(effectiveEntry.data);
    effectiveEntry.expiresAt = Math.min(effectiveEntry.expiresAt, effectiveEntry.cachedAt + targetTtl);
  }

  return { detail: { ...res.data, stale: res.stale }, stale: res.stale };
}

async function fetchLeagueStandings(league: LeagueSlug): Promise<{ standings: StandingsResponse; stale: boolean }> {
  const cacheKey = `tbl:${league}`;
  const res = await cachedFetch<StandingsResponse>(cacheKey, 180_000, async () => {
    const raw = await fetchJsonWithTimeout(getStandingsUrl(league));
    return normalizeStandings(raw, LEAGUE_MAP[league]);
  });
  return { standings: { ...res.data, stale: res.stale }, stale: res.stale };
}

async function fetchWikiSummary(title: string): Promise<any | null> {
  const safeTitle = title.trim().replace(/\s+/g, '_');
  if (!safeTitle) return null;
  const cacheKey = `wiki-sum:${safeTitle.toLowerCase()}`;
  try {
    const res = await cachedFetch<any | null>(cacheKey, 6 * 60 * 60_000, async () => {
      try {
        return await fetchJsonWithTimeout(
          `${WIKI_REST_BASE}/${encodeURIComponent(safeTitle)}`,
          WIKI_TIMEOUT_MS
        );
      } catch {
        return null;
      }
    });
    return res.data;
  } catch {
    return null;
  }
}

async function fetchWikiLabels(qids: string[]): Promise<Record<string, string>> {
  const clean = Array.from(new Set(qids.filter((q) => /^Q\d+$/.test(q)))).slice(0, 28);
  if (clean.length === 0) return {};
  const cacheKey = `wd-lbl:${clean.sort().join('|')}`;
  try {
    const res = await cachedFetch<Record<string, string>>(cacheKey, 24 * 60 * 60_000, async () => {
      const data = await fetchJsonWithTimeout(
        `${WIKIDATA_API_BASE}?action=wbgetentities&ids=${encodeURIComponent(clean.join('|'))}&props=labels&languages=en&format=json`,
        WIKI_TIMEOUT_MS
      );
      const out: Record<string, string> = {};
      for (const [id, ent] of Object.entries<any>(data?.entities || {})) {
        const lbl = ent?.labels?.en?.value;
        if (typeof lbl === 'string') out[id] = lbl;
      }
      return out;
    });
    return res.data;
  } catch {
    return {};
  }
}

async function fetchWikidataEntity(qid: string): Promise<any | null> {
  if (!/^Q\d+$/.test(qid)) return null;
  const cacheKey = `wd-ent:${qid}`;
  try {
    const res = await cachedFetch<any | null>(cacheKey, 12 * 60 * 60_000, async () => {
      try {
        const j = await fetchJsonWithTimeout(`${WIKIDATA_ENTITY_BASE}/${qid}.json`, WIKI_TIMEOUT_MS);
        return j?.entities?.[qid] || null;
      } catch {
        return null;
      }
    });
    return res.data;
  } catch {
    return null;
  }
}

async function fetchWikiBatchThumbs(titles: string[]): Promise<{ ok: boolean; thumbs: Map<string, string> }> {
  const thumbs = new Map<string, string>();
  const unique = Array.from(new Set(titles.map((t) => t.trim()).filter(Boolean))).slice(0, 45);
  if (unique.length === 0) return { ok: true, thumbs };

  // Wikipedia limits titles param to 50 per request
  try {
    const url = `${WIKI_API_BASE}?action=query&titles=${encodeURIComponent(unique.join('|'))}&prop=pageimages&piprop=thumbnail&pithumbsize=200&pilimit=50&redirects=1&format=json`;
    const data = await fetchJsonWithTimeout(url, WIKI_TIMEOUT_MS);
    const normalizedMap = new Map<string, string>();
    for (const n of data?.query?.normalized || []) {
      if (n?.from && n?.to) normalizedMap.set(String(n.from), String(n.to));
    }
    const redirectMap = new Map<string, string>();
    for (const r of data?.query?.redirects || []) {
      if (r?.from && r?.to) redirectMap.set(String(r.from), String(r.to));
    }
    const pageByTitle = new Map<string, string>();
    for (const page of Object.values<any>(data?.query?.pages || {})) {
      const thumb = sanitizePortraitUrl(page?.thumbnail?.source);
      if (page?.title && thumb) {
        pageByTitle.set(String(page.title), thumb);
      }
    }

    for (const original of unique) {
      let cur = original;
      for (let i = 0; i < 4; i++) {
        const nextNorm = normalizedMap.get(cur);
        if (nextNorm) {
          cur = nextNorm;
          continue;
        }
        const nextRedir = redirectMap.get(cur);
        if (nextRedir) {
          cur = nextRedir;
          continue;
        }
        break;
      }
      const found = pageByTitle.get(cur);
      if (found) thumbs.set(original, found);
    }
    return { ok: true, thumbs };
  } catch {
    // Transient failure — signal ok:false so callers never poison photoCache
    return { ok: false, thumbs };
  }
}

async function fetchBatchedPlayerPhotos(names: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  const result: Record<string, string> = {};
  const missing: string[] = [];

  for (const raw of names.slice(0, 60)) {
    const clean = String(raw || '').trim();
    if (!clean || clean.length < 3 || clean.length > 80) continue;
    const key = normalizePlayerLookupKey(clean);
    if (!key) continue;
    const cached = photoCache.get(key);
    const ttl = cached?.url ? PHOTO_TTL_MS : PHOTO_MISS_TTL_MS;
    if (cached && now - cached.cachedAt < ttl) {
      if (cached.url) result[clean] = cached.url;
    } else {
      missing.push(clean);
    }
  }

  const stillMissing: string[] = [];
  for (let i = 0; i < missing.length; i += 40) {
    const chunk = missing.slice(i, i + 40);
    const direct = await fetchWikiBatchThumbs(chunk);
    for (const name of chunk) {
      const url = direct.thumbs.get(name) || '';
      if (url) {
        photoCache.set(normalizePlayerLookupKey(name), { url, cachedAt: now });
        result[name] = url;
      } else if (direct.ok) {
        stillMissing.push(name);
      }
    }
  }

  // Retry confirmed misses with "(footballer)" disambiguation in chunks of 25
  for (let i = 0; i < stillMissing.length; i += 25) {
    const chunk = stillMissing.slice(i, i + 25);
    const disambigTitles = chunk.map((n) => `${n} (footballer)`);
    const disambig = await fetchWikiBatchThumbs(disambigTitles);
    for (const name of chunk) {
      const url = disambig.thumbs.get(`${name} (footballer)`) || '';
      if (url) {
        photoCache.set(normalizePlayerLookupKey(name), { url, cachedAt: now });
        result[name] = url;
      } else if (disambig.ok) {
        photoCache.set(normalizePlayerLookupKey(name), { url: '', cachedAt: now });
      }
    }
  }

  return result;
}

async function fetchTeamProfile(league: LeagueSlug, teamId: string): Promise<TeamProfilePayload> {
  const cacheKey = `team:${league}:${teamId}`;
  const res = await cachedFetch<TeamProfilePayload>(cacheKey, 600_000, async () => {
    const [rosterRes, schedRes, infoRes] = await Promise.allSettled([
      fetchJsonWithTimeout(getTeamRosterUrl(league, teamId)),
      fetchJsonWithTimeout(getTeamScheduleUrl(league, teamId)),
      fetchJsonWithTimeout(`${ESPN_SITE_BASE}/${encodeURIComponent(league)}/teams/${encodeURIComponent(teamId)}`),
    ]);
    const rawRoster = rosterRes.status === 'fulfilled' ? rosterRes.value : null;
    const rawSchedule = schedRes.status === 'fulfilled' ? schedRes.value : null;
    const rawInfo = infoRes.status === 'fulfilled' ? infoRes.value?.team : null;
    if (!rawRoster && !rawSchedule && !rawInfo) {
      throw new Error('Team data unavailable');
    }

    const profile = normalizeTeamProfile(rawRoster, rawSchedule, LEAGUE_MAP[league], teamId);
    if (rawInfo?.nickname) profile.nickname = String(rawInfo.nickname);
    if (!profile.standingSummary && rawInfo?.standingSummary) {
      profile.standingSummary = String(rawInfo.standingSummary);
    }
    if (!profile.recordSummary && rawInfo?.record?.items?.[0]?.summary) {
      profile.recordSummary = String(rawInfo.record.items[0].summary);
    }

    // Enrich club bio, founded year, stadium, and verified head coach via Wikipedia/Wikidata
    const wikiCandidates = [
      `${profile.name} F.C.`,
      profile.name,
      `${profile.name} (football club)`,
    ];
    let wikiSum: any = null;
    for (const title of wikiCandidates) {
      const candidate = await fetchWikiSummary(title);
      if (candidate?.extract && /football|soccer|club|liga|serie|bundesliga|ligue/i.test(`${candidate.description || ''} ${candidate.extract}`)) {
        wikiSum = candidate;
        break;
      }
    }

    if (wikiSum) {
      const firstSentence = String(wikiSum.extract || '').split(/(?<=\.)\s+/).slice(0, 2).join(' ');
      if (firstSentence) profile.summary = firstSentence;
      const qid = typeof wikiSum.wikibase_item === 'string' ? wikiSum.wikibase_item : '';
      if (qid) {
        const ent = await fetchWikidataEntity(qid);
        if (ent?.claims) {
          const foundedRaw = String(ent.claims.P571?.[0]?.mainsnak?.datavalue?.value?.time || '');
          if (foundedRaw.length >= 5) profile.founded = foundedRaw.slice(1, 5);
          const stadiumId = ent.claims.P115?.[0]?.mainsnak?.datavalue?.value?.id;
          // Prefer current head coach entry (no end date P582)
          const coachClaims: any[] = Array.isArray(ent.claims.P286) ? ent.claims.P286 : [];
          const activeCoachClaim = coachClaims.find((c) => !c?.qualifiers?.P582) || coachClaims[coachClaims.length - 1];
          const coachId = activeCoachClaim?.mainsnak?.datavalue?.value?.id;
          const cityId = ent.claims.P159?.[0]?.mainsnak?.datavalue?.value?.id;
          const labels = await fetchWikiLabels([stadiumId, coachId, cityId].filter(Boolean));
          if (stadiumId && labels[stadiumId]) profile.venue = labels[stadiumId];
          if (coachId && labels[coachId]) profile.manager = labels[coachId];
          if (cityId && labels[cityId]) profile.city = labels[cityId];
        }
      }
    }

    // Attach cached/fresh player headshots to squad members
    if (profile.squad.length > 0) {
      const photos = await fetchBatchedPlayerPhotos(profile.squad.slice(0, 40).map((p) => p.name));
      for (const p of profile.squad) {
        if (photos[p.name]) p.headshot = photos[p.name];
      }
    }

    profile.available = profile.squad.length > 0 || profile.fixtures.length > 0 || Boolean(profile.summary);
    return profile;
  });
  return res.data;
}

async function resolveEspnAthleteIdFromTeam(
  league: LeagueSlug,
  teamId: string,
  playerName: string
): Promise<string | null> {
  if (!isValidTeamId(teamId) || !playerName) return null;
  try {
    const profile = await fetchTeamProfile(league, teamId);
    const hit = profile.squad.find((p) => playerMatchesName(p.name, playerName) || playerMatchesName(p.shortName, playerName));
    return hit && /^\d{1,10}$/.test(hit.id) ? hit.id : null;
  } catch {
    return null;
  }
}

async function fetchPlayerProfile(
  league: LeagueSlug,
  rawPlayerKey: string,
  opts: { name?: string; teamId?: string; club?: string }
): Promise<PlayerProfilePayload> {
  let espnId = /^\d{1,10}$/.test(rawPlayerKey) ? rawPlayerKey : '';
  const fallbackName = String(opts.name || '').trim();

  if (!espnId && opts.teamId && fallbackName) {
    const resolved = await resolveEspnAthleteIdFromTeam(league, opts.teamId, fallbackName);
    if (resolved) espnId = resolved;
  }

  const cacheKey = espnId ? `ply:espn:${espnId}` : `ply:name:${league}:${normalizePlayerLookupKey(fallbackName)}`;
  const res = await cachedFetch<PlayerProfilePayload>(cacheKey, 20 * 60_000, async () => {
    const [bioRes, ovRes, stRes, glRes] = espnId
      ? await Promise.allSettled([
          fetchJsonWithTimeout(`${ESPN_WEB_BASE}/athletes/${encodeURIComponent(espnId)}`),
          fetchJsonWithTimeout(`${ESPN_WEB_BASE}/athletes/${encodeURIComponent(espnId)}/overview`),
          fetchJsonWithTimeout(`${ESPN_WEB_BASE}/athletes/${encodeURIComponent(espnId)}/stats`),
          fetchJsonWithTimeout(`${ESPN_WEB_BASE}/athletes/${encodeURIComponent(espnId)}/gamelog`),
        ])
      : [
          { status: 'rejected' as const, reason: null },
          { status: 'rejected' as const, reason: null },
          { status: 'rejected' as const, reason: null },
          { status: 'rejected' as const, reason: null },
        ];

    const ath = bioRes.status === 'fulfilled' ? bioRes.value?.athlete : null;
    const rawOverview = ovRes.status === 'fulfilled' ? ovRes.value : null;
    const rawStats = stRes.status === 'fulfilled' ? stRes.value : null;
    const rawGameLog = glRes.status === 'fulfilled' ? glRes.value : null;

    const fullName = String(ath?.displayName || ath?.fullName || fallbackName).trim();
    const shortName = String(ath?.shortName || fullName).trim();

    let headshot = sanitizePortraitUrl(ath?.headshot?.href);
    let description: string | undefined;
    let bio: string | undefined;
    let careerClubs: PlayerCareerClub[] = [];

    if (fullName) {
      let wikiSum = await fetchWikiSummary(fullName);
      const isFootballer = (s: any) =>
        Boolean(s?.extract) &&
        /footballer|soccer|midfielder|defender|forward|striker|goalkeeper|winger|premier league|la liga|serie a|bundesliga|ligue 1/i.test(
          `${s.description || ''} ${s.extract || ''}`
        );

      if (!isFootballer(wikiSum)) {
        const alt = await fetchWikiSummary(`${fullName} (footballer)`);
        if (isFootballer(alt)) wikiSum = alt;
        else wikiSum = null;
      }

      if (wikiSum) {
        if (!headshot) {
          const wThumb = sanitizePortraitUrl(wikiSum?.thumbnail?.source || wikiSum?.originalimage?.source);
          if (wThumb) headshot = wThumb;
        }
        if (wikiSum.description) description = String(wikiSum.description);
        if (wikiSum.extract) {
          bio = String(wikiSum.extract).split(/(?<=\.)\s+/).slice(0, 2).join(' ');
        }
        const qid = typeof wikiSum.wikibase_item === 'string' ? wikiSum.wikibase_item : '';
        if (qid) {
          const ent = await fetchWikidataEntity(qid);
          const p54: any[] = Array.isArray(ent?.claims?.P54) ? ent.claims.P54 : [];
          if (p54.length > 0) {
            const teamQids = p54.map((c) => c?.mainsnak?.datavalue?.value?.id).filter(Boolean);
            const labels = await fetchWikiLabels(teamQids);
            careerClubs = parseWikidataCareerClubs(p54, labels);
          }
        }
      }
    }

    const seasonSplits = parseEspnAthleteSplits(rawOverview);
    const careerSeasons = parseEspnAthleteCareerSeasons(rawStats);
    const recentGames = parseEspnAthleteGameLog(rawGameLog);

    const hasUsefulData = Boolean(
      ath ||
        bio ||
        seasonSplits.length > 0 ||
        careerSeasons.length > 0 ||
        careerClubs.length > 0 ||
        recentGames.length > 0
    );

    const teamLogo = sanitizePortraitUrl(
      ath?.team?.logos?.[0]?.href || ath?.team?.logo || ''
    ) || undefined;

    return {
      id: espnId || rawPlayerKey,
      league,
      name: fullName || 'Unknown player',
      shortName: shortName || fullName || 'Player',
      jersey: String(ath?.jersey ?? ''),
      position: String(ath?.position?.displayName || ath?.position?.name || ''),
      teamId: ath?.team?.id ? String(ath.team.id) : opts.teamId,
      teamName: ath?.team?.displayName ? String(ath.team.displayName) : opts.club,
      teamLogo,
      headshot: headshot || undefined,
      description,
      bio,
      age: typeof ath?.age === 'number' ? ath.age : undefined,
      dob: typeof ath?.displayDOB === 'string' ? ath.displayDOB : undefined,
      height: typeof ath?.displayHeight === 'string' ? ath.displayHeight : undefined,
      weight: typeof ath?.displayWeight === 'string' ? ath.displayWeight : undefined,
      nationality: typeof ath?.citizenship === 'string' ? ath.citizenship : undefined,
      seasonSplits,
      careerSeasons,
      careerClubs,
      recentGames,
      available: hasUsefulData,
      updatedAt: new Date().toISOString(),
    };
  });

  return res.data;
}

// Keep lightweight periodic eviction for old cache keys
setInterval(() => {
  const cutoff = Date.now() - 30 * 60_000;
  for (const [key, entry] of cache.entries()) {
    if (entry.cachedAt < cutoff) {
      cache.delete(key);
    }
  }
  const urnCutoff = Date.now() - 6 * 60 * 60_000;
  for (const [key, entry] of bbcUrnCache.entries()) {
    if (entry.checkedAt < urnCutoff) {
      bbcUrnCache.delete(key);
    }
  }
}, 5 * 60_000).unref();

// Adaptive SSE Subscriber registry per match (single shared fast poll per active match)
interface MatchStreamChannel {
  league: LeagueSlug;
  eventId: string;
  clients: Set<Response>;
  timer?: NodeJS.Timeout;
  lastSignature: string;
  lastIntervalMs: number;
}

const streamChannels = new Map<string, MatchStreamChannel>();

function computeNextPollMs(detail: MatchDetailPayload): number | null {
  if (detail.state === 'post') return null;
  if (detail.state === 'in') return 1_000;
  if (!hasConfirmedLineups(detail) && isInLineupWindow(detail.date)) return 1_000;
  return 5_000;
}

function scheduleNextPoll(channelKey: string, delayMs: number) {
  const ch = streamChannels.get(channelKey);
  if (!ch || ch.clients.size === 0) return;
  if (ch.timer) clearTimeout(ch.timer);
  ch.lastIntervalMs = delayMs;
  ch.timer = setTimeout(() => {
    void pollChannel(channelKey);
  }, delayMs);
}

async function pollChannel(channelKey: string) {
  const ch = streamChannels.get(channelKey);
  if (!ch || ch.clients.size === 0) return;
  let nextDelay: number | null = 6_000;
  try {
    const { detail } = await fetchMatchDetail(ch.league, ch.eventId, false);
    const sig = computeMatchDetailSignature(detail);
    if (sig !== ch.lastSignature) {
      ch.lastSignature = sig;
      const frame = `event: update\ndata: ${JSON.stringify(detail)}\n\n`;
      for (const client of ch.clients) {
        try {
          client.write(frame);
        } catch {
          ch.clients.delete(client);
        }
      }
    } else {
      const hb = `event: heartbeat\ndata: ${JSON.stringify({ updatedAt: detail.updatedAt, state: detail.state })}\n\n`;
      for (const client of ch.clients) {
        try {
          client.write(hb);
        } catch {
          ch.clients.delete(client);
        }
      }
    }
    nextDelay = computeNextPollMs(detail);
  } catch {
    nextDelay = Math.min(10_000, ch.lastIntervalMs || 6_000);
  }

  if (nextDelay != null && ch.clients.size > 0) {
    scheduleNextPoll(channelKey, nextDelay);
  } else if (ch.timer) {
    clearTimeout(ch.timer);
    ch.timer = undefined;
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  app.get('/api/leagues', (_req: Request, res: Response) => {
    res.json({ leagues: LEAGUES });
  });

  app.get('/api/scores', async (req: Request, res: Response) => {
    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    const forceFresh = req.query.fresh === '1';
    const dateKey = rawDate ? (isValidDateKey(rawDate) ? rawDate : '') : formatDateKey(new Date());
    if (!dateKey) {
      res.status(400).json({ error: 'Invalid date format. Expected YYYYMMDD.' });
      return;
    }

    const rawLeague = typeof req.query.league === 'string' ? req.query.league.trim() : 'all';
    const targetLeagues: LeagueSlug[] =
      rawLeague === 'all' || !rawLeague
        ? LEAGUES.map((l) => l.slug)
        : isValidLeagueSlug(rawLeague)
          ? [rawLeague]
          : [];

    if (targetLeagues.length === 0) {
      res.status(400).json({ error: 'Unsupported league parameter.' });
      return;
    }

    const results = await Promise.allSettled(
      targetLeagues.map((slug) => fetchLeagueScores(slug, dateKey, forceFresh))
    );

    const matches: MatchListItem[] = [];
    const leaguesWithErrors: string[] = [];
    let anyStale = false;

    results.forEach((result, i) => {
      if (result.status === 'fulfilled') {
        matches.push(...result.value.matches);
        if (result.value.stale) anyStale = true;
      } else {
        leaguesWithErrors.push(targetLeagues[i]);
      }
    });

    // Sort: live first, then upcoming (by kickoff ascending), then finished (by kickoff descending)
    const stateOrder = { in: 0, pre: 1, post: 2 };
    matches.sort((a, b) => {
      const sDiff = stateOrder[a.state] - stateOrder[b.state];
      if (sDiff !== 0) return sDiff;
      const tA = Date.parse(a.date) || 0;
      const tB = Date.parse(b.date) || 0;
      return a.state === 'post' ? tB - tA : tA - tB;
    });

    const payload: ScoresResponse = {
      date: dateKey,
      league: rawLeague || 'all',
      matches,
      liveCount: matches.filter((m) => m.state === 'in').length,
      updatedAt: new Date().toISOString(),
      stale: anyStale || undefined,
      leaguesWithErrors: leaguesWithErrors.length > 0 ? leaguesWithErrors : undefined,
    };

    res.setHeader('Cache-Control', 'no-store');
    res.json(payload);
  });

  app.get('/api/match/:league/:eventId', async (req: Request, res: Response) => {
    const league = String(req.params.league || '');
    const eventId = String(req.params.eventId || '');
    const forceFresh = req.query.fresh === '1';

    if (!isValidLeagueSlug(league)) {
      res.status(400).json({ error: 'Unsupported league.' });
      return;
    }
    if (!isValidEventId(eventId)) {
      res.status(400).json({ error: 'Invalid match identifier.' });
      return;
    }

    try {
      const { detail } = await fetchMatchDetail(league, eventId, forceFresh);
      res.setHeader('Cache-Control', 'no-store');
      res.json(detail);
    } catch {
      res.status(502).json({ error: 'Unable to load match data right now. Please try again.' });
    }
  });

  app.get('/api/match/:league/:eventId/videos', async (req: Request, res: Response) => {
    const league = String(req.params.league || '');
    const eventId = String(req.params.eventId || '');
    const forceFresh = req.query.fresh === '1';

    if (!isValidLeagueSlug(league)) {
      res.status(400).json({ error: 'Unsupported league.' });
      return;
    }
    if (!isValidEventId(eventId)) {
      res.status(400).json({ error: 'Invalid match identifier.' });
      return;
    }

    try {
      const { detail } = await fetchMatchDetail(league, eventId, forceFresh);
      const ttlMs = detail.state === 'in' ? 6_000 : detail.state === 'post' ? 30_000 : 60_000;

      // 1. Structured ESPN Team Media API (filtered strictly by API `categories`: eventId or both teamIds)
      const fetchEspnTeamClips = async (): Promise<MatchVideoClip[]> => {
        const teamIds = [detail.home.id, detail.away.id].filter((id) => /^\d+$/.test(id));
        if (teamIds.length === 0) return [];
        const feedResults = await Promise.allSettled(
          teamIds.map((tid) =>
            cachedFetch(
              `espn-team-media:${league}:${tid}`,
              ttlMs,
              () =>
                fetchJsonWithTimeout(
                  `${ESPN_SITE_BASE}/${league}/news?team=${encodeURIComponent(tid)}&limit=25`,
                  3500
                ),
              forceFresh
            )
          )
        );
        const allArticles = feedResults.flatMap((r) =>
          r.status === 'fulfilled' && Array.isArray(r.value.data?.articles)
            ? r.value.data.articles
            : []
        );
        const candidates = extractEspnMediaArticlesForMatch(
          allArticles,
          eventId,
          detail.home.id,
          detail.away.id
        ).slice(0, 8);
        if (candidates.length === 0) return [];

        const resolved = await Promise.allSettled(
          candidates.map((cand) =>
            cachedFetch(
              `espn-clip:${cand.id}`,
              300_000,
              () => fetchJsonWithTimeout(cand.clipApiUrl, 3000)
            )
          )
        );
        const out: MatchVideoClip[] = [];
        resolved.forEach((r, idx) => {
          if (r.status !== 'fulfilled') return;
          const clip = normalizeEspnClipPayload(r.value.data, candidates[idx]);
          if (clip) out.push(clip);
        });
        return out;
      };

      // 2. Official Premier League PulseLive + SDP API (filtered strictly by SDP_FOOTBALL_MATCH / TEAM refs)
      const fetchPremierLeagueClips = async (): Promise<MatchVideoClip[]> => {
        if (league !== 'eng.1') return [];
        const plHeaders = {
          Origin: 'https://www.premierleague.com',
          Referer: 'https://www.premierleague.com/',
        };
        const matchDate = detail.date ? new Date(detail.date) : new Date();
        const seasonYear =
          matchDate.getUTCMonth() >= 6 ? matchDate.getUTCFullYear() : matchDate.getUTCFullYear() - 1;

        const { data: sdpMatches } = await cachedFetch(
          `pl-sdp-mw-pool:${seasonYear}`,
          300_000,
          async () => {
            const weeks = [14, 15, 16, 17, 18, 19, 20];
            const resWeeks = await Promise.allSettled(
              weeks.map((wk) =>
                fetchJsonWithTimeout(
                  `${PL_SDP_BASE}/competitions/8/seasons/${seasonYear}/matchweeks/${wk}/matches`,
                  3000,
                  plHeaders
                )
              )
            );
            return resWeeks.flatMap((r) =>
              r.status === 'fulfilled' && Array.isArray(r.value?.data) ? r.value.data : []
            );
          }
        );

        const sdpMatch = findPlSdpMatch(
          sdpMatches,
          detail.home.name,
          detail.home.shortName,
          detail.away.name,
          detail.away.shortName,
          detail.date
        );
        if (!sdpMatch) return [];

        const queries = [
          `${PL_CONTENT_VIDEO_URL}?references=${encodeURIComponent(`SDP_FOOTBALL_MATCH:${sdpMatch.matchId}`)}&pageSize=12`,
          ...(sdpMatch.homeTeamId
            ? [
                `${PL_CONTENT_VIDEO_URL}?references=${encodeURIComponent(`SDP_FOOTBALL_TEAM:${sdpMatch.homeTeamId}`)}&pageSize=12`,
              ]
            : []),
        ];
        const vidResults = await Promise.allSettled(
          queries.map((q, idx) =>
            cachedFetch(
              `pl-vid:${sdpMatch.matchId}:${idx}`,
              ttlMs,
              () => fetchJsonWithTimeout(q, 3500, plHeaders),
              forceFresh
            )
          )
        );
        const items = vidResults.flatMap((r) =>
          r.status === 'fulfilled' && Array.isArray(r.value.data?.content) ? r.value.data.content : []
        );
        return normalizePlPulseLiveVideos(items, sdpMatch, detail.date);
      };

      // 3. Dailymotion Verified Sports REST API + Playable HLS Metadata Filter
      const fetchDailymotionClips = async (): Promise<MatchVideoClip[]> => {
        const matchMs = Date.parse(detail.date);
        const nowSec = Math.floor(Date.now() / 1000);
        const matchSec = Number.isFinite(matchMs) ? Math.floor(matchMs / 1000) : nowSec;
        const createdAfter = Math.max(0, matchSec - 6 * 3600);
        const createdBefore = Math.min(nowSec + 60, matchSec + 120 * 3600);
        const searchQuery = `${detail.home.shortName} ${detail.away.shortName}`.trim();
        if (!searchQuery) return [];

        const apiUrl =
          `${DAILYMOTION_API_BASE}?fields=id,title,owner.username,owner.verified,duration,created_time,thumbnail_480_url` +
          `&channel=sport&verified=1&flags=no_live` +
          `&created_after=${createdAfter}&created_before=${createdBefore}` +
          `&search=${encodeURIComponent(searchQuery)}&sort=recent&limit=8`;

        const { data: dmListPayload } = await cachedFetch(
          `dm-search:${league}:${eventId}`,
          ttlMs,
          () => fetchJsonWithTimeout(apiUrl, 3500),
          forceFresh
        );
        const dmItems: any[] = Array.isArray(dmListPayload?.list) ? dmListPayload.list : [];
        if (dmItems.length === 0) return [];

        const homeAliases = buildTeamMatchAliases(
          detail.home.name,
          detail.home.shortName,
          detail.home.abbreviation
        );
        const awayAliases = buildTeamMatchAliases(
          detail.away.name,
          detail.away.shortName,
          detail.away.abbreviation
        );

        const metaChecks = await Promise.allSettled(
          dmItems.slice(0, 6).map(async (item) => {
            const vid = String(item?.id || '').trim();
            if (!/^[a-z0-9]+$/i.test(vid)) return null;
            const { data: dmMeta } = await cachedFetch(
              `dm-meta:${vid}`,
              600_000,
              () => fetchJsonWithTimeout(`${DAILYMOTION_META_BASE}/${vid}`, 2500)
            );
            return extractDailymotionHlsClip(item, dmMeta, detail.date, homeAliases, awayAliases);
          })
        );

        const out: MatchVideoClip[] = [];
        for (const r of metaChecks) {
          if (r.status === 'fulfilled' && r.value) out.push(r.value);
        }
        return out;
      };

      // 4. Cricify Matched Videos, Live-Event Streams, Playlists & Broadcast Coverage Details
      const cricifyClient = getDefaultCricifyClient();
      const fetchCricifyMatchExtras = async () => {
        const query = {
          homeName: detail.home.name,
          homeShort: detail.home.shortName,
          homeAbbr: detail.home.abbreviation,
          awayName: detail.away.name,
          awayShort: detail.away.shortName,
          awayAbbr: detail.away.abbreviation,
          league: detail.league,
          leagueName: detail.leagueName,
          broadcasts: detail.broadcasts,
          date: detail.date,
          state: detail.state,
        };

        const [eventsRes, sportsRes, catsRes] = await Promise.allSettled([
          cricifyClient.getLiveEvents(undefined, false),
          cricifyClient.getChannelsByCategory('sports', false),
          cricifyClient.getCategories(false),
        ]);

        const events = eventsRes.status === 'fulfilled' ? eventsRes.value : [];
        const sportsChannels = sportsRes.status === 'fulfilled' ? sportsRes.value : [];
        const categories = catsRes.status === 'fulfilled' ? catsRes.value : [];

        const matchedEvents = matchCricifyEvents(events, query).slice(0, 4);
        const { matchedChannels } = matchCricifyChannels(sportsChannels, query);
        const vodCategories = selectCricifyVodCategories(categories);

        const cricifyClips: MatchVideoClip[] = [];

        // Hydrate any matched Cricify event streams into playable clips alongside ESPN
        await Promise.all(
          matchedEvents.slice(0, 3).map(async (ev) => {
            let streamItems = ev.links;
            if (streamItems.length === 0 && ev.slug && isValidCricifySlug(ev.slug)) {
              try {
                const chDetail = await cricifyClient.getChannelDetail(ev.slug, false);
                streamItems = chDetail.streamUrls;
              } catch {
                streamItems = [];
              }
            }
            for (let idx = 0; idx < streamItems.length; idx++) {
              const item = streamItems[idx];
              if (!item.link) continue;
              try {
                const resolved = await cricifyClient.resolveStream({
                  link: item.link,
                  api: item.api,
                  type: item.type,
                  title: item.title,
                  headers: item.headers,
                  drmType: item.drmType,
                  drmLicense: item.drmLicense,
                  geo: item.geo,
                });
                const isDirectMedia =
                  resolved.mediaKind === 'hls' ||
                  resolved.mediaKind === 'dash' ||
                  resolved.mediaKind === 'progressive';
                if (!isDirectMedia) continue;
                cricifyClips.push({
                  id: `cricify-ev-${ev.id}-${idx}`,
                  headline: `${ev.title} — ${item.title || 'Cricify Feed'}`,
                  description:
                    [ev.eventCat, ev.eventType, ev.matchReason].filter(Boolean).join(' · ') ||
                    'Cricify Match Coverage',
                  duration: 0,
                  category: detail.state === 'post' ? 'extended' : 'highlights',
                  source: 'Cricify',
                  thumbnail: ev.eventLogo || detail.home.logo || undefined,
                  hlsUrl:
                    resolved.mediaKind === 'hls' || resolved.mediaKind === 'dash'
                      ? resolved.proxyUrl
                      : undefined,
                  mp4Url:
                    resolved.mediaKind === 'progressive' ? resolved.proxyUrl : undefined,
                  published: ev.startTime || detail.date,
                  mediaKind: resolved.mediaKind,
                  drm: resolved.drm,
                  cricifyMeta: {
                    slug: ev.slug,
                    eventType: ev.eventType,
                    eventCat: ev.eventCat,
                    startTime: ev.startTime,
                    endTime: ev.endTime,
                    geo: item.geo ?? ev.geo ?? null,
                    formats: ev.formats,
                  },
                });
              } catch {
                // Skip unresolvable event stream cleanly
              }
            }
          })
        );

        // Scan fast football-relevant Cricify playlists (Sky Sports, Free Sports, Prime Live, FanCode) for fixture clips
        const targetPlaylistIds = vodCategories
          .filter((c) => ['205', '190', '166', '18'].includes(c.id))
          .slice(0, 3);
        const plResults = await Promise.allSettled(
          targetPlaylistIds.map((cat) => cricifyClient.getPlaylistItems({ catId: cat.id }, false))
        );
        for (const r of plResults) {
          if (r.status !== 'fulfilled') continue;
          const matchedPl = matchCricifyPlaylistVideos(r.value.items, query, (plItem) => {
            const { url: cleanUrl, headers } = parseStreamPipeHeaders(plItem.link, {
              ...(plItem.userAgent ? { 'User-Agent': plItem.userAgent } : {}),
              ...(plItem.referrer ? { Referer: plItem.referrer } : {}),
              ...(plItem.origin ? { Origin: plItem.origin } : {}),
              ...(plItem.cookie ? { Cookie: plItem.cookie } : {}),
            });
            return buildCricifyProxyUrl({ url: cleanUrl, headers });
          });
          cricifyClips.push(...matchedPl.slice(0, 4));
        }

        return {
          clips: cricifyClips,
          context: {
            matchedEvents: matchedEvents.map((ev) => ({
              id: ev.id,
              slug: ev.slug,
              title: ev.title,
              eventLogo: ev.eventLogo,
              eventInfo: ev.eventInfo,
              eventType: ev.eventType,
              eventCat: ev.eventCat,
              teamAName: ev.teamAName,
              teamALogo: ev.teamALogo,
              teamBName: ev.teamBName,
              teamBLogo: ev.teamBLogo,
              startTime: ev.startTime,
              endTime: ev.endTime,
              geo: ev.geo,
              formats: ev.formats,
              matchReason: ev.matchReason,
            })),
            broadcasterChannels: matchedChannels.slice(0, 8).map((ch) => ({
              id: ch.id,
              title: ch.title,
              slug: ch.slug,
              channelLogo: ch.channelLogo,
              category: ch.category,
              matchReason: ch.matchReason,
            })),
            playlistCategories: vodCategories,
            totalSportsChannels: sportsChannels.length,
          },
        };
      };

      const [espnTeamRes, plRes, dmRes, cricifyRes] = await Promise.allSettled([
        fetchEspnTeamClips(),
        fetchPremierLeagueClips(),
        fetchDailymotionClips(),
        fetchCricifyMatchExtras(),
      ]);

      const cricifyData =
        cricifyRes.status === 'fulfilled' ? cricifyRes.value : { clips: [], context: undefined };

      const videos = mergeAndSortMatchVideos(
        [
          ...(detail.videos || []),
          ...(espnTeamRes.status === 'fulfilled' ? espnTeamRes.value : []),
          ...(plRes.status === 'fulfilled' ? plRes.value : []),
          ...(dmRes.status === 'fulfilled' ? dmRes.value : []),
          ...cricifyData.clips,
        ],
        detail.state
      );

      const goalHighlights = extractGoalHighlighterMoments(detail, videos);

      const payload: MatchVideosResponse = {
        eventId,
        league,
        videos,
        goalHighlights,
        cricify: cricifyData.context,
        updatedAt: new Date().toISOString(),
      };
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch {
      res.status(502).json({ error: 'Unable to load match videos right now.' });
    }
  });

  app.get('/api/standings/:league', async (req: Request, res: Response) => {
    const league = String(req.params.league || '');
    if (!isValidLeagueSlug(league)) {
      res.status(400).json({ error: 'Unsupported league.' });
      return;
    }

    try {
      const { standings } = await fetchLeagueStandings(league);
      res.json(standings);
    } catch {
      res.status(502).json({ error: 'Unable to load league standings right now.' });
    }
  });

  app.get('/api/team/:league/:teamId', async (req: Request, res: Response) => {
    const league = String(req.params.league || '');
    const teamId = String(req.params.teamId || '');
    if (!isValidLeagueSlug(league)) {
      res.status(400).json({ error: 'Unsupported league.' });
      return;
    }
    if (!isValidTeamId(teamId)) {
      res.status(400).json({ error: 'Invalid team identifier.' });
      return;
    }

    try {
      const profile = await fetchTeamProfile(league, teamId);
      if (profile.available === false) {
        res.status(404).json({ error: 'Club profile unavailable.', available: false });
        return;
      }
      res.json(profile);
    } catch {
      res.status(404).json({ error: 'Club profile unavailable.', available: false });
    }
  });

  app.post('/api/players/photos', async (req: Request, res: Response) => {
    const rawNames = Array.isArray(req.body?.names) ? req.body.names : [];
    if (rawNames.length === 0) {
      res.json({ photos: {} });
      return;
    }
    try {
      const photos = await fetchBatchedPlayerPhotos(rawNames);
      res.json({ photos });
    } catch {
      res.json({ photos: {} });
    }
  });

  app.get('/api/player/:league/:playerKey', async (req: Request, res: Response) => {
    const league = String(req.params.league || '');
    const playerKey = String(req.params.playerKey || '').trim();
    const name = typeof req.query.name === 'string' ? req.query.name.trim().slice(0, 80) : '';
    const teamId = typeof req.query.teamId === 'string' ? req.query.teamId.trim() : '';
    const club = typeof req.query.club === 'string' ? req.query.club.trim().slice(0, 80) : '';

    if (!isValidLeagueSlug(league)) {
      res.status(400).json({ error: 'Unsupported league.' });
      return;
    }
    if (!/^[a-zA-Z0-9:_-]{1,80}$/.test(playerKey)) {
      res.status(400).json({ error: 'Invalid player identifier.' });
      return;
    }

    try {
      const profile = await fetchPlayerProfile(league, playerKey, {
        name,
        teamId: isValidTeamId(teamId) ? teamId : undefined,
        club,
      });
      if (!profile.available) {
        res.status(404).json({ error: 'Player profile unavailable.', available: false });
        return;
      }
      res.json(profile);
    } catch {
      res.status(404).json({ error: 'Player profile unavailable.', available: false });
    }
  });

  const fetchBbcFeed = async (): Promise<NewsArticle[]> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), BBC_TIMEOUT_MS);
    try {
      const r = await fetch(BBC_SPORT_RSS_URL, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; FlashScore/1.0)',
          Accept: 'application/rss+xml, application/xml, text/xml',
          'Cache-Control': 'no-cache',
        },
      });
      if (!r.ok) return [];
      const xml = await r.text();
      return parseBbcRssNews(xml, 60);
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  };

  const fetchEspnFeed = async (
    slug: LeagueSlug,
    perLeagueLimit: number,
    teamId?: string
  ): Promise<NewsArticle[]> => {
    try {
      const teamParam = teamId ? `&team=${encodeURIComponent(teamId)}` : '';
      const raw = await fetchJsonWithTimeout(
        `${ESPN_SITE_BASE}/${slug}/news?limit=${perLeagueLimit}${teamParam}`,
        UPSTREAM_TIMEOUT_MS
      );
      return normalizeEspnNews(raw, LEAGUE_MAP[slug]);
    } catch {
      return [];
    }
  };

  const pickHighlight = (articles: NewsArticle[]): NewsArticle | null => {
    if (articles.length === 0) return null;
    return articles.find((a) => Boolean(a.image)) || articles[0];
  };

  app.get('/api/news/categories', async (req: Request, res: Response) => {
    const forceFresh = req.query.fresh === '1';
    try {
      const { data, stale } = await cachedFetch<NewsCategoriesResponse>(
        'news:categories',
        35_000,
        async () => {
          const [bbcResult, leagueResults, clubResults] = await Promise.all([
            fetchBbcFeed(),
            Promise.allSettled(
              LEAGUES.map(async (lg) => ({
                league: lg,
                articles: await fetchEspnFeed(lg.slug, 20),
              }))
            ),
            Promise.allSettled(
              ALL_NEWS_CLUBS.map(async (club) => ({
                club,
                articles: await fetchEspnFeed(club.league, 12, club.id),
              }))
            ),
          ]);

          const bbcArticles = bbcResult || [];
          const clubMap = new Map<string, NewsArticle[]>();
          for (const r of clubResults) {
            if (r.status === 'fulfilled') {
              clubMap.set(`${r.value.club.league}:${r.value.club.id}`, r.value.articles);
            }
          }

          const buildClubHighlight = (club: (typeof ALL_NEWS_CLUBS)[number]): NewsCategoryHighlight => {
            const espnList = clubMap.get(`${club.league}:${club.id}`) || [];
            const bbcMatches = bbcArticles.filter((a) => articleMatchesClub(a, club));
            const merged = mergeAndDedupeNews([espnList, bbcMatches], 30);
            return {
              key: `team:${club.league}:${club.id}`,
              kind: 'team',
              id: club.id,
              name: club.name,
              shortName: club.shortName,
              league: club.league,
              logoUrl: club.logoUrl,
              group: club.group === 'top6' ? 'top6' : 'more',
              latest: pickHighlight(merged),
              count: merged.length,
            };
          };

          const top6 = NEWS_TOP6_CLUBS.map(buildClubHighlight);

          const competitions: NewsCategoryHighlight[] = [];
          for (const r of leagueResults) {
            if (r.status !== 'fulfilled') continue;
            const { league, articles } = r.value;
            const lists: NewsArticle[][] = [articles];
            if (league.slug === 'eng.1' && bbcArticles.length > 0) {
              lists.push(bbcArticles.slice(0, 20));
            }
            const merged = mergeAndDedupeNews(lists, 40);
            competitions.push({
              key: `league:${league.slug}`,
              kind: 'league',
              id: league.slug,
              name: league.name,
              shortName: league.shortName,
              league: league.slug,
              logoUrl: league.logoUrl,
              group: 'competitions',
              latest: pickHighlight(merged),
              count: merged.length,
            });
          }

          const more: NewsCategoryHighlight[] = [
            ...NEWS_MORE_CLUBS.map(buildClubHighlight),
            {
              key: 'bbc',
              kind: 'bbc',
              id: 'bbc',
              name: 'BBC Sport Football',
              shortName: 'BBC Sport',
              group: 'more',
              latest: pickHighlight(bbcArticles),
              count: bbcArticles.length,
            },
          ];

          return {
            top6,
            competitions,
            more,
            updatedAt: new Date().toISOString(),
          };
        },
        forceFresh
      );

      res.json({ ...data, stale: stale || undefined });
    } catch {
      res.status(502).json({ error: 'Unable to load news categories right now.' });
    }
  });

  app.get('/api/news', async (req: Request, res: Response) => {
    const rawLeague = typeof req.query.league === 'string' ? req.query.league.trim() : 'all';
    const rawTeam = typeof req.query.team === 'string' ? req.query.team.trim() : '';
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(120, Math.floor(rawLimit))) : 90;
    const forceFresh = req.query.fresh === '1';

    if (rawTeam) {
      if (!/^\d{1,8}$/.test(rawTeam) || !isValidLeagueSlug(rawLeague)) {
        res.status(400).json({ error: 'Invalid team news query.' });
        return;
      }
      const club = ALL_NEWS_CLUBS.find((c) => c.id === rawTeam && c.league === rawLeague) || null;
      const cacheKey = `news:team:${rawLeague}:${rawTeam}`;
      try {
        const { data, stale } = await cachedFetch<NewsResponse>(
          cacheKey,
          25_000,
          async () => {
            const [espnRes, bbcRes] = await Promise.allSettled([
              fetchEspnFeed(rawLeague, 45, rawTeam),
              club ? fetchBbcFeed() : Promise.resolve([]),
            ]);
            const lists: NewsArticle[][] = [];
            const sources = new Set<NewsSource>();
            if (espnRes.status === 'fulfilled' && espnRes.value.length > 0) {
              lists.push(espnRes.value);
              sources.add('ESPN');
            }
            if (club && bbcRes.status === 'fulfilled' && bbcRes.value.length > 0) {
              const matchedBbc = bbcRes.value.filter((a) => articleMatchesClub(a, club));
              if (matchedBbc.length > 0) {
                lists.push(matchedBbc);
                sources.add('BBC Sport');
              }
            }
            const articles = mergeAndDedupeNews(lists, 60);
            return {
              league: rawLeague,
              teamId: rawTeam,
              teamName: club?.name,
              articles,
              total: articles.length,
              sources: Array.from(sources),
              updatedAt: new Date().toISOString(),
            };
          },
          forceFresh
        );
        res.json({
          ...data,
          articles: data.articles.slice(0, limit),
          total: data.articles.length,
          stale: stale || undefined,
        });
      } catch {
        res.status(502).json({ error: 'Unable to load club news right now.' });
      }
      return;
    }

    if (rawLeague !== 'all' && rawLeague !== 'bbc' && !isValidLeagueSlug(rawLeague)) {
      res.status(400).json({ error: 'Unsupported news feed.' });
      return;
    }

    const cacheKey = `news:${rawLeague}`;
    try {
      const { data, stale } = await cachedFetch<NewsResponse>(
        cacheKey,
        25_000,
        async () => {
          const lists: NewsArticle[][] = [];
          const sources = new Set<NewsSource>();

          if (rawLeague === 'bbc') {
            const bbc = await fetchBbcFeed();
            if (bbc.length > 0) {
              lists.push(bbc);
              sources.add('BBC Sport');
            }
          } else if (rawLeague === 'all') {
            const [bbcResult, ...espnResults] = await Promise.allSettled([
              fetchBbcFeed(),
              ...LEAGUES.map((lg) => fetchEspnFeed(lg.slug, 35)),
            ]);
            if (bbcResult.status === 'fulfilled' && bbcResult.value.length > 0) {
              lists.push(bbcResult.value);
              sources.add('BBC Sport');
            }
            for (const r of espnResults) {
              if (r.status === 'fulfilled' && r.value.length > 0) {
                lists.push(r.value);
                sources.add('ESPN');
              }
            }
          } else {
            const [espnRes, bbcRes] = await Promise.allSettled([
              fetchEspnFeed(rawLeague, 50),
              rawLeague === 'eng.1' ? fetchBbcFeed() : Promise.resolve([]),
            ]);
            if (espnRes.status === 'fulfilled' && espnRes.value.length > 0) {
              lists.push(espnRes.value);
              sources.add('ESPN');
            }
            if (rawLeague === 'eng.1' && bbcRes.status === 'fulfilled' && bbcRes.value.length > 0) {
              lists.push(bbcRes.value.slice(0, 25));
              sources.add('BBC Sport');
            }
          }

          const articles = mergeAndDedupeNews(lists, 120);
          return {
            league: rawLeague as 'all' | 'bbc' | LeagueSlug,
            articles,
            total: articles.length,
            sources: Array.from(sources),
            updatedAt: new Date().toISOString(),
          };
        },
        forceFresh
      );

      res.json({
        ...data,
        articles: data.articles.slice(0, limit),
        total: data.articles.length,
        stale: stale || undefined,
      });
    } catch {
      res.status(502).json({ error: 'Unable to load news feed right now.' });
    }
  });

  app.get('/api/streams/live', (_req: Request, res: Response) => {
    const payload: LiveStreamsResponse = {
      channels: LIVE_FOOTBALL_CHANNELS.map((ch) => ({
        ...ch,
        streamUrl: buildHlsProxyUrl(ch.streamUrl),
      })),
      updatedAt: new Date().toISOString(),
    };
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json(payload);
  });

  app.get('/api/hls', async (req: Request, res: Response) => {
    const target = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!isAllowedHlsUpstreamUrl(target)) {
      res.status(400).json({ error: 'Unsupported stream host.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const upstreamHeaders: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (compatible; FlashScore/1.0)',
        Accept: '*/*',
      };
      if (typeof req.headers.range === 'string') {
        upstreamHeaders.Range = req.headers.range;
      }

      const upstream = await fetch(target, {
        signal: controller.signal,
        headers: upstreamHeaders,
        redirect: 'follow',
      });

      const resolvedUrl = upstream.url || target;
      if (!isAllowedHlsUpstreamUrl(resolvedUrl)) {
        res.status(403).json({ error: 'Redirect target not permitted.' });
        return;
      }
      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).end();
        return;
      }

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      const pathname = new URL(resolvedUrl).pathname.toLowerCase();
      const isPlaylist =
        pathname.endsWith('.m3u8') ||
        ct.includes('mpegurl') ||
        ct.includes('x-mpegurl');

      res.setHeader('Access-Control-Allow-Origin', '*');

      if (isPlaylist) {
        const text = await upstream.text();
        clearTimeout(timer);
        const rewritten = rewriteHlsManifest(text, resolvedUrl, '/api/hls?url=');
        res.status(200);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.send(rewritten);
        return;
      }

      res.status(upstream.status);
      if (ct) res.setHeader('Content-Type', ct);
      const cl = upstream.headers.get('content-length');
      if (cl) res.setHeader('Content-Length', cl);
      const cr = upstream.headers.get('content-range');
      if (cr) res.setHeader('Content-Range', cr);
      const ar = upstream.headers.get('accept-ranges');
      if (ar) res.setHeader('Accept-Ranges', ar);
      res.setHeader('Cache-Control', 'public, max-age=20');

      if (!upstream.body) {
        clearTimeout(timer);
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body as any);
      req.on('close', () => {
        clearTimeout(timer);
        nodeStream.destroy();
      });
      nodeStream.on('end', () => clearTimeout(timer));
      nodeStream.on('error', () => {
        clearTimeout(timer);
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch {
      clearTimeout(timer);
      if (!res.headersSent) {
        res.status(502).json({ error: 'Stream segment unavailable.' });
      }
    }
  });

  app.get('/api/stream/match/:league/:eventId', async (req: Request, res: Response) => {
    const league = String(req.params.league || '');
    const eventId = String(req.params.eventId || '');
    const forceFresh = req.query.fresh === '1';

    if (!isValidLeagueSlug(league) || !isValidEventId(eventId)) {
      res.status(400).json({ error: 'Invalid stream parameters.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const channelKey = `${league}:${eventId}`;
    let ch = streamChannels.get(channelKey);
    if (!ch) {
      ch = {
        league,
        eventId,
        clients: new Set<Response>(),
        lastSignature: '',
        lastIntervalMs: 1_000,
      };
      streamChannels.set(channelKey, ch);
    }

    ch.clients.add(res);

    try {
      const { detail } = await fetchMatchDetail(league, eventId, forceFresh);
      ch.lastSignature = computeMatchDetailSignature(detail);
      res.write(`event: update\ndata: ${JSON.stringify(detail)}\n\n`);

      const nextDelay = computeNextPollMs(detail);
      if (nextDelay != null && !ch.timer) {
        scheduleNextPoll(channelKey, nextDelay);
      }
    } catch {
      res.write(`event: error\ndata: ${JSON.stringify({ message: 'Live feed temporarily unavailable' })}\n\n`);
      if (!ch.timer) scheduleNextPoll(channelKey, 6_000);
    }

    req.on('close', () => {
      const current = streamChannels.get(channelKey);
      if (!current) return;
      current.clients.delete(res);
      if (current.clients.size === 0) {
        if (current.timer) clearTimeout(current.timer);
        streamChannels.delete(channelKey);
      }
    });
  });

  app.use('/api/cricify', createCricifyRouter(getDefaultCricifyClient()));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FlashScore server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
