import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Globe,
  Newspaper,
  Radio,
  Search,
  Star,
  Table2,
  X,
} from 'lucide-react';
import {
  buildHlsProxyUrl,
  formatDateKey,
  getDefaultMatchTab,
  getNewsCacheKey,
  hasConfirmedLineups,
  LEAGUES,
  LIVE_FOOTBALL_CHANNELS,
  normalizePlayerLookupKey,
} from './lib/football';
import {
  selectCricifyChannelCategories,
  selectCricifyVodCategories,
} from './lib/cricify/matching';
import type {
  CricifyCategory,
  CricifyChannelSummary,
  CricifyEvent,
  CricifyVodCategorySummary,
} from './lib/cricify/types';
import type {
  GoalHighlightMoment,
  LeagueSlug,
  LiveChannel,
  LiveStreamsResponse,
  MatchDetailPayload,
  MatchListItem,
  MatchPlayer,
  MatchTab,
  MatchVideoClip,
  MatchVideosCricifyContext,
  MatchVideosResponse,
  NewsCategoriesResponse,
  NewsCategoryTarget,
  NewsResponse,
  PlayerProfilePayload,
  ScoresResponse,
  SquadPlayer,
  StandingsResponse,
  TeamLeader,
  TeamProfilePayload,
  TeamRef,
} from './lib/types';
import {
  isTotalScoresFailure,
  shouldAcceptScoresPayload,
} from './lib/perf';
import {
  applyPerfModeAttribute,
  isAndroidApp,
  loadPerfMode,
  type PerfMode,
  savePerfMode,
} from './lib/desktop';
import { AppStatusStrip } from './components/AppStatusStrip';
import { DesktopPrefsButton } from './components/DesktopPrefsButton';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BrandMark, TeamBadge } from './components/Icons';
import { LoadingSpinner } from './components/LoadingSpinner';
import { MatchCenter } from './components/MatchCenter';
import { MatchListPanel, type StatusFilter } from './components/MatchListPanel';
import type { NewsNavMode } from './components/NewsView';
import type { PlayerDrawerSeed } from './components/PlayerDrawer';

const ClubDrawer = lazy(() =>
  import('./components/ClubDrawer').then((m) => ({ default: m.ClubDrawer }))
);
const LiveStreamView = lazy(() =>
  import('./components/LiveStreamView').then((m) => ({ default: m.LiveStreamView }))
);
const NewsView = lazy(() =>
  import('./components/NewsView').then((m) => ({ default: m.NewsView }))
);
const PlayerDrawer = lazy(() =>
  import('./components/PlayerDrawer').then((m) => ({ default: m.PlayerDrawer }))
);
const StandingsTable = lazy(() =>
  import('./components/StandingsTable').then((m) => ({ default: m.StandingsTable }))
);

function ViewFallback() {
  return (
    <main className="flex-1 flex items-center justify-center p-6">
      <LoadingSpinner label="Loading..." centered />
    </main>
  );
}

type AppView = 'scores' | 'live' | 'news' | 'tables' | 'saved';

const PINNED_STORAGE_KEY = 'flashscore_pinned_matches_v1';

function loadPinnedMatches(): Set<string> {
  try {
    const raw = localStorage.getItem(PINNED_STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export default function App() {
  const todayKey = useMemo(() => formatDateKey(new Date()), []);

  const [view, setView] = useState<AppView>('scores');
  const [selectedDate, setSelectedDate] = useState<string>(todayKey);
  const [activeLeague, setActiveLeague] = useState<'all' | LeagueSlug>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchOpen, setSearchOpen] = useState<boolean>(false);

  const [allMatches, setAllMatches] = useState<MatchListItem[]>([]);
  const [scoresLoading, setScoresLoading] = useState<boolean>(true);
  const [scoresRetrying, setScoresRetrying] = useState<boolean>(false);
  const [scoresError, setScoresError] = useState<string | null>(null);
  const [serverDown, setServerDown] = useState<boolean>(false);
  const [perfMode, setPerfMode] = useState<PerfMode>(() => loadPerfMode());
  const [effectiveEco, setEffectiveEco] = useState<boolean>(() =>
    applyPerfModeAttribute(loadPerfMode())
  );

  const handleChangePerfMode = useCallback((mode: PerfMode) => {
    setPerfMode(mode);
    savePerfMode(mode);
    setEffectiveEco(applyPerfModeAttribute(mode));
  }, []);

  const [pinnedIds, setPinnedIds] = useState<Set<string>>(() => loadPinnedMatches());
  const [selectedMatch, setSelectedMatch] = useState<MatchListItem | null>(null);
  const [mobileMatchOpen, setMobileMatchOpen] = useState<boolean>(false);

  const [matchDetail, setMatchDetail] = useState<MatchDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [activeMatchTab, setActiveMatchTab] = useState<MatchTab>('feed');

  const [tableLeague, setTableLeague] = useState<LeagueSlug>('eng.1');
  const [standingsCache, setStandingsCache] = useState<Partial<Record<LeagueSlug, StandingsResponse>>>({});
  const [standingsLoading, setStandingsLoading] = useState<boolean>(false);
  const [standingsError, setStandingsError] = useState<string | null>(null);

  const [newsMode, setNewsMode] = useState<NewsNavMode>('all');
  const [selectedNewsCategory, setSelectedNewsCategory] = useState<NewsCategoryTarget | null>(null);
  const [newsCache, setNewsCache] = useState<Record<string, NewsResponse>>({});
  const [newsLoading, setNewsLoading] = useState<boolean>(false);
  const [newsError, setNewsError] = useState<string | null>(null);
  const [newsCategories, setNewsCategories] = useState<NewsCategoriesResponse | null>(null);
  const [newsCategoriesLoading, setNewsCategoriesLoading] = useState<boolean>(false);
  const [newsCategoriesError, setNewsCategoriesError] = useState<string | null>(null);

  const [liveChannels, setLiveChannels] = useState<LiveChannel[]>(() =>
    LIVE_FOOTBALL_CHANNELS.map((ch) => ({
      ...ch,
      streamUrl: buildHlsProxyUrl(ch.streamUrl),
    }))
  );
  const [activeLiveChannelId, setActiveLiveChannelId] = useState<string>(
    LIVE_FOOTBALL_CHANNELS[0]?.id || 'fifa-plus'
  );
  const [cricifyChannelCategories, setCricifyChannelCategories] = useState<CricifyVodCategorySummary[]>([
    { id: 'sports', title: 'Sports', slug: 'sports' },
  ]);
  const [cricifyVodCategories, setCricifyVodCategories] = useState<CricifyVodCategorySummary[]>([]);
  const [activeCricifyCat, setActiveCricifyCat] = useState<string>('sports');
  const [cricifyChannelsByCat, setCricifyChannelsByCat] = useState<Record<string, CricifyChannelSummary[]>>({});
  const [cricifyEvents, setCricifyEvents] = useState<CricifyEvent[]>([]);
  const [cricifyDirectoryLoading, setCricifyDirectoryLoading] = useState<boolean>(false);
  const [cricifyDirectoryError, setCricifyDirectoryError] = useState<string | null>(null);
  const [matchVideosCache, setMatchVideosCache] = useState<
    Record<
      string,
      {
        videos: MatchVideoClip[];
        goalHighlights: GoalHighlightMoment[];
        cricify?: MatchVideosCricifyContext | null;
      }
    >
  >({});
  const [matchVideosLoading, setMatchVideosLoading] = useState<boolean>(false);

  const [teamCache, setTeamCache] = useState<Record<string, TeamProfilePayload>>({});
  const [squadsLoading, setSquadsLoading] = useState<boolean>(false);
  const [drawerClub, setDrawerClub] = useState<{ league: LeagueSlug; teamId: string } | null>(null);
  const [drawerLoading, setDrawerLoading] = useState<boolean>(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [playerPhotos, setPlayerPhotos] = useState<Record<string, string>>({});
  const [playerCache, setPlayerCache] = useState<Record<string, PlayerProfilePayload>>({});
  const [drawerPlayer, setDrawerPlayer] = useState<{ league: LeagueSlug; seed: PlayerDrawerSeed } | null>(null);
  const [playerLoading, setPlayerLoading] = useState<boolean>(false);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [unavailablePlayerKeys, setUnavailablePlayerKeys] = useState<Set<string>>(() => new Set());
  const [unavailableTeamIds, setUnavailableTeamIds] = useState<Set<string>>(() => new Set());

  const selectedMatchRef = useRef<MatchListItem | null>(null);
  selectedMatchRef.current = selectedMatch;
  const allMatchesRef = useRef<MatchListItem[]>(allMatches);
  allMatchesRef.current = allMatches;
  const cricifyChannelsByCatRef = useRef(cricifyChannelsByCat);
  cricifyChannelsByCatRef.current = cricifyChannelsByCat;
  const cricifyEventsRef = useRef(cricifyEvents);
  cricifyEventsRef.current = cricifyEvents;
  const cricifyMetaLoadedRef = useRef<boolean>(false);
  const cricifyInFlightRef = useRef<Set<string>>(new Set());
  const cricifyRetryTimerRef = useRef<number | null>(null);
  const detailCacheRef = useRef<Map<string, MatchDetailPayload>>(new Map());
  const prefetchingRef = useRef<Set<string>>(new Set());
  const scoresInFlightRef = useRef<boolean>(false);
  const scoresConsecFailRef = useRef<number>(0);
  const requestedPhotosRef = useRef<Set<string>>(new Set());
  const liveChannelsLoadedRef = useRef<boolean>(false);
  const scoresRetryTimerRef = useRef<number | null>(null);

  // Persist pinned matches in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(Array.from(pinnedIds)));
    } catch {
      // Ignore storage quota errors
    }
  }, [pinnedIds]);

  const togglePin = useCallback((matchId: string) => {
    setPinnedIds((prev) => {
      const next = new Set(prev);
      if (next.has(matchId)) next.delete(matchId);
      else next.add(matchId);
      return next;
    });
  }, []);

  // Fetch scoreboard for selected date (guarded against overlapping polls & transient outages)
  const fetchScores = useCallback(
    async (dateKey: string, silent = false, forceFresh = false, isRetry = false) => {
      if (silent && scoresInFlightRef.current) return;
      scoresInFlightRef.current = true;
      if (!silent) {
        setScoresLoading(true);
        setScoresError(null);
      }
      try {
        const qs = `date=${encodeURIComponent(dateKey)}&league=all${forceFresh ? '&fresh=1' : ''}`;
        const res = await fetch(`/api/scores?${qs}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: ScoresResponse = await res.json();

        const totalFail = isTotalScoresFailure(data, LEAGUES.length);
        const accept = shouldAcceptScoresPayload(allMatchesRef.current, data, LEAGUES.length);

        if (!accept) {
          if (!isRetry && allMatchesRef.current.length === 0) {
            setScoresRetrying(true);
            if (scoresRetryTimerRef.current) window.clearTimeout(scoresRetryTimerRef.current);
            scoresRetryTimerRef.current = window.setTimeout(() => {
              void fetchScores(dateKey, false, true, true);
            }, 1_400);
          } else if (allMatchesRef.current.length === 0 && totalFail) {
            setScoresRetrying(false);
            setScoresError('Unable to load fixtures right now.');
          } else {
            setScoresRetrying(false);
          }
          return;
        }

        scoresConsecFailRef.current = 0;
        setAllMatches(data.matches);
        setScoresError(null);
        setScoresRetrying(false);
        setServerDown(false);

        // Auto-select first live (or first available) match on initial desktop load
        if (!selectedMatchRef.current && data.matches.length > 0) {
          const initial = data.matches.find((m) => m.state === 'in') || data.matches[0];
          setSelectedMatch(initial);
          setActiveMatchTab(getDefaultMatchTab(initial.state));
        }
      } catch {
        scoresConsecFailRef.current += 1;
        if (scoresConsecFailRef.current >= 2) {
          setServerDown(true);
        }
        if (!isRetry && allMatchesRef.current.length === 0) {
          setScoresRetrying(true);
          if (scoresRetryTimerRef.current) window.clearTimeout(scoresRetryTimerRef.current);
          scoresRetryTimerRef.current = window.setTimeout(() => {
            void fetchScores(dateKey, false, true, true);
          }, 1_400);
        } else {
          setScoresRetrying(false);
          if (!silent && allMatchesRef.current.length === 0) {
            setScoresError('Unable to load fixtures right now.');
          }
        }
      } finally {
        scoresInFlightRef.current = false;
        if (!silent) setScoresLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void fetchScores(selectedDate, false, selectedDate === todayKey);
    return () => {
      if (scoresRetryTimerRef.current) {
        window.clearTimeout(scoresRetryTimerRef.current);
        scoresRetryTimerRef.current = null;
      }
    };
  }, [selectedDate, todayKey, fetchScores]);

  // Autonomous live scoreboard refresh every 1s while visible, plus instant catch-up on tab focus or reconnect
  useEffect(() => {
    if (selectedDate !== todayKey) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchScores(todayKey, true, false);
      }
    }, 1_000);
    const refreshNow = () => {
      if (document.visibilityState === 'visible') {
        void fetchScores(todayKey, true, true);
      }
    };
    document.addEventListener('visibilitychange', refreshNow);
    window.addEventListener('online', refreshNow);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshNow);
      window.removeEventListener('online', refreshNow);
    };
  }, [selectedDate, todayKey, fetchScores]);

  const applyDetailPayload = useCallback((payload: MatchDetailPayload) => {
    const key = `${payload.league}:${payload.id}`;
    const prev = detailCacheRef.current.get(key);
    const hadLineups = hasConfirmedLineups(prev || null);
    const nowHasLineups = hasConfirmedLineups(payload);
    detailCacheRef.current.set(key, payload);
    if (detailCacheRef.current.size > 40) {
      const oldestKey = detailCacheRef.current.keys().next().value;
      if (oldestKey) detailCacheRef.current.delete(oldestKey);
    }
    if (selectedMatchRef.current?.id === payload.id) {
      setMatchDetail(payload);
      setDetailLoading(false);
      setDetailError(null);
      setIsStreaming(payload.state === 'in');
      // If confirmed lineups just landed while viewing placeholder squads, upgrade straight to Lineups
      if (!hadLineups && nowHasLineups) {
        setActiveMatchTab((tab) => (tab === 'squads' ? 'lineups' : tab));
      }
    }
  }, []);

  // Fetch single match summary (autonomous fallback or error recovery)
  const fetchMatchSummary = useCallback(async (match: MatchListItem, silent = false, forceFresh = false) => {
    if (!silent) setDetailLoading(true);
    setDetailError(null);
    try {
      const url = `/api/match/${encodeURIComponent(match.league)}/${encodeURIComponent(match.id)}${forceFresh ? '?fresh=1' : ''}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: MatchDetailPayload = await res.json();
      applyDetailPayload(data);
    } catch {
      if (!silent) setDetailError('Unable to load match center.');
    } finally {
      if (!silent) setDetailLoading(false);
    }
  }, [applyDetailPayload]);

  const fetchMatchVideos = useCallback(
    async (match: Pick<MatchListItem, 'id' | 'league'>, silent = false, forceFresh = false) => {
      const key = `${match.league}:${match.id}`;
      if (!silent) setMatchVideosLoading(true);
      try {
        const url = `/api/match/${encodeURIComponent(match.league)}/${encodeURIComponent(match.id)}/videos${forceFresh ? '?fresh=1' : ''}`;
        const res = await fetch(url);
        if (!res.ok) return;
        const data: MatchVideosResponse = await res.json();
        setMatchVideosCache((prev) => ({
          ...prev,
          [key]: {
            videos: data.videos || [],
            goalHighlights: data.goalHighlights || [],
            cricify: data.cricify || null,
          },
        }));
      } catch {
        // Silent failure — match detail videos still fallback cleanly
      } finally {
        if (!silent) setMatchVideosLoading(false);
      }
    },
    []
  );

  // Lightweight hover/focus prefetch for instant 0ms match switching
  const prefetchMatch = useCallback((match: MatchListItem) => {
    const key = `${match.league}:${match.id}`;
    if (detailCacheRef.current.has(key) || prefetchingRef.current.has(key)) return;
    prefetchingRef.current.add(key);
    fetch(`/api/match/${encodeURIComponent(match.league)}/${encodeURIComponent(match.id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: MatchDetailPayload | null) => {
        if (data && data.id) {
          detailCacheRef.current.set(key, data);
          if (selectedMatchRef.current?.id === data.id) {
            applyDetailPayload(data);
          }
        }
      })
      .catch(() => {
        // Silent prefetch failure
      })
      .finally(() => {
        prefetchingRef.current.delete(key);
      });
  }, [applyDetailPayload]);

  // Autonomous real-time SSE stream (live text broadcast + lineup push) with instant fresh sync on open/return
  useEffect(() => {
    if (!selectedMatch) return;

    const cached = detailCacheRef.current.get(`${selectedMatch.league}:${selectedMatch.id}`);
    if (cached) {
      setMatchDetail(cached);
      setDetailLoading(false);
    } else {
      setMatchDetail((prev) => (prev?.id === selectedMatch.id ? prev : null));
      setDetailLoading(true);
    }
    setDetailError(null);
    setIsStreaming(false);

    const wantsFresh = selectedMatch.state !== 'post';
    const baseStreamUrl = `/api/stream/match/${encodeURIComponent(selectedMatch.league)}/${encodeURIComponent(selectedMatch.id)}`;
    let closed = false;
    let source: EventSource | null = null;
    let reconnectTimer: number | undefined;
    let retryDelay = 2000;

    const connect = (fresh: boolean) => {
      if (closed) return;
      source?.close();
      try {
        source = new EventSource(fresh ? `${baseStreamUrl}?fresh=1` : baseStreamUrl);
        source.addEventListener('update', (ev) => {
          if (closed) return;
          retryDelay = 2000;
          try {
            const payload: MatchDetailPayload = JSON.parse((ev as MessageEvent).data);
            applyDetailPayload(payload);
          } catch {
            // Ignore malformed event
          }
        });
        source.addEventListener('heartbeat', () => {
          if (!closed) {
            retryDelay = 2000;
            setIsStreaming(true);
          }
        });
        source.addEventListener('error', () => {
          if (closed) return;
          setIsStreaming(false);
          source?.close();
          void fetchMatchSummary(selectedMatch, true, false);
          if (selectedMatch.state !== 'post') {
            window.clearTimeout(reconnectTimer);
            reconnectTimer = window.setTimeout(() => connect(true), retryDelay);
            retryDelay = Math.min(10_000, retryDelay * 2);
          }
        });
      } catch {
        void fetchMatchSummary(selectedMatch, false, fresh);
      }
    };

    if (isAndroidApp()) {
      // Android in-app engine skips SSE in favor of clean direct match polling
      void fetchMatchSummary(selectedMatch, false, wantsFresh);
      if (selectedMatch.state !== 'post') {
        const intervalMs = selectedMatch.state === 'in' ? 1500 : 5000;
        const pollId = window.setInterval(() => {
          if (!closed && document.visibilityState === 'visible') {
            void fetchMatchSummary(selectedMatch, true, true);
          }
        }, intervalMs);
        const onReturnAndroid = () => {
          if (document.visibilityState === 'visible') {
            void fetchMatchSummary(selectedMatch, true, true);
          }
        };
        document.addEventListener('visibilitychange', onReturnAndroid);
        return () => {
          closed = true;
          window.clearInterval(pollId);
          document.removeEventListener('visibilitychange', onReturnAndroid);
        };
      }
      return () => {
        closed = true;
      };
    }

    connect(wantsFresh);

    const onReturn = () => {
      if (document.visibilityState === 'visible' && selectedMatch.state !== 'post') {
        void fetchMatchSummary(selectedMatch, true, true);
      }
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('online', onReturn);

    return () => {
      closed = true;
      window.clearTimeout(reconnectTimer);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('online', onReturn);
      setIsStreaming(false);
      source?.close();
    };
  }, [selectedMatch, fetchMatchSummary, applyDetailPayload]);

  // Fetch match-specific goal clips & highlights on open + fast 6s auto-sync while match is live
  const selectedGoalCount = useMemo(
    () =>
      (matchDetail?.keyEvents || []).filter(
        (k) => k.kind === 'goal' || k.kind === 'penalty' || k.kind === 'own-goal'
      ).length,
    [matchDetail?.keyEvents]
  );

  useEffect(() => {
    if (!selectedMatch || selectedMatch.state === 'pre') return;
    void fetchMatchVideos(selectedMatch, false, selectedMatch.state === 'in');
    if (selectedMatch.state !== 'in') return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchMatchVideos(selectedMatch, true, true);
      }
    }, 6_000);
    return () => window.clearInterval(timer);
  }, [selectedMatch, fetchMatchVideos]);

  // Trigger an immediate fresh video check the instant a new goal appears in live commentary
  useEffect(() => {
    if (!selectedMatch || selectedMatch.state !== 'in' || selectedGoalCount === 0) return;
    const timer = window.setTimeout(() => {
      void fetchMatchVideos(selectedMatch, true, true);
    }, 1_500);
    return () => window.clearTimeout(timer);
  }, [selectedMatch, selectedGoalCount, fetchMatchVideos]);

  // Fetch league standings on demand
  const fetchStandings = useCallback(async (league: LeagueSlug) => {
    setStandingsLoading(true);
    setStandingsError(null);
    try {
      const res = await fetch(`/api/standings/${encodeURIComponent(league)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: StandingsResponse = await res.json();
      setStandingsCache((prev) => ({ ...prev, [league]: data }));
    } catch {
      setStandingsError('Unable to load league table.');
    } finally {
      setStandingsLoading(false);
    }
  }, []);

  // Load standings when viewing Tables view or Table tab in Match Center
  const currentStandingsLeague: LeagueSlug | null =
    view === 'tables' ? tableLeague : activeMatchTab === 'table' && selectedMatch ? selectedMatch.league : null;

  useEffect(() => {
    if (!currentStandingsLeague) return;
    if (standingsCache[currentStandingsLeague]) return;
    void fetchStandings(currentStandingsLeague);
  }, [currentStandingsLeague, standingsCache, fetchStandings]);

  // Fetch fast multi-source football news (All, BBC, League, or specific Club)
  const fetchNewsForTarget = useCallback(async (target: NewsCategoryTarget | null, silent = false, forceFresh = false) => {
    const cacheKey = getNewsCacheKey(target);
    if (!silent) setNewsLoading(true);
    setNewsError(null);
    try {
      const params = new URLSearchParams();
      if (!target) {
        params.set('league', 'all');
        params.set('limit', '120');
      } else if (target.kind === 'bbc') {
        params.set('league', 'bbc');
        params.set('limit', '60');
      } else if (target.kind === 'league') {
        params.set('league', target.league);
        params.set('limit', '60');
      } else {
        params.set('league', target.league);
        params.set('team', target.id);
        params.set('limit', '60');
      }
      if (forceFresh) params.set('fresh', '1');
      const res = await fetch(`/api/news?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: NewsResponse = await res.json();
      setNewsCache((prev) => ({ ...prev, [cacheKey]: data }));
    } catch {
      if (!silent) setNewsError('Unable to load football news.');
    } finally {
      if (!silent) setNewsLoading(false);
    }
  }, []);

  const fetchNewsCategories = useCallback(async (silent = false, forceFresh = false) => {
    if (!silent) setNewsCategoriesLoading(true);
    setNewsCategoriesError(null);
    try {
      const res = await fetch(`/api/news/categories${forceFresh ? '?fresh=1' : ''}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: NewsCategoriesResponse = await res.json();
      setNewsCategories(data);
    } catch {
      if (!silent) setNewsCategoriesError('Unable to load news categories.');
    } finally {
      if (!silent) setNewsCategoriesLoading(false);
    }
  }, []);

  // Load All News feed + autonomous 30s refresh
  useEffect(() => {
    if (view !== 'news' || newsMode !== 'all') return;
    void fetchNewsForTarget(null, Boolean(newsCache['all']), false);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchNewsForTarget(null, true, false);
      }
    }, 30_000);
    const onReturn = () => {
      if (document.visibilityState === 'visible') {
        void fetchNewsForTarget(null, true, true);
      }
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('online', onReturn);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('online', onReturn);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, newsMode, fetchNewsForTarget]);

  // Load Category Hub highlights + autonomous 30s refresh
  useEffect(() => {
    if (view !== 'news' || newsMode !== 'category') return;
    void fetchNewsCategories(Boolean(newsCategories), false);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && !selectedNewsCategory) {
        void fetchNewsCategories(true, false);
      }
    }, 30_000);
    const onReturn = () => {
      if (document.visibilityState === 'visible' && !selectedNewsCategory) {
        void fetchNewsCategories(true, true);
      }
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('online', onReturn);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('online', onReturn);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, newsMode, selectedNewsCategory, fetchNewsCategories]);

  // Load selected Club / Competition dedicated news feed + autonomous 30s refresh
  useEffect(() => {
    if (view !== 'news' || newsMode !== 'category' || !selectedNewsCategory) return;
    const key = getNewsCacheKey(selectedNewsCategory);
    void fetchNewsForTarget(selectedNewsCategory, Boolean(newsCache[key]), false);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchNewsForTarget(selectedNewsCategory, true, false);
      }
    }, 30_000);
    const onReturn = () => {
      if (document.visibilityState === 'visible') {
        void fetchNewsForTarget(selectedNewsCategory, true, true);
      }
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('online', onReturn);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('online', onReturn);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, newsMode, selectedNewsCategory, fetchNewsForTarget]);

  // Derived league counts for left rail
  const leagueStats = useMemo(() => {
    const map = new Map<LeagueSlug, { total: number; live: number }>();
    for (const m of allMatches) {
      const entry = map.get(m.league) || { total: 0, live: 0 };
      entry.total += 1;
      if (m.state === 'in') entry.live += 1;
      map.set(m.league, entry);
    }
    return map;
  }, [allMatches]);

  const totalLiveCount = useMemo(
    () => allMatches.filter((m) => m.state === 'in').length,
    [allMatches]
  );

  const liveMatchesList = useMemo(
    () => allMatches.filter((m) => m.state === 'in'),
    [allMatches]
  );

  const fetchCricifyDirectory = useCallback(
    async (catSlug: string, forceFresh = false, silent = false) => {
      const existing = cricifyChannelsByCatRef.current[catSlug];
      if (!forceFresh && existing && existing.length > 0 && cricifyMetaLoadedRef.current) {
        return;
      }
      if (cricifyInFlightRef.current.has(catSlug) && !forceFresh) {
        if (!silent && (!existing || existing.length === 0)) {
          setCricifyDirectoryLoading(true);
        }
        return;
      }

      cricifyInFlightRef.current.add(catSlug);
      if (!silent && (!existing || existing.length === 0)) {
        setCricifyDirectoryLoading(true);
      }
      if (!silent) {
        setCricifyDirectoryError(null);
      }

      let failedChannels = false;
      try {
        const channelsUrl = `/api/cricify/channels?cat=${encodeURIComponent(catSlug)}${forceFresh ? '&fresh=1' : ''}`;
        const needMeta = forceFresh || !cricifyMetaLoadedRef.current;

        const [chSettled, evSettled, catSettled] = await Promise.allSettled([
          fetch(channelsUrl),
          needMeta ? fetch(`/api/cricify/events${forceFresh ? '?fresh=1' : ''}`) : Promise.resolve(null),
          needMeta ? fetch(`/api/cricify/categories${forceFresh ? '?fresh=1' : ''}`) : Promise.resolve(null),
        ]);

        const chRes = chSettled.status === 'fulfilled' ? chSettled.value : null;
        const evRes = evSettled.status === 'fulfilled' ? evSettled.value : null;
        const catRes = catSettled.status === 'fulfilled' ? catSettled.value : null;

        let gotChannels = false;
        if (chRes && chRes.ok) {
          const chData = (await chRes.json()) as { channels?: CricifyChannelSummary[] };
          if (Array.isArray(chData.channels)) {
            gotChannels = chData.channels.length > 0 || gotChannels;
            setCricifyChannelsByCat((prev) => ({
              ...prev,
              [catSlug]: chData.channels || [],
            }));
          }
        } else {
          failedChannels = true;
        }

        if (evRes && evRes.ok) {
          const evData = (await evRes.json()) as { events?: CricifyEvent[] };
          if (Array.isArray(evData.events)) {
            setCricifyEvents(evData.events);
          }
        }

        if (catRes && catRes.ok) {
          const catData = (await catRes.json()) as {
            categories?: CricifyVodCategorySummary[];
            rawCategories?: CricifyCategory[];
          };
          if (Array.isArray(catData.rawCategories) && catData.rawCategories.length > 0) {
            const chCats = selectCricifyChannelCategories(catData.rawCategories);
            if (chCats.length > 0) setCricifyChannelCategories(chCats);
            const vCats = selectCricifyVodCategories(catData.rawCategories);
            if (vCats.length > 0) setCricifyVodCategories(vCats);
          } else if (Array.isArray(catData.categories) && catData.categories.length > 0) {
            setCricifyVodCategories(catData.categories);
          }
          cricifyMetaLoadedRef.current = true;
        }

        if (failedChannels && (!existing || existing.length === 0)) {
          setCricifyDirectoryError('Unable to load live channels.');
        } else if (gotChannels || (existing && existing.length > 0)) {
          setCricifyDirectoryError(null);
        }
      } catch {
        failedChannels = true;
        if (!silent && (!existing || existing.length === 0)) {
          setCricifyDirectoryError('Unable to load live channels.');
        }
      } finally {
        cricifyInFlightRef.current.delete(catSlug);
        if (!silent || cricifyInFlightRef.current.size === 0) {
          setCricifyDirectoryLoading(false);
        }
        if (failedChannels && !silent && (!existing || existing.length === 0)) {
          if (cricifyRetryTimerRef.current) window.clearTimeout(cricifyRetryTimerRef.current);
          cricifyRetryTimerRef.current = window.setTimeout(() => {
            cricifyRetryTimerRef.current = null;
            void fetchCricifyDirectory(catSlug, true, true);
          }, 3000);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (view !== 'live') return;
    void fetchCricifyDirectory(activeCricifyCat, false, false);
  }, [view, activeCricifyCat, fetchCricifyDirectory]);

  // Subtle background warm-up so switching to Live renders Cricify cards immediately
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!cricifyMetaLoadedRef.current) {
        void fetchCricifyDirectory('sports', false, true);
      }
    }, 1_400);
    return () => window.clearTimeout(timer);
  }, [fetchCricifyDirectory]);

  useEffect(() => {
    if (view !== 'live' || liveChannelsLoadedRef.current) return;
    liveChannelsLoadedRef.current = true;
    fetch('/api/streams/live')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: LiveStreamsResponse | null) => {
        if (data?.channels && data.channels.length > 0) {
          setLiveChannels(data.channels);
        }
      })
      .catch(() => {
        liveChannelsLoadedRef.current = false;
      });
  }, [view]);

  // Filter matches by league / saved / search (status filter is counted per view inside MatchListPanel)
  const leagueAndSearchFiltered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allMatches.filter((m) => {
      if (view === 'saved' && !pinnedIds.has(m.id)) return false;
      if (view === 'scores' && activeLeague !== 'all' && m.league !== activeLeague) return false;
      if (q) {
        const hay = `${m.home.name} ${m.home.shortName} ${m.home.abbreviation} ${m.away.name} ${m.away.shortName} ${m.away.abbreviation} ${m.leagueName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allMatches, view, activeLeague, pinnedIds, searchQuery]);

  // Progressive non-blocking batch loader for player face portraits (never delays 1s SSE)
  const requestPlayerPhotos = useCallback((names: string[]) => {
    const missing: string[] = [];
    for (const raw of names) {
      const clean = (raw || '').trim();
      if (!clean) continue;
      const norm = normalizePlayerLookupKey(clean);
      if (!norm || requestedPhotosRef.current.has(norm)) continue;
      requestedPhotosRef.current.add(norm);
      missing.push(clean);
    }
    if (missing.length === 0) return;

    // Batch in chunks of 40 so Wikipedia API limits stay happy
    for (let i = 0; i < missing.length; i += 40) {
      const batch = missing.slice(i, i + 40);
      fetch('/api/players/photos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ names: batch }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { photos?: Record<string, string> } | null) => {
          const map = data?.photos;
          if (!map) return;
          setPlayerPhotos((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const [name, url] of Object.entries(map)) {
              if (!url) continue;
              if (next[name] !== url) {
                next[name] = url;
                changed = true;
              }
              const norm = normalizePlayerLookupKey(name);
              if (norm && next[norm] !== url) {
                next[norm] = url;
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        })
        .catch(() => {
          // Allow retry later if network hiccuped
          for (const n of batch) {
            requestedPhotosRef.current.delete(normalizePlayerLookupKey(n));
          }
        });
    }
  }, []);

  // Automatically load faces for confirmed lineups & preview leaders
  useEffect(() => {
    if (!matchDetail) return;
    const names: string[] = [];
    const collectRoster = (r: MatchDetailPayload['rosters']['home']) => {
      if (!r) return;
      for (const p of r.starters) if (p.name && !p.headshot) names.push(p.name);
      for (const p of r.bench) if (p.name && !p.headshot) names.push(p.name);
    };
    collectRoster(matchDetail.rosters.home);
    collectRoster(matchDetail.rosters.away);
    for (const l of matchDetail.leaders.home) if (l.name) names.push(l.name);
    for (const l of matchDetail.leaders.away) if (l.name) names.push(l.name);
    if (names.length > 0) {
      requestPlayerPhotos(names);
    }
  }, [matchDetail, requestPlayerPhotos]);

  // Fetch team profile (roster + fixtures + Wikipedia/Wikidata club details) with client cache
  const fetchTeamProfile = useCallback(async (league: LeagueSlug, teamId: string): Promise<TeamProfilePayload | null> => {
    const cacheKey = `${league}:${teamId}`;
    if (teamCache[cacheKey]) return teamCache[cacheKey];
    const res = await fetch(`/api/team/${encodeURIComponent(league)}/${encodeURIComponent(teamId)}`);
    if (res.status === 404) {
      setUnavailableTeamIds((prev) => {
        if (prev.has(teamId)) return prev;
        const next = new Set(prev);
        next.add(teamId);
        return next;
      });
      return null;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data: TeamProfilePayload = await res.json();
    if (data.available === false) {
      setUnavailableTeamIds((prev) => {
        const next = new Set(prev);
        next.add(teamId);
        return next;
      });
      return null;
    }
    setTeamCache((prev) => ({ ...prev, [cacheKey]: data }));
    // Merge any squad headshots already attached by the backend into shared playerPhotos cache
    const photoUpdates: Record<string, string> = {};
    const missingNames: string[] = [];
    for (const sp of data.squad || []) {
      if (sp.headshot) {
        photoUpdates[sp.name] = sp.headshot;
        photoUpdates[normalizePlayerLookupKey(sp.name)] = sp.headshot;
      } else if (sp.name) {
        missingNames.push(sp.name);
      }
    }
    if (Object.keys(photoUpdates).length > 0) {
      setPlayerPhotos((prev) => ({ ...prev, ...photoUpdates }));
    }
    if (missingNames.length > 0) {
      requestPlayerPhotos(missingNames);
    }
    return data;
  }, [teamCache, requestPlayerPhotos]);

  // Auto-load both clubs' squads when viewing pre-match Squads tab
  useEffect(() => {
    if (activeMatchTab !== 'squads' || !matchDetail) return;
    const { league, home, away } = matchDetail;
    const needHome = home.id && !teamCache[`${league}:${home.id}`] && !unavailableTeamIds.has(home.id);
    const needAway = away.id && !teamCache[`${league}:${away.id}`] && !unavailableTeamIds.has(away.id);
    if (!needHome && !needAway) return;
    setSquadsLoading(true);
    Promise.allSettled([
      needHome ? fetchTeamProfile(league, home.id) : Promise.resolve(null),
      needAway ? fetchTeamProfile(league, away.id) : Promise.resolve(null),
    ]).finally(() => setSquadsLoading(false));
  }, [activeMatchTab, matchDetail, teamCache, unavailableTeamIds, fetchTeamProfile]);

  const openClubDrawer = useCallback(async (league: LeagueSlug, teamId: string) => {
    if (!teamId || unavailableTeamIds.has(teamId)) return;
    setDrawerPlayer(null);
    setDrawerClub({ league, teamId });
    setDrawerError(null);
    if (teamCache[`${league}:${teamId}`]) {
      setDrawerLoading(false);
      return;
    }
    setDrawerLoading(true);
    try {
      const profile = await fetchTeamProfile(league, teamId);
      if (!profile) {
        setDrawerClub(null);
      }
    } catch {
      setDrawerError('Unable to load club profile.');
    } finally {
      setDrawerLoading(false);
    }
  }, [teamCache, unavailableTeamIds, fetchTeamProfile]);

  const markPlayerUnavailable = useCallback((playerKey: string, name: string) => {
    setUnavailablePlayerKeys((prev) => {
      const next = new Set(prev);
      if (playerKey) next.add(playerKey);
      const norm = normalizePlayerLookupKey(name);
      if (norm) next.add(norm);
      return next;
    });
  }, []);

  const openPlayerDrawer = useCallback(async (league: LeagueSlug, seed: PlayerDrawerSeed) => {
    const normName = normalizePlayerLookupKey(seed.name);
    if (unavailablePlayerKeys.has(seed.playerKey) || (normName && unavailablePlayerKeys.has(normName))) {
      return;
    }
    const cacheKey = `${league}:${seed.playerKey}`;
    setDrawerPlayer({ league, seed });
    setPlayerError(null);

    if (playerCache[cacheKey]) {
      setPlayerLoading(false);
      return;
    }

    setPlayerLoading(true);
    try {
      const params = new URLSearchParams();
      if (seed.name) params.set('name', seed.name);
      if (seed.teamId) params.set('teamId', seed.teamId);
      if (seed.club) params.set('club', seed.club);
      const res = await fetch(
        `/api/player/${encodeURIComponent(league)}/${encodeURIComponent(seed.playerKey)}?${params.toString()}`
      );
      if (res.status === 404) {
        markPlayerUnavailable(seed.playerKey, seed.name);
        setDrawerPlayer(null);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: PlayerProfilePayload = await res.json();
      if (!data.available) {
        markPlayerUnavailable(seed.playerKey, seed.name);
        setDrawerPlayer(null);
        return;
      }
      setPlayerCache((prev) => ({ ...prev, [cacheKey]: data }));
      if (data.headshot) {
        setPlayerPhotos((prev) => ({
          ...prev,
          [data.name]: data.headshot!,
          [normalizePlayerLookupKey(data.name)]: data.headshot!,
          [seed.name]: data.headshot!,
          [normName]: data.headshot!,
        }));
      }
    } catch {
      setPlayerError('Unable to load player details.');
    } finally {
      setPlayerLoading(false);
    }
  }, [playerCache, unavailablePlayerKeys, markPlayerUnavailable]);

  const handleSelectMatchPlayer = useCallback((p: MatchPlayer, teamId: string, clubName: string, clubLogo?: string) => {
    if (!matchDetail) return;
    const key = p.id || normalizePlayerLookupKey(p.name);
    void openPlayerDrawer(matchDetail.league, {
      playerKey: key,
      name: p.name,
      jersey: p.jersey,
      position: p.positionFull || p.position,
      teamId,
      club: clubName,
      clubLogo,
      headshot: p.headshot,
      matchStats: p.stats,
    });
  }, [matchDetail, openPlayerDrawer]);

  const handleSelectSquadPlayer = useCallback((p: SquadPlayer, teamId: string, clubName: string, clubLogo?: string) => {
    const targetLeague = drawerClub?.league || matchDetail?.league;
    if (!targetLeague) return;
    const key = p.id || normalizePlayerLookupKey(p.name);
    void openPlayerDrawer(targetLeague, {
      playerKey: key,
      name: p.name,
      jersey: p.jersey,
      position: p.position,
      teamId,
      club: clubName,
      clubLogo,
      headshot: p.headshot,
    });
  }, [drawerClub, matchDetail, openPlayerDrawer]);

  const handleSelectLeaderPlayer = useCallback((leader: TeamLeader, team: TeamRef, headshot?: string) => {
    if (!matchDetail) return;
    const key = leader.playerId || normalizePlayerLookupKey(leader.name);
    void openPlayerDrawer(matchDetail.league, {
      playerKey: key,
      name: leader.name,
      jersey: leader.jersey,
      position: leader.position,
      teamId: team.id,
      club: team.name,
      clubLogo: team.logo,
      headshot,
    });
  }, [matchDetail, openPlayerDrawer]);

  // Desktop keyboard shortcuts: 1-5 tabs, "/" or Cmd/Ctrl+K search, R refresh, Escape close
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === '/' && !inInput) {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === 'Escape' && searchOpen && !drawerClub && !drawerPlayer) {
        setSearchQuery('');
        setSearchOpen(false);
      } else if (!inInput && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === '1') {
          setView('scores');
          setMobileMatchOpen(false);
        } else if (e.key === '2') {
          setView('live');
          setMobileMatchOpen(false);
        } else if (e.key === '3') {
          setView('tables');
        } else if (e.key === '4') {
          setView('news');
        } else if (e.key === '5') {
          setView('saved');
          setStatusFilter('all');
          setMobileMatchOpen(false);
        } else if (e.key.toLowerCase() === 'r') {
          void fetchScores(selectedDate, false, true);
          if (selectedMatchRef.current) {
            void fetchMatchSummary(selectedMatchRef.current, true, true);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen, drawerClub, drawerPlayer, selectedDate, fetchScores, fetchMatchSummary]);

  const handleSelectMatch = useCallback((match: MatchListItem) => {
    setSelectedMatch(match);
    setActiveMatchTab(getDefaultMatchTab(match.state));
    setMobileMatchOpen(true);
  }, []);

  const handleOpenLiveNav = () => {
    setView('live');
    setMobileMatchOpen(false);
  };

  return (
    <div className="h-screen h-dvh flex flex-col bg-[#0A0A0C] text-[#F5F5F7] overflow-hidden">
      {/* Top Bar Contract: 3 clean single-row zones */}
      <header className="min-h-[56px] pt-[env(safe-area-inset-top,0px)] shrink-0 border-b border-white/[0.08] bg-[#0A0A0C]/95 backdrop-blur-md px-4 lg:px-5 flex items-center justify-between gap-4 z-30">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={() => {
            setView('scores');
            setActiveLeague('all');
            setStatusFilter('all');
            setMobileMatchOpen(false);
          }}
          className="flex items-center gap-2 text-[#F5F5F7] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
        >
          <BrandMark className="w-6 h-6" />
          <span className="font-display text-xl font-bold tracking-[0.06em] uppercase leading-none">
            FlashScore
          </span>
        </button>

        {/* Zone 2: Primary Nav Links (Desktop) */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium" aria-label="Primary navigation">
          <button
            type="button"
            onClick={() => {
              setView('scores');
              setMobileMatchOpen(false);
            }}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              view === 'scores'
                ? 'border-white text-white'
                : 'border-transparent text-zinc-400 hover:text-white'
            }`}
          >
            Scores
          </button>
          <button
            type="button"
            onClick={handleOpenLiveNav}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors flex items-center gap-1.5 ${
              view === 'live'
                ? 'border-white text-white'
                : 'border-transparent text-zinc-400 hover:text-white'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                totalLiveCount > 0 ? 'bg-white animate-live-dot' : 'bg-zinc-500'
              }`}
              aria-hidden="true"
            />
            <span>Live</span>
          </button>
          <button
            type="button"
            onClick={() => setView('tables')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              view === 'tables'
                ? 'border-white text-white'
                : 'border-transparent text-zinc-400 hover:text-white'
            }`}
          >
            Tables
          </button>
          <button
            type="button"
            onClick={() => setView('news')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              view === 'news'
                ? 'border-white text-white'
                : 'border-transparent text-zinc-400 hover:text-white'
            }`}
          >
            News
          </button>
          <button
            type="button"
            onClick={() => {
              setView('saved');
              setStatusFilter('all');
              setMobileMatchOpen(false);
            }}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors flex items-center gap-1.5 ${
              view === 'saved'
                ? 'border-white text-white'
                : 'border-transparent text-zinc-400 hover:text-white'
            }`}
          >
            <span>Saved</span>
            {pinnedIds.size > 0 && (
              <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{pinnedIds.size}</span>
            )}
          </button>
        </nav>

        {/* Zone 3: Search Action */}
        <div className="flex items-center gap-2 shrink-0">
          {searchOpen ? (
            <div className="flex items-center gap-1.5 bg-[#141418] border border-white/[0.14] rounded-lg px-2.5 py-1.5 w-48 sm:w-60">
              <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Club or league..."
                autoFocus
                aria-label="Search clubs or leagues"
                className="bg-transparent text-xs text-white placeholder-zinc-500 focus:outline-none w-full min-w-0"
              />
              <button
                type="button"
                aria-label="Clear and close search"
                onClick={() => {
                  setSearchQuery('');
                  setSearchOpen(false);
                }}
                className="text-zinc-500 hover:text-white shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Search matches"
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#141418] border border-white/[0.08] text-xs text-zinc-400 hover:text-white hover:border-white/[0.18] transition-colors whitespace-nowrap shrink-0 min-h-[36px]"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Search</span>
            </button>
          )}
          <DesktopPrefsButton
            perfMode={perfMode}
            effectiveEco={effectiveEco}
            onChangePerfMode={handleChangePerfMode}
            onRefreshAll={() => {
              void fetchScores(selectedDate, false, true);
              if (selectedMatchRef.current) {
                void fetchMatchSummary(selectedMatchRef.current, false, true);
              }
            }}
          />
        </div>
      </header>

      <AppStatusStrip
        serverDown={serverDown}
        onRecovered={() => {
          setServerDown(false);
          void fetchScores(selectedDate, false, true);
          if (selectedMatchRef.current) {
            void fetchMatchSummary(selectedMatchRef.current, true, true);
          }
        }}
      />

      {/* Main Workspace */}
      {view === 'live' ? (
        <ErrorBoundary scope="panel" label="Live Stream">
          <Suspense fallback={<ViewFallback />}>
            <LiveStreamView
              channels={liveChannels}
              activeChannelId={activeLiveChannelId}
              onSelectChannel={setActiveLiveChannelId}
              cricifyChannelCategories={cricifyChannelCategories}
              activeCricifyCat={activeCricifyCat}
              onSelectCricifyCat={(slug) => {
                setActiveCricifyCat(slug);
                void fetchCricifyDirectory(slug, false, false);
              }}
              cricifyChannels={cricifyChannelsByCat[activeCricifyCat] || []}
              cricifyEvents={cricifyEvents}
              cricifyVodCategories={cricifyVodCategories}
              cricifyLoading={cricifyDirectoryLoading}
              cricifyError={cricifyDirectoryError}
              onRetryCricify={() => void fetchCricifyDirectory(activeCricifyCat, true, false)}
              liveMatches={liveMatchesList}
              onOpenMatch={(match, initialTab) => {
                setSelectedMatch(match);
                setActiveMatchTab(initialTab || getDefaultMatchTab(match.state));
                setView('scores');
                setMobileMatchOpen(true);
              }}
            />
          </Suspense>
        </ErrorBoundary>
      ) : view === 'news' ? (
        <ErrorBoundary scope="panel" label="News">
          <Suspense fallback={<ViewFallback />}>
            <NewsView
              mode={newsMode}
              onModeChange={setNewsMode}
              selectedCategory={selectedNewsCategory}
              onSelectCategory={setSelectedNewsCategory}
              allData={newsCache['all'] || null}
              allLoading={newsLoading}
              allError={newsError}
              onRetryAll={() => void fetchNewsForTarget(null, false, true)}
              categoriesData={newsCategories}
              categoriesLoading={newsCategoriesLoading}
              categoriesError={newsCategoriesError}
              onRetryCategories={() => void fetchNewsCategories(false, true)}
              categoryFeed={selectedNewsCategory ? newsCache[getNewsCacheKey(selectedNewsCategory)] || null : null}
              categoryFeedLoading={newsLoading}
              categoryFeedError={newsError}
              onRetryCategoryFeed={() => {
                if (selectedNewsCategory) void fetchNewsForTarget(selectedNewsCategory, false, true);
              }}
              searchQuery={searchQuery}
            />
          </Suspense>
        </ErrorBoundary>
      ) : view === 'tables' ? (
        <main className="flex-1 overflow-y-auto pb-20 md:pb-8">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                Standings
              </h1>
            </div>

            {/* League Selector Strip */}
            <div
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1"
              role="group"
              aria-label="Select league table"
            >
              {LEAGUES.map((lg) => {
                const active = tableLeague === lg.slug;
                const isLightCrest =
                  lg.slug === 'eng.1' ||
                  lg.slug === 'fra.1' ||
                  lg.slug === 'uefa.champions' ||
                  lg.slug === 'uefa.europa';
                return (
                  <button
                    key={lg.slug}
                    type="button"
                    onClick={() => setTableLeague(lg.slug)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors border min-h-[40px] ${
                      active
                        ? 'bg-[#F5F5F7] text-[#0A0A0C] border-[#F5F5F7]'
                        : 'bg-[#111114] text-zinc-300 border-white/[0.08] hover:border-white/[0.2] hover:text-white'
                    }`}
                  >
                    <TeamBadge
                      src={lg.logoUrl}
                      name={lg.shortName}
                      size="xs"
                      className={active && isLightCrest ? 'brightness-0' : ''}
                    />
                    <span>{lg.shortName}</span>
                  </button>
                );
              })}
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-4 sm:p-6">
              <Suspense fallback={<LoadingSpinner label="Loading standings..." centered />}>
                <StandingsTable
                  standings={standingsCache[tableLeague] || null}
                  loading={standingsLoading}
                  error={standingsError}
                  unavailableTeamIds={unavailableTeamIds}
                  onRetry={() => void fetchStandings(tableLeague)}
                  onSelectTeam={(teamId) => void openClubDrawer(tableLeague, teamId)}
                />
              </Suspense>
            </div>
          </div>
        </main>
      ) : (
        <main className="flex-1 flex min-h-0 overflow-hidden">
          {/* Left Rail: Competitions (Desktop xl/lg) */}
          <aside className="hidden lg:flex w-[224px] shrink-0 flex-col border-r border-white/[0.08] bg-[#0D0D10] py-3 px-2.5 overflow-y-auto">
            <div className="space-y-0.5 pb-3 border-b border-white/[0.06]">
              <button
                type="button"
                onClick={() => {
                  setView('scores');
                  setActiveLeague('all');
                }}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                  view === 'scores' && activeLeague === 'all' && statusFilter !== 'in'
                    ? 'bg-white/[0.1] text-white'
                    : 'text-zinc-400 hover:bg-white/[0.04] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                  <span>All leagues</span>
                </span>
                <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{allMatches.length}</span>
              </button>

              <button
                type="button"
                onClick={handleOpenLiveNav}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors text-zinc-400 hover:bg-white/[0.04] hover:text-white"
              >
                <span className="flex items-center gap-2.5 truncate">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      totalLiveCount > 0 ? 'bg-white animate-live-dot' : 'bg-zinc-600'
                    }`}
                  />
                  <span>Live now</span>
                </span>
                <span className="font-mono text-[11px] text-zinc-400 tabular-nums">{totalLiveCount}</span>
              </button>
            </div>

            <div className="pt-3 space-y-0.5">
              <div className="px-2.5 pb-1.5 text-[10px] font-semibold text-zinc-500 tracking-wide">
                Competitions
              </div>
              {LEAGUES.map((lg) => {
                const stats = leagueStats.get(lg.slug);
                const active = view === 'scores' && activeLeague === lg.slug;
                return (
                  <button
                    key={lg.slug}
                    type="button"
                    onClick={() => {
                      setView('scores');
                      setActiveLeague(lg.slug);
                      setStatusFilter('all');
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                      active
                        ? 'bg-white/[0.1] text-white'
                        : 'text-zinc-400 hover:bg-white/[0.04] hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <TeamBadge src={lg.logoUrl} name={lg.shortName} size="xs" />
                      <span className="truncate">{lg.shortName}</span>
                    </span>
                    <span className="flex items-center gap-1.5 font-mono text-[10px] tabular-nums shrink-0">
                      {stats?.live ? (
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-live-dot" title={`${stats.live} live`} />
                      ) : null}
                      <span className="text-zinc-500">{stats?.total || 0}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Center Column: Match List */}
          <section
            className={`${
              mobileMatchOpen ? 'hidden lg:flex' : 'flex'
            } w-full lg:w-[356px] xl:w-[388px] shrink-0 flex-col border-r border-white/[0.08] bg-[#0F0F12] min-h-0 pb-16 md:pb-0`}
            aria-label="Matches list"
          >
            {/* Mobile Horizontal Competition Filter Chips */}
            {view === 'scores' && (
              <div className="lg:hidden flex items-center gap-1.5 px-3 pt-2.5 pb-1 overflow-x-auto no-scrollbar shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveLeague('all')}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 min-h-[34px] ${
                    activeLeague === 'all' ? 'bg-white text-[#0A0A0C]' : 'bg-white/[0.05] text-zinc-300'
                  }`}
                >
                  All
                </button>
                {LEAGUES.map((lg) => {
                  const active = activeLeague === lg.slug;
                  const isLightCrest =
                    lg.slug === 'eng.1' ||
                    lg.slug === 'fra.1' ||
                    lg.slug === 'uefa.champions' ||
                    lg.slug === 'uefa.europa';
                  return (
                    <button
                      key={lg.slug}
                      type="button"
                      onClick={() => setActiveLeague(lg.slug)}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 min-h-[34px] ${
                        active ? 'bg-white text-[#0A0A0C]' : 'bg-white/[0.05] text-zinc-300'
                      }`}
                    >
                      <TeamBadge
                        src={lg.logoUrl}
                        name={lg.code}
                        size="xs"
                        className={active && isLightCrest ? 'brightness-0' : ''}
                      />
                      <span>{lg.code}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <MatchListPanel
              matches={leagueAndSearchFiltered}
              loading={scoresLoading || (scoresRetrying && allMatches.length === 0)}
              error={scoresError}
              todayKey={todayKey}
              selectedDate={selectedDate}
              onSelectDate={(dk) => {
                setSelectedDate(dk);
              }}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusFilter}
              selectedMatchId={selectedMatch?.id ?? null}
              onSelectMatch={handleSelectMatch}
              onPrefetchMatch={prefetchMatch}
              pinnedMatchIds={pinnedIds}
              onTogglePin={togglePin}
              searchQuery={searchQuery}
              activeLeagueFilter={view === 'saved' ? 'saved' : activeLeague}
              onRetry={() => void fetchScores(selectedDate, false, true)}
            />
          </section>

          {/* Right Main Canvas: Match Center */}
          <section
            className={`${
              mobileMatchOpen ? 'flex' : 'hidden lg:flex'
            } flex-1 flex-col min-w-0 min-h-0 bg-[#0A0A0C]`}
            aria-label="Match center"
          >
            <ErrorBoundary scope="panel" label="Match Center">
            <MatchCenter
              detail={matchDetail}
              loading={detailLoading}
              error={detailError}
              isStreaming={isStreaming}
              standings={selectedMatch ? standingsCache[selectedMatch.league] || null : null}
              standingsLoading={standingsLoading}
              standingsError={standingsError}
              homeProfile={matchDetail ? teamCache[`${matchDetail.league}:${matchDetail.home.id}`] || null : null}
              awayProfile={matchDetail ? teamCache[`${matchDetail.league}:${matchDetail.away.id}`] || null : null}
              squadsLoading={squadsLoading}
              playerPhotos={playerPhotos}
              unavailablePlayerKeys={unavailablePlayerKeys}
              unavailableTeamIds={unavailableTeamIds}
              isPinned={selectedMatch ? pinnedIds.has(selectedMatch.id) : false}
              onTogglePin={() => {
                if (selectedMatch) togglePin(selectedMatch.id);
              }}
              onRefresh={() => {
                if (selectedMatch) void fetchMatchSummary(selectedMatch, false, true);
              }}
              onRetryStandings={() => {
                if (selectedMatch) void fetchStandings(selectedMatch.league);
              }}
              onSelectClub={(teamId) => {
                if (matchDetail) void openClubDrawer(matchDetail.league, teamId);
              }}
              onSelectMatchPlayer={handleSelectMatchPlayer}
              onSelectSquadPlayer={handleSelectSquadPlayer}
              onSelectLeaderPlayer={handleSelectLeaderPlayer}
              onBack={() => setMobileMatchOpen(false)}
              activeTab={activeMatchTab}
              onTabChange={setActiveMatchTab}
              matchVideos={
                selectedMatch
                  ? matchVideosCache[`${selectedMatch.league}:${selectedMatch.id}`]?.videos ||
                    matchDetail?.videos ||
                    []
                  : []
              }
              matchGoalHighlights={
                selectedMatch
                  ? matchVideosCache[`${selectedMatch.league}:${selectedMatch.id}`]
                      ?.goalHighlights || []
                  : []
              }
              matchCricifyContext={
                selectedMatch
                  ? matchVideosCache[`${selectedMatch.league}:${selectedMatch.id}`]
                      ?.cricify || null
                  : null
              }
              matchVideosLoading={matchVideosLoading}
              onRefreshVideos={() => {
                if (selectedMatch) void fetchMatchVideos(selectedMatch, false, true);
              }}
            />
            </ErrorBoundary>
          </section>
        </main>
      )}

      {drawerClub && (
        <Suspense fallback={null}>
          <ClubDrawer
            profile={teamCache[`${drawerClub.league}:${drawerClub.teamId}`] || null}
            loading={drawerLoading}
            error={drawerError}
            playerPhotos={playerPhotos}
            unavailablePlayerKeys={unavailablePlayerKeys}
            onSelectPlayer={handleSelectSquadPlayer}
            onClose={() => {
              if (!drawerPlayer) setDrawerClub(null);
            }}
            onRetry={() => void openClubDrawer(drawerClub.league, drawerClub.teamId)}
          />
        </Suspense>
      )}

      {drawerPlayer && (
        <Suspense fallback={null}>
          <PlayerDrawer
            seed={drawerPlayer.seed}
            profile={playerCache[`${drawerPlayer.league}:${drawerPlayer.seed.playerKey}`] || null}
            loading={playerLoading}
            error={playerError}
            canSelectClub={Boolean(
              (playerCache[`${drawerPlayer.league}:${drawerPlayer.seed.playerKey}`]?.teamId || drawerPlayer.seed.teamId) &&
                !unavailableTeamIds.has(
                  playerCache[`${drawerPlayer.league}:${drawerPlayer.seed.playerKey}`]?.teamId ||
                    drawerPlayer.seed.teamId ||
                    ''
                )
            )}
            onSelectClub={(teamId) => void openClubDrawer(drawerPlayer.league, teamId)}
            onClose={() => setDrawerPlayer(null)}
            onRetry={() => void openPlayerDrawer(drawerPlayer.league, drawerPlayer.seed)}
          />
        </Suspense>
      )}

      {/* Mobile Bottom Thumb Navigation (<= 15% viewport height cap: 60px / 844px = 7.1%) */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 min-h-[60px] pb-[env(safe-area-inset-bottom,0px)] bg-[#0D0D10]/95 backdrop-blur-md border-t border-white/[0.08] grid grid-cols-5 items-center"
        aria-label="Mobile navigation"
      >
        <button
          type="button"
          onClick={() => {
            setView('scores');
            setStatusFilter('all');
            setMobileMatchOpen(false);
          }}
          className={`flex flex-col items-center justify-center gap-1 h-full text-[10px] font-medium ${
            view === 'scores' && statusFilter !== 'in' ? 'text-white' : 'text-zinc-500'
          }`}
        >
          <Globe className="w-5 h-5" />
          <span>Scores</span>
        </button>

        <button
          type="button"
          onClick={handleOpenLiveNav}
          className={`flex flex-col items-center justify-center gap-1 h-full text-[10px] font-medium ${
            view === 'live' ? 'text-white' : 'text-zinc-500'
          }`}
        >
          <Radio className="w-5 h-5" />
          <span>Live{totalLiveCount > 0 ? ` (${totalLiveCount})` : ''}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setView('news');
            setMobileMatchOpen(false);
          }}
          className={`flex flex-col items-center justify-center gap-1 h-full text-[10px] font-medium ${
            view === 'news' ? 'text-white' : 'text-zinc-500'
          }`}
        >
          <Newspaper className="w-5 h-5" />
          <span>News</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setView('tables');
            setMobileMatchOpen(false);
          }}
          className={`flex flex-col items-center justify-center gap-1 h-full text-[10px] font-medium ${
            view === 'tables' ? 'text-white' : 'text-zinc-500'
          }`}
        >
          <Table2 className="w-5 h-5" />
          <span>Tables</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setView('saved');
            setStatusFilter('all');
            setMobileMatchOpen(false);
          }}
          className={`flex flex-col items-center justify-center gap-1 h-full text-[10px] font-medium ${
            view === 'saved' ? 'text-white' : 'text-zinc-500'
          }`}
        >
          <Star className="w-5 h-5" fill={view === 'saved' ? 'currentColor' : 'none'} />
          <span>Saved</span>
        </button>
      </nav>
    </div>
  );
}
