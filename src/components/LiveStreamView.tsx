/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronRight,
  Film,
  ListVideo,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Tv,
  X,
  Zap,
} from 'lucide-react';
import { formatKickoffTime } from '../lib/football';
import {
  getCricifyChannelMonogram,
  sortCricifyStreamCandidates,
} from '../lib/cricify/matching';
import type {
  CricifyChannelDetail,
  CricifyChannelSummary,
  CricifyEvent,
  CricifyPlaylistItem,
  CricifyResolvedStream,
  CricifyStreamItem,
  CricifyVodCategorySummary,
} from '../lib/cricify/types';
import type { LiveChannel, MatchListItem } from '../lib/types';
import { HlsVideoPlayer, type SeekRequest } from './HlsVideoPlayer';
import { TeamBadge } from './Icons';
import { LoadingSpinner } from './LoadingSpinner';

interface LiveStreamViewProps {
  channels: LiveChannel[];
  activeChannelId: string;
  onSelectChannel: (channelId: string) => void;
  cricifyChannelCategories: CricifyVodCategorySummary[];
  activeCricifyCat: string;
  onSelectCricifyCat: (slug: string) => void;
  cricifyChannels: CricifyChannelSummary[];
  cricifyEvents: CricifyEvent[];
  cricifyVodCategories: CricifyVodCategorySummary[];
  cricifyLoading: boolean;
  cricifyError: string | null;
  onRetryCricify: () => void;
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

type LiveNavMode = 'cricify' | 'events' | 'playlists' | 'channels';

function ChannelEmblem({
  src,
  name,
  active = false,
}: {
  src?: string;
  name: string;
  active?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const monogram = useMemo(() => getCricifyChannelMonogram(name), [name]);

  if (src && !failed) {
    return (
      <span
        className={`w-10 h-10 rounded-lg inline-flex items-center justify-center p-1.5 shrink-0 transition-colors ${
          active
            ? 'bg-[#0A0A0C]/10 border border-[#0A0A0C]/15'
            : 'bg-white/[0.06] border border-white/[0.08]'
        }`}
      >
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className="w-full h-full object-contain"
        />
      </span>
    );
  }

  return (
    <span
      className={`w-10 h-10 rounded-lg inline-flex items-center justify-center font-display text-sm font-bold tracking-wider shrink-0 transition-colors ${
        active
          ? 'bg-[#0A0A0C] text-[#F5F5F7]'
          : 'bg-gradient-to-br from-white/[0.11] to-white/[0.03] border border-white/[0.1] text-white'
      }`}
      aria-hidden="true"
    >
      {monogram}
    </span>
  );
}

function EqualizerGlyph({ active }: { active: boolean }) {
  return (
    <span
      className={`inline-flex items-end gap-[2px] h-3.5 shrink-0 ${
        active ? 'text-[#0A0A0C]' : 'text-white'
      }`}
      aria-hidden="true"
    >
      <span className="w-[2.5px] h-full rounded-full bg-current animate-eq-1" />
      <span className="w-[2.5px] h-full rounded-full bg-current animate-eq-2" />
      <span className="w-[2.5px] h-full rounded-full bg-current animate-eq-3" />
    </span>
  );
}

export function LiveStreamView({
  channels,
  activeChannelId,
  onSelectChannel,
  cricifyChannelCategories,
  activeCricifyCat,
  onSelectCricifyCat,
  cricifyChannels,
  cricifyEvents,
  cricifyVodCategories,
  cricifyLoading,
  cricifyError,
  onRetryCricify,
  liveMatches,
  onOpenMatch,
}: LiveStreamViewProps) {
  const activeChannel = channels.find((c) => c.id === activeChannelId) || channels[0] || null;
  const [seekRequest, setSeekRequest] = useState<SeekRequest | null>(null);

  const mainRef = useRef<HTMLElement | null>(null);
  const prevScoresRef = useRef<Record<string, string>>({});
  const [liveGoalSignals, setLiveGoalSignals] = useState<LiveGoalSignal[]>([]);

  const [navMode, setNavMode] = useState<LiveNavMode>('cricify');
  const [selectedVodCatId, setSelectedVodCatId] = useState<string>('205');
  const [playlistItems, setPlaylistItems] = useState<CricifyPlaylistItem[]>([]);
  const [playlistLoading, setPlaylistLoading] = useState(false);
  const [playlistError, setPlaylistError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Active Cricify stream playback state
  const [activeCricifyKey, setActiveCricifyKey] = useState<string>('');
  const [customResolved, setCustomResolved] = useState<CricifyResolvedStream | null>(null);
  const [customStreamTitle, setCustomStreamTitle] = useState<string>('');
  const [customStreamSubtitle, setCustomStreamSubtitle] = useState<string>('');
  const [customResolving, setCustomResolving] = useState(false);
  const [customResolveError, setCustomResolveError] = useState<string | null>(null);
  const [isPlayingCustomStream, setIsPlayingCustomStream] = useState(false);
  const [streamList, setStreamList] = useState<CricifyStreamItem[]>([]);
  const [activeStreamIdx, setActiveStreamIdx] = useState(0);

  const channelDetailCacheRef = useRef<Map<string, CricifyChannelDetail>>(new Map());
  const playlistCacheRef = useRef<Map<string, CricifyPlaylistItem[]>>(new Map());
  const resolveAbortRef = useRef<AbortController | null>(null);
  const autoFailedOverRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    return () => {
      resolveAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (cricifyVodCategories.length > 0 && !cricifyVodCategories.some((c) => c.id === selectedVodCatId)) {
      setSelectedVodCatId(cricifyVodCategories[0].id);
    }
  }, [cricifyVodCategories, selectedVodCatId]);

  const fetchPlaylist = useCallback(async (catId: string, forceFresh = false) => {
    if (!catId) return;
    const cached = playlistCacheRef.current.get(catId);
    if (!forceFresh && cached) {
      setPlaylistItems(cached);
      setPlaylistError(null);
      return;
    }
    setPlaylistLoading(true);
    setPlaylistError(null);
    try {
      const res = await fetch(
        `/api/cricify/playlist?catId=${encodeURIComponent(catId)}${forceFresh ? '&fresh=1' : ''}`
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { items?: CricifyPlaylistItem[] };
      const items = data.items || [];
      playlistCacheRef.current.set(catId, items);
      setPlaylistItems(items);
    } catch {
      if (!cached) {
        setPlaylistItems([]);
        setPlaylistError('Unable to load playlist.');
      }
    } finally {
      setPlaylistLoading(false);
    }
  }, []);

  useEffect(() => {
    if (navMode !== 'playlists' || !selectedVodCatId) return;
    void fetchPlaylist(selectedVodCatId, false);
  }, [navMode, selectedVodCatId, fetchPlaylist]);

  const scrollStageIntoView = useCallback(() => {
    mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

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
      setCustomResolveError('Stream unavailable');
    } finally {
      if (resolveAbortRef.current === controller) {
        setCustomResolving(false);
      }
    }
  }, []);

  const playCricifyChannel = useCallback(
    async (slug: string, title: string, subtitle: string, presetStreams?: CricifyStreamItem[]) => {
      autoFailedOverRef.current.clear();
      setActiveCricifyKey(slug);
      scrollStageIntoView();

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
          setCustomResolveError(null);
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
            setCustomResolveError('Feed unavailable');
            return;
          }
        }
      }

      if (!streams || streams.length === 0) {
        setCustomResolving(false);
        setCustomResolveError('No feeds active');
        return;
      }

      const ranked = sortCricifyStreamCandidates(streams);
      setStreamList(ranked);
      setActiveStreamIdx(0);
      await resolveStreamItem(ranked[0], title, subtitle);
    },
    [resolveStreamItem, scrollStageIntoView]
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
    setActiveCricifyKey(`pl:${item.id}`);
    setStreamList([synthetic]);
    setActiveStreamIdx(0);
    scrollStageIntoView();
    void resolveStreamItem(synthetic, item.name, item.groupTitle || 'Playlist');
  };

  // Detect live goal changes to surface quick replay button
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
      setLiveGoalSignals((prev) => [...newAlerts, ...prev].slice(0, 3));
    }
  }, [liveMatches]);

  const filteredCricifyChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return cricifyChannels;
    return cricifyChannels.filter(
      (c) => c.title.toLowerCase().includes(q) || c.category.toLowerCase().includes(q)
    );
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
    return playlistItems.filter(
      (p) => p.name.toLowerCase().includes(q) || p.groupTitle.toLowerCase().includes(q)
    );
  }, [playlistItems, searchQuery]);

  const filteredFeaturedChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.shortName.toLowerCase().includes(q)
    );
  }, [channels, searchQuery]);

  return (
    <main ref={mainRef} className="flex-1 overflow-y-auto pb-20 md:pb-12">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-6 space-y-5">
        {/* Compact Icon-First Header + Search */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <Radio className="w-5 h-5 text-white shrink-0" aria-hidden="true" />
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white leading-none">
              Live TV
            </h1>
            <span className="font-mono text-xs text-zinc-500 tabular-nums whitespace-nowrap">
              {cricifyChannels.length + channels.length} · {liveMatches.length} live
            </span>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="flex items-center gap-2 flex-1 sm:w-56 bg-[#111114] border border-white/[0.1] rounded-lg px-2.5 py-1.5 min-h-[38px]">
              <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search channels..."
                aria-label="Search live channels and events"
                className="bg-transparent text-xs text-white placeholder-zinc-500 focus:outline-none w-full min-w-0"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear channel search"
                  className="text-zinc-500 hover:text-white shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onRetryCricify}
              aria-label="Refresh live channels"
              title="Refresh channels"
              className="p-2 rounded-lg bg-[#111114] border border-white/[0.1] text-zinc-400 hover:text-white hover:border-white/[0.2] transition-colors min-h-[38px] min-w-[38px] flex items-center justify-center shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${cricifyLoading ? 'animate-spin text-white' : ''}`} />
            </button>
          </div>
        </div>

        {/* Concise Goal Alert Banner */}
        {liveGoalSignals.length > 0 && (
          <div className="rounded-xl border border-white/[0.12] bg-[#111114] px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <Zap className="w-4 h-4 text-white shrink-0" />
              <span className="text-xs font-semibold text-white truncate">
                {liveGoalSignals[0].scoreLabel} · {liveGoalSignals[0].minuteLabel}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSeekRequest({ secondsFromLive: 24, nonce: Date.now() })}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200 transition-colors min-h-[34px] whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Replay</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenMatch(liveGoalSignals[0].match, 'videos')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.08] text-zinc-200 hover:bg-white/[0.14] text-xs font-medium transition-colors min-h-[34px] whitespace-nowrap"
              >
                <Film className="w-3.5 h-3.5" />
                <span>Clips</span>
              </button>
            </div>
          </div>
        )}

        {/* Top Theater Stage + Live Matches Sidebar */}
        <div className="grid grid-cols-1 lg:grid-cols-[1.6fr_1fr] gap-4 items-start">
          <div className="space-y-2.5 min-w-0">
            {isPlayingCustomStream ? (
              customResolving ? (
                <div className="aspect-[16/9] rounded-xl border border-white/[0.08] bg-[#0B0B0E] flex items-center justify-center">
                  <LoadingSpinner label={customStreamTitle || 'Connecting...'} />
                </div>
              ) : customResolveError ? (
                <div className="aspect-[16/9] rounded-xl border border-white/[0.08] bg-[#0B0B0E] flex flex-col items-center justify-center gap-3 p-6 text-center">
                  <Radio className="w-6 h-6 text-zinc-500" />
                  <p className="text-xs font-medium text-zinc-300">{customResolveError}</p>
                  <div className="flex items-center gap-2 flex-wrap justify-center">
                    {streamList[activeStreamIdx] && (
                      <button
                        type="button"
                        onClick={() =>
                          void resolveStreamItem(
                            streamList[activeStreamIdx],
                            customStreamTitle,
                            customStreamSubtitle
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200 min-h-[38px]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Retry</span>
                      </button>
                    )}
                    {streamList.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const nextIdx = (activeStreamIdx + 1) % streamList.length;
                          setActiveStreamIdx(nextIdx);
                          void resolveStreamItem(streamList[nextIdx], customStreamTitle, customStreamSubtitle);
                        }}
                        className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-white/[0.1] text-white text-xs font-medium hover:bg-white/[0.16] min-h-[38px]"
                      >
                        <span>Next</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setIsPlayingCustomStream(false);
                        setCustomResolved(null);
                        setActiveCricifyKey('');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.06] text-zinc-300 hover:text-white text-xs font-medium min-h-[38px]"
                    >
                      <Tv className="w-3.5 h-3.5" />
                      <span>Featured</span>
                    </button>
                  </div>
                </div>
              ) : customResolved ? (
                <div className="space-y-2">
                  {customResolved.mediaKind === 'embed' ? (
                    <div className="rounded-xl border border-white/[0.09] bg-[#0B0B0E] overflow-hidden">
                      <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-[#111114] border-b border-white/[0.07]">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-white animate-live-dot shrink-0" />
                          <span className="text-xs font-semibold text-white truncate">
                            {customStreamTitle}
                          </span>
                        </div>
                        <Tv className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                      </div>
                      <iframe
                        src={customResolved.url}
                        title={customStreamTitle || 'Live Channel'}
                        allow="autoplay; fullscreen; encrypted-media"
                        allowFullScreen
                        className="w-full aspect-[16/9] bg-black border-0"
                      />
                    </div>
                  ) : (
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
                  )}

                  {/* Feed Switcher Bar */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                      {streamList.length > 1 &&
                        streamList.map((s, idx) => {
                          const active = idx === activeStreamIdx;
                          return (
                            <button
                              key={`${s.title}-${idx}`}
                              type="button"
                              onClick={() => {
                                setActiveStreamIdx(idx);
                                void resolveStreamItem(s, customStreamTitle, customStreamSubtitle);
                              }}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs whitespace-nowrap shrink-0 border transition-colors min-h-[34px] ${
                                active
                                  ? 'bg-[#F5F5F7] text-[#0A0A0C] border-[#F5F5F7] font-semibold'
                                  : 'bg-[#111114] text-zinc-300 border-white/[0.08] hover:border-white/[0.2] hover:text-white'
                              }`}
                            >
                              <Play className="w-3 h-3 fill-current" />
                              <span>{s.title || `Feed ${idx + 1}`}</span>
                            </button>
                          );
                        })}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setIsPlayingCustomStream(false);
                        setCustomResolved(null);
                        setActiveCricifyKey('');
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#111114] border border-white/[0.08] text-xs text-zinc-400 hover:text-white transition-colors whitespace-nowrap min-h-[34px]"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Close TV</span>
                    </button>
                  </div>
                </div>
              ) : null
            ) : activeChannel ? (
              <HlsVideoPlayer
                src={activeChannel.streamUrl}
                title={activeChannel.name}
                subtitle={activeChannel.category}
                isLive={activeChannel.isLive24x7}
                autoPlay
                seekRequest={seekRequest}
              />
            ) : null}
          </div>

          {/* Live Matches Compact Column */}
          <aside
            className="rounded-xl border border-white/[0.08] bg-[#111114] p-3.5 space-y-3"
            aria-label="Live matches right now"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
              <div className="flex items-center gap-2">
                <Tv className="w-4 h-4 text-zinc-300" />
                <h2 className="text-xs font-semibold text-white">In Play</h2>
              </div>
              <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{liveMatches.length}</span>
            </div>

            {liveMatches.length === 0 ? (
              cricifyEvents.length > 0 ? (
                <div className="space-y-1.5 max-h-[320px] overflow-y-auto pr-0.5">
                  {cricifyEvents.slice(0, 6).map((ev) => {
                    const key = ev.slug || ev.id;
                    const active = isPlayingCustomStream && activeCricifyKey === key;
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() =>
                          void playCricifyChannel(key, ev.title, ev.eventType || 'Live Event', ev.links)
                        }
                        className={`w-full rounded-lg border p-2.5 text-left flex items-center justify-between gap-2.5 transition-colors ${
                          active
                            ? 'bg-[#F5F5F7] text-[#0A0A0C] border-[#F5F5F7]'
                            : 'bg-white/[0.025] text-white border-white/[0.07] hover:border-white/[0.18]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Zap
                            className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#0A0A0C]' : 'text-zinc-400'}`}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-medium truncate">{ev.title}</div>
                            <div
                              className={`text-[10px] font-mono truncate capitalize ${
                                active ? 'text-[#0A0A0C]/65' : 'text-zinc-500'
                              }`}
                            >
                              {ev.eventType || ev.eventCat || 'Live'}
                            </div>
                          </div>
                        </div>
                        {active ? (
                          <EqualizerGlyph active />
                        ) : (
                          <Play className="w-3 h-3 text-zinc-400 fill-current shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="py-5 text-center space-y-1.5">
                  <Radio className="w-5 h-5 text-zinc-700 mx-auto" />
                  <p className="text-xs text-zinc-500">No live matches</p>
                </div>
              )
            ) : (
              <div className="space-y-2 max-h-[320px] overflow-y-auto pr-0.5">
                {liveMatches.slice(0, 8).map((m) => (
                  <div
                    key={m.id}
                    className="rounded-lg border border-white/[0.07] bg-white/[0.025] p-2.5 space-y-2 hover:border-white/[0.16] transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-zinc-500">
                      <span className="truncate">{m.leagueShort}</span>
                      <span className="inline-flex items-center gap-1 text-white font-semibold tabular-nums shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-live-dot" />
                        <span>{m.statusShort || m.clock || formatKickoffTime(m.date)}</span>
                      </span>
                    </div>

                    <div className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <TeamBadge src={m.home.logo} name={m.home.name} size="xs" />
                          <span className="font-medium text-zinc-100 truncate">{m.home.shortName}</span>
                        </span>
                        <span className="font-mono font-bold text-white tabular-nums">{m.home.score}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <TeamBadge src={m.away.logo} name={m.away.name} size="xs" />
                          <span className="font-medium text-zinc-100 truncate">{m.away.shortName}</span>
                        </span>
                        <span className="font-mono font-bold text-white tabular-nums">{m.away.score}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 pt-1 border-t border-white/[0.05]">
                      <button
                        type="button"
                        onClick={() => onOpenMatch(m, 'live')}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white text-[#0A0A0C] text-[11px] font-semibold hover:bg-zinc-200 transition-colors min-h-[34px]"
                      >
                        <Tv className="w-3 h-3" />
                        <span>Watch</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenMatch(m, 'videos')}
                        aria-label={`Clips for ${m.home.shortName} vs ${m.away.shortName}`}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.06] text-zinc-200 hover:bg-white/[0.12] text-[11px] font-medium transition-colors min-h-[34px]"
                      >
                        <Film className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenMatch(m)}
                        aria-label={`Open ${m.home.shortName} vs ${m.away.shortName}`}
                        className="inline-flex items-center justify-center px-2 py-1.5 rounded-md bg-white/[0.06] text-zinc-200 hover:bg-white/[0.12] transition-colors min-h-[34px]"
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>

        {/* Interactive Showcase Tabs + Full-Width Animated Channel Cards */}
        <section className="space-y-4" aria-label="Live broadcast channels">
          <div className="flex items-center justify-between gap-3 flex-wrap border-b border-white/[0.08] pb-3">
            <div className="flex items-center flex-wrap gap-1.5 w-full sm:w-auto" role="tablist" aria-label="Live directory tabs">
              <button
                type="button"
                role="tab"
                aria-selected={navMode === 'cricify'}
                onClick={() => setNavMode('cricify')}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[38px] ${
                  navMode === 'cricify'
                    ? 'bg-[#F5F5F7] text-[#0A0A0C] font-semibold'
                    : 'bg-[#111114] text-zinc-300 border border-white/[0.08] hover:border-white/[0.2] hover:text-white'
                }`}
              >
                <Tv className="w-3.5 h-3.5 shrink-0" />
                <span>Channels</span>
                {cricifyChannels.length > 0 && (
                  <span className={`font-mono text-[10px] tabular-nums ${navMode === 'cricify' ? 'text-[#0A0A0C]/70' : 'text-zinc-500'}`}>
                    {cricifyChannels.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={navMode === 'events'}
                onClick={() => setNavMode('events')}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[38px] ${
                  navMode === 'events'
                    ? 'bg-[#F5F5F7] text-[#0A0A0C] font-semibold'
                    : 'bg-[#111114] text-zinc-300 border border-white/[0.08] hover:border-white/[0.2] hover:text-white'
                }`}
              >
                <Zap className="w-3.5 h-3.5 shrink-0" />
                <span>Events</span>
                {cricifyEvents.length > 0 && (
                  <span className={`font-mono text-[10px] tabular-nums ${navMode === 'events' ? 'text-[#0A0A0C]/70' : 'text-zinc-500'}`}>
                    {cricifyEvents.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={navMode === 'playlists'}
                onClick={() => setNavMode('playlists')}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[38px] ${
                  navMode === 'playlists'
                    ? 'bg-[#F5F5F7] text-[#0A0A0C] font-semibold'
                    : 'bg-[#111114] text-zinc-300 border border-white/[0.08] hover:border-white/[0.2] hover:text-white'
                }`}
              >
                <ListVideo className="w-3.5 h-3.5 shrink-0" />
                <span>Playlists</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={navMode === 'channels'}
                onClick={() => setNavMode('channels')}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[38px] ${
                  navMode === 'channels'
                    ? 'bg-[#F5F5F7] text-[#0A0A0C] font-semibold'
                    : 'bg-[#111114] text-zinc-300 border border-white/[0.08] hover:border-white/[0.2] hover:text-white'
                }`}
              >
                <Radio className="w-3.5 h-3.5 shrink-0" />
                <span>Featured</span>
                <span className={`font-mono text-[10px] tabular-nums ${navMode === 'channels' ? 'text-[#0A0A0C]/70' : 'text-zinc-500'}`}>
                  {channels.length}
                </span>
              </button>
            </div>

            {/* Channel Category Switcher when multiple Cricify TV categories exist */}
            {navMode === 'cricify' && cricifyChannelCategories.length > 1 && (
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                {cricifyChannelCategories.map((cat) => {
                  const active = cat.slug === activeCricifyCat;
                  return (
                    <button
                      key={cat.id || cat.slug}
                      type="button"
                      onClick={() => onSelectCricifyCat(cat.slug)}
                      className={`px-2.5 py-1.5 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors min-h-[34px] ${
                        active
                          ? 'bg-white/[0.14] text-white font-semibold'
                          : 'bg-white/[0.04] text-zinc-400 hover:text-white'
                      }`}
                    >
                      {cat.title}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* TAB 1: CRICIFY ANIMATED CHANNEL CARDS GRID */}
          {navMode === 'cricify' && (
            cricifyLoading && cricifyChannels.length === 0 ? (
              <div className="py-14">
                <LoadingSpinner label="Loading channels..." centered />
              </div>
            ) : cricifyError && filteredCricifyChannels.length === 0 ? (
              <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-10 text-center space-y-3">
                <Tv className="w-7 h-7 text-zinc-500 mx-auto" />
                <p className="text-sm font-medium text-zinc-200">{cricifyError}</p>
                <button
                  type="button"
                  onClick={onRetryCricify}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200 transition-colors min-h-[40px]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
              </div>
            ) : filteredCricifyChannels.length === 0 ? (
              <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-10 text-center space-y-2.5">
                <Tv className="w-7 h-7 text-zinc-600 mx-auto" />
                <p className="text-sm text-zinc-300">No channels found</p>
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="text-xs font-medium text-white underline underline-offset-4 hover:text-zinc-300"
                  >
                    Clear search
                  </button>
                )}
              </div>
            ) : (
              <div
                className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3"
                data-testid="cricify-channel-cards"
              >
                {filteredCricifyChannels.map((ch, idx) => {
                  const isActive = isPlayingCustomStream && activeCricifyKey === ch.slug;
                  return (
                    <button
                      key={`${ch.slug}-${idx}`}
                      type="button"
                      onClick={() => void playCricifyChannel(ch.slug, ch.title, ch.category || 'Sports TV')}
                      style={{ '--enter-delay': `${Math.min(idx, 18) * 22}ms` } as React.CSSProperties}
                      className={`group animate-card-enter rounded-xl border p-3.5 text-left flex flex-col justify-between gap-3 transition-all duration-150 min-h-[104px] hover:-translate-y-0.5 active:scale-[0.98] ${
                        isActive
                          ? 'bg-[#F5F5F7] text-[#0A0A0C] border-[#F5F5F7] shadow-lg'
                          : 'bg-[#111114] text-[#F5F5F7] border-white/[0.08] hover:border-white/[0.24] hover:bg-[#16161B]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 w-full">
                        <ChannelEmblem src={ch.channelLogo} name={ch.title} active={isActive} />
                        {isActive ? (
                          <EqualizerGlyph active />
                        ) : (
                          <span className="w-7 h-7 rounded-full inline-flex items-center justify-center bg-white/[0.05] text-zinc-400 group-hover:bg-white group-hover:text-[#0A0A0C] transition-colors shrink-0">
                            <Play className="w-3 h-3 fill-current ml-0.5" />
                          </span>
                        )}
                      </div>

                      <div className="min-w-0 w-full space-y-0.5">
                        <div className="text-xs sm:text-[13px] font-semibold leading-snug line-clamp-2 capitalize">
                          {ch.title}
                        </div>
                        <div
                          className={`text-[10px] font-mono truncate capitalize ${
                            isActive ? 'text-[#0A0A0C]/65' : 'text-zinc-500'
                          }`}
                        >
                          {ch.category || 'Live TV'}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )
          )}

          {/* TAB 2: CRICIFY EVENTS CARDS */}
          {navMode === 'events' && (
            cricifyLoading && cricifyEvents.length === 0 ? (
              <div className="py-14">
                <LoadingSpinner label="Loading events..." centered />
              </div>
            ) : filteredCricifyEvents.length === 0 ? (
              <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-10 text-center space-y-2">
                <Zap className="w-7 h-7 text-zinc-600 mx-auto" />
                <p className="text-sm text-zinc-300">No live events right now</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredCricifyEvents.map((ev, idx) => {
                  const key = ev.slug || ev.id;
                  const isActive = isPlayingCustomStream && activeCricifyKey === key;
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() =>
                        void playCricifyChannel(key, ev.title, ev.eventType || 'Live Event', ev.links)
                      }
                      style={{ '--enter-delay': `${Math.min(idx, 18) * 24}ms` } as React.CSSProperties}
                      className={`group animate-card-enter rounded-xl border p-3.5 text-left flex items-center justify-between gap-3 transition-all duration-150 min-h-[82px] hover:-translate-y-0.5 active:scale-[0.98] ${
                        isActive
                          ? 'bg-[#F5F5F7] text-[#0A0A0C] border-[#F5F5F7]'
                          : 'bg-[#111114] text-[#F5F5F7] border-white/[0.08] hover:border-white/[0.24] hover:bg-[#16161B]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {ev.eventLogo ? (
                          <TeamBadge src={ev.eventLogo} name={ev.title} size="md" />
                        ) : (
                          <ChannelEmblem name={ev.title} active={isActive} />
                        )}
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-xs sm:text-[13px] font-semibold leading-snug line-clamp-2">
                            {ev.title}
                          </div>
                          <div
                            className={`font-mono text-[10px] truncate ${
                              isActive ? 'text-[#0A0A0C]/65' : 'text-zinc-500'
                            }`}
                          >
                            {[ev.eventType || ev.eventCat || 'Live', ev.links.length ? `${ev.links.length} feeds` : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </div>
                      </div>
                      {isActive ? (
                        <EqualizerGlyph active />
                      ) : (
                        <span className="w-8 h-8 rounded-full inline-flex items-center justify-center bg-white/[0.05] text-zinc-400 group-hover:bg-white group-hover:text-[#0A0A0C] transition-colors shrink-0">
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )
          )}

          {/* TAB 3: PLAYLISTS VOD CARDS */}
          {navMode === 'playlists' && (
            <div className="space-y-4">
              {cricifyVodCategories.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                  {cricifyVodCategories.map((cat) => {
                    const active = selectedVodCatId === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedVodCatId(cat.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[36px] ${
                          active
                            ? 'bg-white text-[#0A0A0C] font-semibold'
                            : 'bg-[#111114] border border-white/[0.08] text-zinc-400 hover:text-white'
                        }`}
                      >
                        {cat.title}
                      </button>
                    );
                  })}
                </div>
              )}

              {playlistLoading && playlistItems.length === 0 ? (
                <div className="py-12">
                  <LoadingSpinner label="Loading playlist..." centered />
                </div>
              ) : playlistError && playlistItems.length === 0 ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-8 text-center space-y-3">
                  <ListVideo className="w-6 h-6 text-zinc-500 mx-auto" />
                  <p className="text-xs text-zinc-300">{playlistError}</p>
                  <button
                    type="button"
                    onClick={() => void fetchPlaylist(selectedVodCatId, true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200 min-h-[38px]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Retry</span>
                  </button>
                </div>
              ) : filteredPlaylistItems.length === 0 ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-10 text-center space-y-2">
                  <ListVideo className="w-7 h-7 text-zinc-600 mx-auto" />
                  <p className="text-sm text-zinc-300">No streams found</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
                  {filteredPlaylistItems.slice(0, 60).map((item, idx) => {
                    const isActive = isPlayingCustomStream && activeCricifyKey === `pl:${item.id}`;
                    return (
                      <button
                        key={`${item.id}-${idx}`}
                        type="button"
                        onClick={() => playPlaylistItem(item)}
                        style={{ '--enter-delay': `${Math.min(idx, 18) * 20}ms` } as React.CSSProperties}
                        className={`group animate-card-enter rounded-xl border p-3.5 text-left flex flex-col justify-between gap-3 transition-all duration-150 min-h-[100px] hover:-translate-y-0.5 active:scale-[0.98] ${
                          isActive
                            ? 'bg-[#F5F5F7] text-[#0A0A0C] border-[#F5F5F7]'
                            : 'bg-[#111114] text-[#F5F5F7] border-white/[0.08] hover:border-white/[0.24] hover:bg-[#16161B]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 w-full">
                          <ChannelEmblem src={item.logo} name={item.name} active={isActive} />
                          {isActive ? (
                            <EqualizerGlyph active />
                          ) : (
                            <span className="w-7 h-7 rounded-full inline-flex items-center justify-center bg-white/[0.05] text-zinc-400 group-hover:bg-white group-hover:text-[#0A0A0C] transition-colors shrink-0">
                              <Play className="w-3 h-3 fill-current ml-0.5" />
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 w-full space-y-0.5">
                          <div className="text-xs font-semibold leading-snug line-clamp-2">{item.name}</div>
                          <div
                            className={`text-[10px] font-mono truncate ${
                              isActive ? 'text-[#0A0A0C]/65' : 'text-zinc-500'
                            }`}
                          >
                            {item.groupTitle || 'Stream'}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: FEATURED 24/7 FLASHSCORE STREAMS CARDS */}
          {navMode === 'channels' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {filteredFeaturedChannels.map((ch, idx) => {
                const isActive = !isPlayingCustomStream && ch.id === activeChannel?.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => {
                      setIsPlayingCustomStream(false);
                      setActiveCricifyKey('');
                      onSelectChannel(ch.id);
                      scrollStageIntoView();
                    }}
                    style={{ '--enter-delay': `${Math.min(idx, 12) * 28}ms` } as React.CSSProperties}
                    className={`group animate-card-enter rounded-xl border p-3.5 text-left flex flex-col justify-between gap-3 transition-all duration-150 min-h-[104px] hover:-translate-y-0.5 active:scale-[0.98] ${
                      isActive
                        ? 'bg-[#F5F5F7] text-[#0A0A0C] border-[#F5F5F7]'
                        : 'bg-[#111114] text-[#F5F5F7] border-white/[0.08] hover:border-white/[0.24] hover:bg-[#16161B]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 w-full">
                      <ChannelEmblem src={ch.logoUrl} name={ch.shortName || ch.name} active={isActive} />
                      {isActive ? (
                        <EqualizerGlyph active />
                      ) : (
                        <span className="w-7 h-7 rounded-full inline-flex items-center justify-center bg-white/[0.05] text-zinc-400 group-hover:bg-white group-hover:text-[#0A0A0C] transition-colors shrink-0">
                          <Play className="w-3 h-3 fill-current ml-0.5" />
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 w-full space-y-0.5">
                      <div className="text-xs sm:text-[13px] font-semibold truncate">{ch.name}</div>
                      <div
                        className={`text-[10px] font-mono truncate ${
                          isActive ? 'text-[#0A0A0C]/65' : 'text-zinc-500'
                        }`}
                      >
                        {ch.category}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
