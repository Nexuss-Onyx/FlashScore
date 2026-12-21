/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Radio, RotateCcw, Search, Tv, X, Zap } from 'lucide-react';
import { formatKickoffTime } from '../lib/football';
import type { LiveChannel, MatchListItem } from '../lib/types';
import type {
  CricifyChannelDetail,
  CricifyChannelSummary,
  CricifyEvent,
  CricifyPlaylistItem,
  CricifyResolvedStream,
  CricifyStreamItem,
  CricifyVodCategorySummary,
} from '../lib/cricify/types';
import { HlsVideoPlayer, type SeekRequest } from './HlsVideoPlayer';
import { TeamBadge } from './Icons';

interface LiveStreamViewProps {
  channels: LiveChannel[];
  activeChannelId: string;
  onSelectChannel: (channelId: string) => void;
  liveMatches: MatchListItem[];
  onOpenMatch: (match: MatchListItem, initialTab?: 'live' | 'videos') => void;
}

interface LiveGoalSignal {
  matchId: string;
  match: MatchListItem;
  scoreLabel: string;
  minuteLabel: string;
  detectedAt: number;
}

type LiveNavMode = 'channels' | 'cricify' | 'events' | 'playlists';

export function LiveStreamView({
  channels,
  activeChannelId,
  onSelectChannel,
  liveMatches,
  onOpenMatch,
}: LiveStreamViewProps) {
  const activeChannel = channels.find((c) => c.id === activeChannelId) || channels[0] || null;
  const [seekRequest, setSeekRequest] = useState<SeekRequest | null>(null);

  const prevScoresRef = useRef<Record<string, string>>({});
  const [liveGoalSignals, setLiveGoalSignals] = useState<LiveGoalSignal[]>([]);

  // Cricify directory state for top-level Live view
  const [navMode, setNavMode] = useState<LiveNavMode>('channels');
  const [cricifyChannels, setCricifyChannels] = useState<CricifyChannelSummary[]>([]);
  const [cricifyEvents, setCricifyEvents] = useState<CricifyEvent[]>([]);
  const [vodCategories, setVodCategories] = useState<CricifyVodCategorySummary[]>([]);
  const [selectedVodCatId, setSelectedVodCatId] = useState<string>('205');
  const [playlistItems, setPlaylistItems] = useState<CricifyPlaylistItem[]>([]);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Active Cricify custom stream playback state
  const [customResolved, setCustomResolved] = useState<CricifyResolvedStream | null>(null);
  const [customStreamTitle, setCustomStreamTitle] = useState<string>('');
  const [customStreamSubtitle, setCustomStreamSubtitle] = useState<string>('');
  const [customResolving, setCustomResolving] = useState(false);
  const [customResolveError, setCustomResolveError] = useState<string | null>(null);
  const [isPlayingCustomStream, setIsPlayingCustomStream] = useState(false);
  const [streamList, setStreamList] = useState<CricifyStreamItem[]>([]);
  const [activeStreamIdx, setActiveStreamIdx] = useState(0);

  const channelDetailCacheRef = useRef<Map<string, CricifyChannelDetail>>(new Map());
  const resolveAbortRef = useRef<AbortController | null>(null);
  const autoFailedOverRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    return () => {
      resolveAbortRef.current?.abort();
    };
  }, []);

  // Fetch Cricify directory on mount
  useEffect(() => {
    let cancelled = false;
    setDirectoryLoading(true);
    Promise.all([
      fetch('/api/cricify/channels?cat=sports').then((r) => (r.ok ? r.json() : null)),
      fetch('/api/cricify/events').then((r) => (r.ok ? r.json() : null)),
      fetch('/api/cricify/categories').then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([chData, evData, catData]) => {
        if (cancelled) return;
        if (chData?.channels) setCricifyChannels(chData.channels);
        if (evData?.events) setCricifyEvents(evData.events);
        if (catData?.categories) setVodCategories(catData.categories);
      })
      .catch(() => {
        // Fallback gracefully
      })
      .finally(() => {
        if (!cancelled) setDirectoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Fetch playlist items when selected
  useEffect(() => {
    if (navMode !== 'playlists' || !selectedVodCatId) return;
    let cancelled = false;
    fetch(`/api/cricify/playlist?catId=${encodeURIComponent(selectedVodCatId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.items) setPlaylistItems(data.items);
      })
      .catch(() => {
        if (!cancelled) setPlaylistItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [navMode, selectedVodCatId]);

  const resolveStreamItem = useCallback(async (item: CricifyStreamItem, title: string, subtitle: string) => {
    resolveAbortRef.current?.abort();
    const controller = new AbortController();
    resolveAbortRef.current = controller;

    setCustomResolving(true);
    setCustomResolveError(null);
    setCustomStreamTitle(title);
    setCustomStreamSubtitle(subtitle);
    setIsPlayingCustomStream(true);

    try {
      const res = await fetch('/api/cricify/resolve', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          link: item.link,
          api: item.api,
          type: item.type,
          title: item.title,
          headers: item.headers,
          drmType: item.drmType,
          drmLicense: item.drmLicense,
          geo: item.geo,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const resolved: CricifyResolvedStream = await res.json();
      if (resolveAbortRef.current !== controller) return;
      setCustomResolved(resolved);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setCustomResolved(null);
      setCustomResolveError('Could not load stream. Try another feed.');
    } finally {
      if (resolveAbortRef.current === controller) {
        setCustomResolving(false);
      }
    }
  }, []);

  const playCricifyChannel = useCallback(
    async (slug: string, title: string, subtitle: string, presetStreams?: CricifyStreamItem[]) => {
      autoFailedOverRef.current.clear();
      let streams = presetStreams;
      if (!streams || streams.length === 0) {
        const cached = channelDetailCacheRef.current.get(slug);
        if (cached) {
          streams = cached.streamUrls;
        } else {
          resolveAbortRef.current?.abort();
          const controller = new AbortController();
          resolveAbortRef.current = controller;
          setCustomResolving(true);
          setIsPlayingCustomStream(true);
          setCustomStreamTitle(title);
          setCustomStreamSubtitle(subtitle);
          try {
            const res = await fetch(`/api/cricify/channel/${encodeURIComponent(slug)}`, {
              signal: controller.signal,
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const detail: CricifyChannelDetail = await res.json();
            if (resolveAbortRef.current !== controller) return;
            channelDetailCacheRef.current.set(slug, detail);
            streams = detail.streamUrls;
          } catch (err) {
            if ((err as { name?: string })?.name === 'AbortError') return;
            setCustomResolving(false);
            setCustomResolveError(`Feeds for "${title}" could not be loaded.`);
            return;
          }
        }
      }

      if (!streams || streams.length === 0) {
        setCustomResolving(false);
        setCustomResolveError(`No active streams on ${title}.`);
        return;
      }

      setStreamList(streams);
      setActiveStreamIdx(0);
      await resolveStreamItem(streams[0], title, subtitle);
    },
    [resolveStreamItem]
  );

  const playPlaylistItem = (item: CricifyPlaylistItem) => {
    const customHeaders: Record<string, string> = {};
    if (item.userAgent) customHeaders['User-Agent'] = item.userAgent;
    if (item.referrer) customHeaders.Referer = item.referrer;
    if (item.origin) customHeaders.Origin = item.origin;
    if (item.cookie) customHeaders.Cookie = item.cookie;

    const synthetic: CricifyStreamItem = {
      title: item.name,
      link: item.link,
      api: null,
      type: item.drmLicense ? 7 : 0,
      headers: customHeaders,
      drmType: item.drmScheme,
      drmLicense: item.drmLicense,
      geo: null,
    };
    setStreamList([synthetic]);
    setActiveStreamIdx(0);
    void resolveStreamItem(synthetic, item.name, item.groupTitle || 'Cricify Playlist');
  };

  // GoalHighlighter.AI-style live scoreboard delta detector across all active matches
  useEffect(() => {
    const newAlerts: LiveGoalSignal[] = [];
    const nextSnapshot: Record<string, string> = {};
    for (const m of liveMatches) {
      const scoreKey = `${m.home.score}-${m.away.score}`;
      nextSnapshot[m.id] = scoreKey;
      const prev = prevScoresRef.current[m.id];
      if (prev && prev !== scoreKey) {
        newAlerts.push({
          matchId: m.id,
          match: m,
          scoreLabel: `${m.home.shortName} ${m.home.score} - ${m.away.score} ${m.away.shortName}`,
          minuteLabel: m.statusShort || m.clock || 'LIVE',
          detectedAt: Date.now(),
        });
      }
    }
    prevScoresRef.current = nextSnapshot;
    if (newAlerts.length > 0) {
      setLiveGoalSignals((prev) => [...newAlerts, ...prev].slice(0, 4));
    }
  }, [liveMatches]);

  const scoringMatchesCount = useMemo(
    () => liveMatches.filter((m) => (Number(m.home.score) || 0) + (Number(m.away.score) || 0) > 0).length,
    [liveMatches]
  );

  const filteredCricifyChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return cricifyChannels;
    return cricifyChannels.filter((c) => c.title.toLowerCase().includes(q) || c.category.toLowerCase().includes(q));
  }, [cricifyChannels, searchQuery]);

  const filteredCricifyEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return cricifyEvents;
    return cricifyEvents.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        e.eventType.toLowerCase().includes(q) ||
        e.teamAName.toLowerCase().includes(q) ||
        e.teamBName.toLowerCase().includes(q)
    );
  }, [cricifyEvents, searchQuery]);

  const filteredPlaylistItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return playlistItems;
    return playlistItems.filter((p) => p.name.toLowerCase().includes(q) || p.groupTitle.toLowerCase().includes(q));
  }, [playlistItems, searchQuery]);

  return (
    <main className="flex-1 overflow-y-auto pb-20 md:pb-12">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-6">
        {/* Header Row */}
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-baseline gap-3">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
              Live Stream &amp; TV
            </h1>
            <span className="font-mono text-xs text-zinc-500 tabular-nums">
              {channels.length + cricifyChannels.length} channels · {liveMatches.length} live matches
            </span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[11px] text-zinc-400">
            <Zap className="w-3.5 h-3.5 text-white" />
            <span>GoalHighlighter monitor · {scoringMatchesCount} scoring fixtures</span>
          </div>
        </div>

        {/* Real-time Score-Delta Goal Alert Banner */}
        {liveGoalSignals.length > 0 && (
          <div className="rounded-xl border border-white/[0.12] bg-[#111114] px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5 min-w-0">
              <Zap className="w-4 h-4 text-white shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white truncate">
                  Goal Detected · {liveGoalSignals[0].scoreLabel} ({liveGoalSignals[0].minuteLabel})
                </div>
                <div className="font-mono text-[10px] text-zinc-400">
                  Score Delta confirmed · 18s highlight replay ready in DVR buffer
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSeekRequest({ secondsFromLive: 24, nonce: Date.now() })}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Replay 18s</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenMatch(liveGoalSignals[0].match, 'videos')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.08] text-zinc-200 hover:bg-white/[0.14] text-xs font-medium transition-colors"
              >
                <span>Match Videos</span>
              </button>
            </div>
          </div>
        )}

        {/* Active Player Stage (Standard or Custom Cricify Stream) */}
        <div className="grid grid-cols-1 lg:grid-cols-[1.65fr_1fr] gap-5 items-start">
          <div className="space-y-2.5">
            {isPlayingCustomStream ? (
              customResolving ? (
                <div className="aspect-[16/9] rounded-xl border border-white/[0.08] bg-[#0B0B0E] flex flex-col items-center justify-center gap-2.5">
                  <div className="w-8 h-8 rounded-full border-2 border-white/25 border-t-white animate-spin" />
                  <span className="font-mono text-xs text-zinc-400">Connecting {customStreamTitle}...</span>
                </div>
              ) : customResolveError ? (
                <div className="aspect-[16/9] rounded-xl border border-white/[0.08] bg-[#0B0B0E] flex flex-col items-center justify-center gap-3 p-6 text-center">
                  <Radio className="w-6 h-6 text-zinc-500" />
                  <p className="text-xs text-zinc-300">{customResolveError}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setIsPlayingCustomStream(false);
                      setCustomResolved(null);
                    }}
                    className="px-3.5 py-2 rounded-lg bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200"
                  >
                    Back to FlashScore Channels
                  </button>
                </div>
              ) : customResolved ? (
                <div className="space-y-2">
                  <HlsVideoPlayer
                    src={customResolved.proxyUrl}
                    title={customStreamTitle}
                    subtitle={customStreamSubtitle}
                    isLive
                    autoPlay
                    mediaKind={customResolved.mediaKind}
                    drm={customResolved.drm}
                    hasAlternateStream={streamList.length > 1}
                    onPlaybackError={() => {
                      if (streamList.length <= 1) return;
                      if (autoFailedOverRef.current.size >= streamList.length - 1) return;
                      autoFailedOverRef.current.add(activeStreamIdx);
                      const nextIdx = (activeStreamIdx + 1) % streamList.length;
                      if (autoFailedOverRef.current.has(nextIdx)) return;
                      setActiveStreamIdx(nextIdx);
                      void resolveStreamItem(streamList[nextIdx], customStreamTitle, customStreamSubtitle);
                    }}
                    onTryAlternateStream={() => {
                      if (streamList.length <= 1) return;
                      const nextIdx = (activeStreamIdx + 1) % streamList.length;
                      setActiveStreamIdx(nextIdx);
                      void resolveStreamItem(streamList[nextIdx], customStreamTitle, customStreamSubtitle);
                    }}
                  />
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => {
                        setIsPlayingCustomStream(false);
                        setCustomResolved(null);
                      }}
                      className="text-xs text-zinc-400 hover:text-white underline underline-offset-4"
                    >
                      ← Back to standard channels
                    </button>
                    {streamList.length > 1 && (
                      <span className="font-mono text-[10px] text-zinc-500">
                        Feed {activeStreamIdx + 1} of {streamList.length}
                      </span>
                    )}
                  </div>
                </div>
              ) : null
            ) : activeChannel ? (
              <HlsVideoPlayer
                src={activeChannel.streamUrl}
                title={activeChannel.name}
                subtitle={`${activeChannel.category} · ${activeChannel.description}`}
                isLive={activeChannel.isLive24x7}
                autoPlay
                seekRequest={seekRequest}
              />
            ) : null}
          </div>

          {/* Channel / Source Rail with Tab Switcher */}
          <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-1.5 overflow-x-auto no-scrollbar pb-1 border-b border-white/[0.06]">
              <button
                type="button"
                onClick={() => setNavMode('channels')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors min-h-[32px] ${
                  navMode === 'channels'
                    ? 'bg-white text-[#0A0A0C] font-semibold'
                    : 'bg-white/[0.04] text-zinc-400 hover:text-white'
                }`}
              >
                Featured ({channels.length})
              </button>
              <button
                type="button"
                onClick={() => setNavMode('cricify')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors min-h-[32px] ${
                  navMode === 'cricify'
                    ? 'bg-white text-[#0A0A0C] font-semibold'
                    : 'bg-white/[0.04] text-zinc-400 hover:text-white'
                }`}
              >
                Cricify TVs ({cricifyChannels.length})
              </button>
              <button
                type="button"
                onClick={() => setNavMode('events')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors min-h-[32px] ${
                  navMode === 'events'
                    ? 'bg-white text-[#0A0A0C] font-semibold'
                    : 'bg-white/[0.04] text-zinc-400 hover:text-white'
                }`}
              >
                Events ({cricifyEvents.length})
              </button>
              <button
                type="button"
                onClick={() => setNavMode('playlists')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors min-h-[32px] ${
                  navMode === 'playlists'
                    ? 'bg-white text-[#0A0A0C] font-semibold'
                    : 'bg-white/[0.04] text-zinc-400 hover:text-white'
                }`}
              >
                Playlists
              </button>
            </div>

            {/* Search Filter for Directory */}
            {navMode !== 'channels' && (
              <div className="flex items-center gap-1.5 bg-[#0A0A0C] border border-white/[0.08] rounded-lg px-2.5 py-1.5">
                <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Cricify streams..."
                  aria-label="Search Cricify channels or events"
                  className="bg-transparent text-xs text-white placeholder-zinc-500 focus:outline-none w-full min-w-0"
                />
                {searchQuery && (
                  <button type="button" onClick={() => setSearchQuery('')} className="text-zinc-500 hover:text-white">
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            {navMode === 'channels' && (
              <div className="space-y-1.5 max-h-80 overflow-y-auto pr-0.5" role="listbox" aria-label="Featured live channels">
                {channels.map((ch) => {
                  const active = !isPlayingCustomStream && ch.id === activeChannel?.id;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        setIsPlayingCustomStream(false);
                        onSelectChannel(ch.id);
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-left transition-colors min-h-[48px] ${
                        active ? 'bg-[#F5F5F7] text-[#0A0A0C]' : 'bg-white/[0.03] text-zinc-200 hover:bg-white/[0.07]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {ch.logoUrl ? (
                          <TeamBadge src={ch.logoUrl} name={ch.shortName} size="sm" />
                        ) : (
                          <span
                            className={`w-7 h-7 rounded-md inline-flex items-center justify-center shrink-0 ${
                              active ? 'bg-black/10 text-[#0A0A0C]' : 'bg-white/[0.06] text-zinc-300'
                            }`}
                          >
                            <Radio className="w-3.5 h-3.5" />
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">{ch.name}</div>
                          <div className={`text-[11px] truncate ${active ? 'text-zinc-600' : 'text-zinc-500'}`}>
                            {ch.category}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`font-mono text-[10px] font-semibold shrink-0 flex items-center gap-1 ${
                          active ? 'text-[#0A0A0C]' : 'text-zinc-400'
                        }`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-[#0A0A0C]' : 'bg-white animate-live-dot'}`} />
                        <span>LIVE</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {navMode === 'cricify' && (
              <div className="space-y-1.5 max-h-80 overflow-y-auto pr-0.5">
                {directoryLoading ? (
                  <div className="py-8 text-center text-xs text-zinc-500">Loading Cricify channels...</div>
                ) : filteredCricifyChannels.length === 0 ? (
                  <div className="py-8 text-center text-xs text-zinc-500">No channels found.</div>
                ) : (
                  filteredCricifyChannels.map((ch: CricifyChannelSummary) => (
                    <button
                      key={ch.slug}
                      type="button"
                      onClick={() => void playCricifyChannel(ch.slug, ch.title, 'Cricify Sports TV')}
                      className="w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] text-zinc-200 text-left transition-colors min-h-[44px]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {ch.channelLogo ? (
                          <TeamBadge src={ch.channelLogo} name={ch.title} size="xs" />
                        ) : (
                          <Tv className="w-3.5 h-3.5 shrink-0 text-zinc-500" />
                        )}
                        <span className="text-xs font-medium truncate">{ch.title}</span>
                      </div>
                      <span className="font-mono text-[10px] text-zinc-400 shrink-0">PLAY</span>
                    </button>
                  ))
                )}
              </div>
            )}

            {navMode === 'events' && (
              <div className="space-y-1.5 max-h-80 overflow-y-auto pr-0.5">
                {filteredCricifyEvents.length === 0 ? (
                  <div className="py-8 text-center text-xs text-zinc-500">No events found.</div>
                ) : (
                  filteredCricifyEvents.map((ev) => (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() =>
                        void playCricifyChannel(
                          ev.slug || ev.id,
                          ev.title,
                          ev.eventType || 'Live Football Event',
                          ev.links
                        )
                      }
                      className="w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] text-zinc-200 text-left transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {ev.eventLogo && <TeamBadge src={ev.eventLogo} name={ev.title} size="xs" />}
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate">{ev.title}</div>
                          <div className="font-mono text-[10px] text-zinc-500 truncate">{ev.eventType || 'Football'}</div>
                        </div>
                      </div>
                      <span className="font-mono text-[10px] text-zinc-400 shrink-0">TUNE</span>
                    </button>
                  ))
                )}
              </div>
            )}

            {navMode === 'playlists' && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-1">
                  {vodCategories.map((cat) => {
                    const active = selectedVodCatId === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedVodCatId(cat.id)}
                        className={`px-2.5 py-1 rounded text-[11px] font-mono whitespace-nowrap shrink-0 transition-colors ${
                          active ? 'bg-white text-[#0A0A0C] font-semibold' : 'bg-white/[0.05] text-zinc-400 hover:text-white'
                        }`}
                      >
                        {cat.title}
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-1.5 max-h-64 overflow-y-auto pr-0.5">
                  {filteredPlaylistItems.length === 0 ? (
                    <div className="py-6 text-center text-xs text-zinc-500">No playlist streams found.</div>
                  ) : (
                    filteredPlaylistItems.slice(0, 40).map((item) => (
                      <button
                        key={`${item.id}-${item.name}`}
                        type="button"
                        onClick={() => playPlaylistItem(item)}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] text-zinc-200 text-left transition-colors min-h-[40px]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {item.logo ? (
                            <TeamBadge src={item.logo} name={item.name} size="xs" />
                          ) : (
                            <Radio className="w-3.5 h-3.5 shrink-0 text-zinc-500" />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-medium truncate">{item.name}</div>
                            <div className="font-mono text-[10px] text-zinc-500 truncate">{item.groupTitle}</div>
                          </div>
                        </div>
                        <span className="font-mono text-[10px] text-zinc-400 shrink-0">PLAY</span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Live Matches Happening Now */}
        <section className="space-y-3" aria-label="Live matches right now">
          <div className="flex items-baseline justify-between gap-2 pb-1 border-b border-white/[0.08]">
            <h2 className="font-display text-xl font-bold tracking-tight text-white">Matches In Play</h2>
            <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{liveMatches.length} active</span>
          </div>

          {liveMatches.length === 0 ? (
            <div className="rounded-xl border border-white/[0.07] bg-[#111114] p-8 text-center space-y-1.5">
              <p className="text-sm text-zinc-300">No matches in play right now.</p>
              <p className="text-xs text-zinc-500">
                24/7 live football channels above remain active with real-time ABR streaming.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {liveMatches.map((m) => (
                <div
                  key={m.id}
                  className="rounded-xl border border-white/[0.08] bg-[#111114] p-3.5 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-zinc-500">
                    <span className="truncate">{m.leagueShort}</span>
                    <span className="inline-flex items-center gap-1.5 text-white font-semibold tabular-nums shrink-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-white animate-live-dot" />
                      <span>{m.statusShort || m.clock || formatKickoffTime(m.date)}</span>
                    </span>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <TeamBadge src={m.home.logo} name={m.home.name} size="xs" />
                        <span className="text-sm font-medium text-[#F5F5F7] truncate">{m.home.shortName}</span>
                      </div>
                      <span className="font-mono text-sm font-bold text-white tabular-nums">{m.home.score}</span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <TeamBadge src={m.away.logo} name={m.away.name} size="xs" />
                        <span className="text-sm font-medium text-[#F5F5F7] truncate">{m.away.shortName}</span>
                      </div>
                      <span className="font-mono text-sm font-bold text-white tabular-nums">{m.away.score}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() => onOpenMatch(m, 'live')}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200 transition-colors min-h-[36px]"
                    >
                      <Tv className="w-3.5 h-3.5" />
                      <span>Watch Live</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenMatch(m, 'videos')}
                      className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-white/[0.05] text-zinc-200 hover:bg-white/[0.1] text-xs font-medium transition-colors min-h-[36px]"
                    >
                      <span>Videos</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenMatch(m)}
                      className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-lg bg-white/[0.05] text-zinc-200 hover:bg-white/[0.1] text-xs font-medium transition-colors min-h-[36px]"
                      aria-label={`Open ${m.home.shortName} vs ${m.away.shortName} match center`}
                    >
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
