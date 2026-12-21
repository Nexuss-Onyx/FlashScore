import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clapperboard, ExternalLink, Film, Play, Radio, RefreshCw, Tv, Zap } from 'lucide-react';
import { buildHlsProxyUrl, extractGoalHighlighterMoments } from '../lib/football';
import type {
  CricifyChannelDetail,
  CricifyResolvedStream,
  CricifyStreamItem,
} from '../lib/cricify/types';
import type {
  CricifyMatchContextChannel,
  GoalHighlightMoment,
  MatchDetailPayload,
  MatchVideoCategory,
  MatchVideoClip,
  MatchVideosCricifyContext,
} from '../lib/types';
import { HlsVideoPlayer, type SeekRequest } from './HlsVideoPlayer';
import { TeamBadge } from './Icons';

interface MatchVideosPanelProps {
  detail: MatchDetailPayload;
  videos: MatchVideoClip[];
  goalHighlights?: GoalHighlightMoment[];
  cricifyContext?: MatchVideosCricifyContext | null;
  loading: boolean;
  onRefresh: () => void;
}

const CATEGORY_LABELS: Record<'all' | MatchVideoCategory, string> = {
  all: 'All',
  goal: 'Goals',
  highlights: 'Highlights',
  extended: 'Extended',
  analysis: 'Post-Match',
};

type SourceFilter = 'all' | 'espn' | 'cricify';

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatRelativePublished(iso?: string): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const diffMin = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const h = Math.floor(diffMin / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function isCricifySource(source: string): boolean {
  return source.trim().toLowerCase().includes('cricify');
}

function isEspnSource(source: string): boolean {
  return source.trim().toLowerCase() === 'espn';
}

export function MatchVideosPanel({
  detail,
  videos,
  goalHighlights,
  cricifyContext = null,
  loading,
  onRefresh,
}: MatchVideosPanelProps) {
  const [filter, setFilter] = useState<'all' | MatchVideoCategory>('all');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [selectedClipId, setSelectedClipId] = useState<string>('');
  const [seekRequest, setSeekRequest] = useState<SeekRequest | null>(null);

  // Interactive Cricify Broadcaster / Replay Channel player state inside Videos tab
  const [activeCricifyChannel, setActiveCricifyChannel] = useState<CricifyMatchContextChannel | null>(null);
  const [cricifyStreams, setCricifyStreams] = useState<CricifyStreamItem[]>([]);
  const [cricifyStreamIdx, setCricifyStreamIdx] = useState(0);
  const [cricifyResolved, setCricifyResolved] = useState<CricifyResolvedStream | null>(null);
  const [cricifyLoading, setCricifyLoading] = useState(false);
  const [cricifyError, setCricifyError] = useState<string | null>(null);
  const channelCacheRef = useRef<Map<string, CricifyChannelDetail>>(new Map());

  const detectedGoals = useMemo(() => {
    if (goalHighlights && goalHighlights.length > 0) return goalHighlights;
    return extractGoalHighlighterMoments(detail, videos);
  }, [goalHighlights, detail, videos]);

  const sourceCounts = useMemo(() => {
    let espn = 0;
    let cricify = 0;
    for (const v of videos) {
      if (isEspnSource(v.source)) espn += 1;
      else if (isCricifySource(v.source)) cricify += 1;
    }
    return { espn, cricify };
  }, [videos]);

  const sourceFilteredVideos = useMemo(() => {
    if (sourceFilter === 'espn') return videos.filter((v) => isEspnSource(v.source));
    if (sourceFilter === 'cricify') return videos.filter((v) => isCricifySource(v.source));
    return videos;
  }, [videos, sourceFilter]);

  const availableCategories = useMemo(() => {
    const counts: Record<MatchVideoCategory, number> = {
      goal: 0,
      highlights: 0,
      extended: 0,
      analysis: 0,
    };
    for (const v of sourceFilteredVideos) {
      counts[v.category] += 1;
    }
    const order: MatchVideoCategory[] = ['goal', 'highlights', 'extended', 'analysis'];
    return {
      counts,
      tabs: order.filter((cat) => counts[cat] > 0),
    };
  }, [sourceFilteredVideos]);

  const filteredVideos = useMemo(() => {
    if (filter === 'all') return sourceFilteredVideos;
    return sourceFilteredVideos.filter((v) => v.category === filter);
  }, [sourceFilteredVideos, filter]);

  useEffect(() => {
    setFilter('all');
    setSourceFilter('all');
    setSelectedClipId(videos[0]?.id || '');
    setSeekRequest(null);
    setActiveCricifyChannel(null);
    setCricifyStreams([]);
    setCricifyResolved(null);
    setCricifyError(null);
  }, [detail.id]);

  useEffect(() => {
    if (filteredVideos.length === 0) {
      setSelectedClipId('');
      return;
    }
    if (!activeCricifyChannel && !filteredVideos.some((v) => v.id === selectedClipId)) {
      setSelectedClipId(filteredVideos[0].id);
    }
  }, [filteredVideos, selectedClipId, activeCricifyChannel]);

  const activeClip = activeCricifyChannel
    ? null
    : filteredVideos.find((v) => v.id === selectedClipId) || filteredVideos[0] || null;

  const recentGoals = useMemo(
    () =>
      detail.keyEvents.filter(
        (k) => k.kind === 'goal' || k.kind === 'penalty' || k.kind === 'own-goal'
      ),
    [detail.keyEvents]
  );

  const awaitingGoalClips =
    detail.state === 'in' &&
    recentGoals.length > availableCategories.counts.goal;

  const hlsOrMp4Src = activeClip
    ? activeClip.hlsUrl
      ? buildHlsProxyUrl(activeClip.hlsUrl)
      : activeClip.mp4Url || ''
    : '';

  const resolveCricifyStreamItem = useCallback(async (item: CricifyStreamItem) => {
    setCricifyLoading(true);
    setCricifyError(null);
    try {
      const res = await fetch('/api/cricify/resolve', {
        method: 'POST',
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
      setCricifyResolved(resolved);
    } catch {
      setCricifyResolved(null);
      setCricifyError('Unable to play this Cricify broadcaster feed.');
    } finally {
      setCricifyLoading(false);
    }
  }, []);

  const handleOpenCricifyChannel = useCallback(
    async (ch: CricifyMatchContextChannel) => {
      setActiveCricifyChannel(ch);
      setSelectedClipId('');
      setCricifyError(null);
      setCricifyResolved(null);

      let streams: CricifyStreamItem[] = [];
      const cached = channelCacheRef.current.get(ch.slug);
      if (cached) {
        streams = cached.streamUrls;
      } else {
        setCricifyLoading(true);
        try {
          const res = await fetch(`/api/cricify/channel/${encodeURIComponent(ch.slug)}`);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data: CricifyChannelDetail = await res.json();
          channelCacheRef.current.set(ch.slug, data);
          streams = data.streamUrls;
        } catch {
          setCricifyStreams([]);
          setCricifyLoading(false);
          setCricifyError(`Could not load feeds for ${ch.title}.`);
          return;
        }
      }

      if (streams.length === 0) {
        setCricifyStreams([]);
        setCricifyLoading(false);
        setCricifyError(`No streams currently available on ${ch.title}.`);
        return;
      }

      const preferredIdx = streams.findIndex((s) => (s.link || '').toLowerCase().includes('.m3u8'));
      const startIdx = preferredIdx >= 0 ? preferredIdx : 0;
      setCricifyStreams(streams);
      setCricifyStreamIdx(startIdx);
      await resolveCricifyStreamItem(streams[startIdx]);
    },
    [resolveCricifyStreamItem]
  );

  const handleSelectGoalMoment = (goal: GoalHighlightMoment) => {
    setActiveCricifyChannel(null);
    if (goal.matchedClipId) {
      const matched = videos.find((v) => v.id === goal.matchedClipId);
      if (matched) {
        setSourceFilter('all');
        if (filter !== 'all' && filter !== matched.category) {
          setFilter('all');
        }
        setSelectedClipId(matched.id);
        return;
      }
    }
    const highlightClip =
      videos.find((v) => v.category === 'highlights' || v.category === 'extended') || videos[0];
    if (highlightClip) {
      setSourceFilter('all');
      if (filter !== 'all' && filter !== highlightClip.category) {
        setFilter('all');
      }
      setSelectedClipId(highlightClip.id);
      setSeekRequest({ progress: goal.timelineProgress, nonce: Date.now() });
    }
  };

  const hasCricifyDetails = Boolean(
    cricifyContext &&
      (cricifyContext.matchedEvents.length > 0 ||
        cricifyContext.broadcasterChannels.length > 0)
  );

  return (
    <div className="space-y-4">
      {/* Source + Category Filters + Auto-Sync */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {(sourceCounts.espn > 0 && sourceCounts.cricify > 0) && (
            <>
              <button
                type="button"
                onClick={() => setSourceFilter('all')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors min-h-[34px] ${
                  sourceFilter === 'all'
                    ? 'bg-white/[0.14] text-white font-semibold'
                    : 'bg-white/[0.04] text-zinc-400 hover:text-white'
                }`}
              >
                All Sources
              </button>
              <button
                type="button"
                onClick={() => setSourceFilter('espn')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors min-h-[34px] ${
                  sourceFilter === 'espn'
                    ? 'bg-white/[0.14] text-white font-semibold'
                    : 'bg-white/[0.04] text-zinc-400 hover:text-white'
                }`}
              >
                ESPN ({sourceCounts.espn})
              </button>
              <button
                type="button"
                onClick={() => setSourceFilter('cricify')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors min-h-[34px] ${
                  sourceFilter === 'cricify'
                    ? 'bg-white/[0.14] text-white font-semibold'
                    : 'bg-white/[0.04] text-zinc-400 hover:text-white'
                }`}
              >
                Cricify ({sourceCounts.cricify})
              </button>
              <span className="h-4 w-px bg-white/[0.08] mx-0.5 shrink-0" aria-hidden="true" />
            </>
          )}

          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors min-h-[34px] ${
              filter === 'all'
                ? 'bg-[#F5F5F7] text-[#0A0A0C] font-semibold'
                : 'bg-white/[0.05] text-zinc-400 hover:text-white'
            }`}
          >
            All {sourceFilteredVideos.length > 0 ? `(${sourceFilteredVideos.length})` : ''}
          </button>
          {availableCategories.tabs.map((cat) => {
            const active = filter === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setFilter(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors min-h-[34px] ${
                  active
                    ? 'bg-[#F5F5F7] text-[#0A0A0C] font-semibold'
                    : 'bg-white/[0.05] text-zinc-400 hover:text-white'
                }`}
              >
                {CATEGORY_LABELS[cat]} ({availableCategories.counts[cat]})
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh match videos"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-[11px] font-mono text-zinc-300 transition-colors min-h-[34px]"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          <span>{detail.state === 'in' ? 'Auto-sync' : 'Refresh'}</span>
        </button>
      </div>

      {/* Live Goal Sync Banner */}
      {awaitingGoalClips && (
        <div className="rounded-lg border border-white/[0.09] bg-[#111114] px-3.5 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-live-dot shrink-0" />
            <span className="text-xs text-zinc-200 truncate">
              Goal scored ({recentGoals[recentGoals.length - 1]?.playerName || 'Goal'}{' '}
              {recentGoals[recentGoals.length - 1]?.minute}) — syncing official stream clip...
            </span>
          </div>
          <span className="font-mono text-[10px] text-zinc-500 shrink-0">6s poll</span>
        </div>
      )}

      {/* GoalHighlighter Multi-Signal Detection Windows */}
      {detectedGoals.length > 0 && (
        <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-zinc-200 inline-flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-white" />
              <span>GoalHighlighter Detection</span>
            </span>
            <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
              {detectedGoals.length} {detectedGoals.length === 1 ? 'goal window' : 'goal windows'} · 18s slice
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {detectedGoals.map((g) => {
              const isSelectedClip = Boolean(g.matchedClipId && activeClip?.id === g.matchedClipId);
              const canJump = Boolean(g.matchedClipId || videos.length > 0);
              return (
                <button
                  key={g.id}
                  type="button"
                  disabled={!canJump}
                  onClick={() => handleSelectGoalMoment(g)}
                  className={`flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg border text-left transition-colors ${
                    isSelectedClip
                      ? 'bg-[#F5F5F7] text-[#0A0A0C] border-[#F5F5F7]'
                      : canJump
                        ? 'bg-white/[0.03] text-zinc-200 border-white/[0.07] hover:border-white/[0.22]'
                        : 'bg-white/[0.02] text-zinc-400 border-white/[0.05] cursor-default'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold truncate">
                      <span className="font-mono tabular-nums shrink-0">{g.minute}</span>
                      <span className="truncate">{g.scorer}</span>
                    </div>
                    <div
                      className={`font-mono text-[10px] truncate ${
                        isSelectedClip ? 'text-zinc-600' : 'text-zinc-500'
                      }`}
                    >
                      {g.scoreBefore} → {g.scoreAfter} · {g.teamName} · {g.signals.slice(0, 2).join(' + ')}
                    </div>
                  </div>
                  <span
                    className={`font-mono text-[10px] font-semibold shrink-0 tabular-nums ${
                      isSelectedClip ? 'text-[#0A0A0C]' : 'text-zinc-300'
                    }`}
                  >
                    {g.matchedClipId ? 'Clip ▸' : `${g.confidence}%`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Active Cricify Broadcaster Replay Player (when user selects a Cricify channel below) */}
      {activeCricifyChannel && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-zinc-300 font-medium inline-flex items-center gap-1.5">
              <Tv className="w-3.5 h-3.5 text-white" />
              <span>Cricify Feed · {activeCricifyChannel.title}</span>
            </span>
            {videos.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setActiveCricifyChannel(null);
                  setSelectedClipId(videos[0].id);
                }}
                className="text-[11px] font-mono text-zinc-400 hover:text-white underline underline-offset-4"
              >
                Back to match clips
              </button>
            )}
          </div>

          {cricifyLoading ? (
            <div className="aspect-[16/9] rounded-xl border border-white/[0.08] bg-[#0B0B0E] flex flex-col items-center justify-center gap-2">
              <div className="w-8 h-8 rounded-full border-2 border-white/25 border-t-white animate-spin" />
              <span className="font-mono text-xs text-zinc-400">
                Loading {activeCricifyChannel.title}...
              </span>
            </div>
          ) : cricifyError ? (
            <div className="aspect-[16/9] rounded-xl border border-white/[0.08] bg-[#0B0B0E] flex flex-col items-center justify-center gap-3 p-6 text-center">
              <Radio className="w-6 h-6 text-zinc-500" />
              <p className="text-xs text-zinc-300">{cricifyError}</p>
              {cricifyStreams.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const nextIdx = (cricifyStreamIdx + 1) % cricifyStreams.length;
                    setCricifyStreamIdx(nextIdx);
                    void resolveCricifyStreamItem(cricifyStreams[nextIdx]);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200"
                >
                  Try Next Feed
                </button>
              )}
            </div>
          ) : cricifyResolved ? (
            <HlsVideoPlayer
              src={cricifyResolved.proxyUrl}
              title={activeCricifyChannel.title}
              subtitle={activeCricifyChannel.matchReason}
              isLive
              autoPlay
              compact
              mediaKind={cricifyResolved.mediaKind}
              drm={cricifyResolved.drm}
              hasAlternateStream={cricifyStreams.length > 1}
              onTryAlternateStream={() => {
                const nextIdx = (cricifyStreamIdx + 1) % cricifyStreams.length;
                setCricifyStreamIdx(nextIdx);
                void resolveCricifyStreamItem(cricifyStreams[nextIdx]);
              }}
            />
          ) : null}

          {cricifyStreams.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {cricifyStreams.map((s, idx) => (
                <button
                  key={`${s.title}-${idx}`}
                  type="button"
                  onClick={() => {
                    setCricifyStreamIdx(idx);
                    void resolveCricifyStreamItem(s);
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono whitespace-nowrap shrink-0 border transition-colors ${
                    idx === cricifyStreamIdx
                      ? 'bg-[#F5F5F7] text-[#0A0A0C] border-[#F5F5F7] font-semibold'
                      : 'bg-[#111114] text-zinc-300 border-white/[0.08] hover:border-white/[0.2]'
                  }`}
                >
                  {s.title}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Native Direct HLS / MP4 / DASH Match Player */}
      {!activeCricifyChannel && activeClip ? (
        <div className="space-y-4">
          {hlsOrMp4Src && (
            <HlsVideoPlayer
              src={hlsOrMp4Src}
              fallbackMp4={activeClip.mp4Url}
              poster={activeClip.thumbnail}
              title={activeClip.headline}
              subtitle={`${activeClip.source} · ${CATEGORY_LABELS[activeClip.category]}`}
              isLive={Boolean(activeClip.cricifyMeta)}
              autoPlay
              compact
              mediaKind={activeClip.mediaKind}
              drm={activeClip.drm}
              seekRequest={seekRequest}
            />
          )}

          {/* Match Clips & Highlights Grid (ESPN + Cricify Unified) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span className="font-semibold text-zinc-200 inline-flex items-center gap-1.5">
                <Film className="w-3.5 h-3.5" />
                <span>
                  {detail.home.shortName} vs {detail.away.shortName} Videos
                </span>
              </span>
              <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
                {filteredVideos.length} {filteredVideos.length === 1 ? 'video' : 'videos'}
                {sourceCounts.espn > 0 && sourceCounts.cricify > 0
                  ? ` · ESPN + Cricify`
                  : ''}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {filteredVideos.map((clip) => {
                const active = activeClip.id === clip.id;
                const dur = formatDuration(clip.duration);
                const age = formatRelativePublished(clip.published);
                return (
                  <button
                    key={clip.id}
                    type="button"
                    onClick={() => {
                      setActiveCricifyChannel(null);
                      setSelectedClipId(clip.id);
                      setSeekRequest(null);
                    }}
                    className={`group flex items-center gap-3 p-2.5 rounded-xl border text-left transition-colors ${
                      active
                        ? 'bg-[#F5F5F7] text-[#0A0A0C] border-[#F5F5F7]'
                        : 'bg-[#111114] text-zinc-200 border-white/[0.08] hover:border-white/[0.22]'
                    }`}
                  >
                    <div className="relative w-24 aspect-[16/9] rounded-md overflow-hidden shrink-0 bg-black">
                      {clip.thumbnail ? (
                        <img
                          src={clip.thumbnail}
                          alt={clip.headline}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-white/[0.06]">
                          <Play className="w-4 h-4 text-zinc-400" />
                        </div>
                      )}
                      {dur && (
                        <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/80 font-mono text-[9px] text-white tabular-nums">
                          {dur}
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-1.5 font-mono text-[10px] uppercase tracking-wide">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className={active ? 'text-zinc-700 font-semibold' : 'text-zinc-300 font-semibold'}>
                            {CATEGORY_LABELS[clip.category]}
                          </span>
                          <span className={active ? 'text-zinc-500' : 'text-zinc-600'}>·</span>
                          <span className={active ? 'text-zinc-600 truncate' : 'text-zinc-500 truncate'}>
                            {clip.source}
                          </span>
                        </div>
                        {clip.externalUrl && (
                          <ExternalLink className="w-3 h-3 shrink-0 opacity-60" aria-hidden="true" />
                        )}
                      </div>
                      <div className="text-xs font-medium line-clamp-2 leading-snug">
                        {clip.headline}
                      </div>
                      {(clip.cricifyMeta?.eventType || age) && (
                        <div className={`font-mono text-[10px] truncate ${active ? 'text-zinc-600' : 'text-zinc-500'}`}>
                          {clip.cricifyMeta?.eventType ? `${clip.cricifyMeta.eventType} · ` : ''}
                          {age}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : !activeCricifyChannel && loading ? (
        <div className="space-y-3 animate-pulse">
          <div className="aspect-[16/9] rounded-xl bg-white/[0.04]" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="h-20 rounded-xl bg-white/[0.04]" />
            <div className="h-20 rounded-xl bg-white/[0.04]" />
          </div>
        </div>
      ) : !activeCricifyChannel ? (
        <div className="rounded-xl border border-white/[0.07] bg-[#111114] p-8 text-center space-y-2">
          <Clapperboard className="w-7 h-7 text-zinc-600 mx-auto" />
          <p className="text-sm font-medium text-zinc-200">
            {detail.state === 'pre'
              ? 'Match videos unlock after kickoff'
              : detail.state === 'in'
                ? 'Watching official HLS feeds for goal & key-moment clips'
                : 'No official ESPN highlight clips published for this fixture'}
          </p>
          <p className="text-xs text-zinc-500 max-w-md mx-auto">
            {detail.state === 'in'
              ? 'GoalHighlighter monitors live score deltas and pulls direct stream clips from ESPN, Premier League, and Cricify.'
              : 'Select any Cricify broadcaster replay feed below to watch match analysis and highlights.'}
          </p>
        </div>
      ) : null}

      {/* Cricify Broadcast & Coverage Details Alongside ESPN */}
      {hasCricifyDetails && cricifyContext && (
        <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
            <span className="text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5">
              <Tv className="w-3.5 h-3.5 text-zinc-400" />
              <span>Cricify Broadcast &amp; Replay Coverage</span>
            </span>
            <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
              {cricifyContext.broadcasterChannels.length} matched channels ·{' '}
              {cricifyContext.totalSportsChannels} total sports TVs
            </span>
          </div>

          {/* Matched Cricify Event Details */}
          {cricifyContext.matchedEvents.length > 0 && (
            <div className="space-y-2">
              {cricifyContext.matchedEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2.5 flex items-center justify-between gap-3 flex-wrap"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {ev.eventLogo && (
                      <TeamBadge src={ev.eventLogo} name={ev.title} size="xs" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-zinc-100 truncate">
                        {ev.title}
                      </div>
                      <div className="font-mono text-[10px] text-zinc-500 truncate">
                        {[
                          ev.eventCat,
                          ev.eventType,
                          ev.startTime ? `Window ${ev.startTime.slice(0, 16)}` : '',
                          ev.geo ? `Geo: ${ev.geo}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                  </div>
                  {ev.formats && ev.formats.length > 0 && (
                    <div className="font-mono text-[10px] text-zinc-400 truncate max-w-full">
                      Feeds: {ev.formats.map((f) => f.title).join(' · ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Cricify Matched Broadcaster TVs (Playable Studio / Replays / Highlights) */}
          {cricifyContext.broadcasterChannels.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {cricifyContext.broadcasterChannels.map((ch) => {
                const active = activeCricifyChannel?.slug === ch.slug;
                return (
                  <button
                    key={ch.slug}
                    type="button"
                    onClick={() => void handleOpenCricifyChannel(ch)}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left transition-colors min-h-[46px] ${
                      active
                        ? 'bg-[#F5F5F7] text-[#0A0A0C] border-[#F5F5F7]'
                        : 'bg-white/[0.02] text-zinc-200 border-white/[0.06] hover:border-white/[0.2]'
                    }`}
                  >
                    {ch.channelLogo ? (
                      <TeamBadge src={ch.channelLogo} name={ch.title} size="xs" />
                    ) : (
                      <Tv className="w-3.5 h-3.5 shrink-0 text-zinc-500" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate">{ch.title}</div>
                      <div
                        className={`text-[10px] truncate ${
                          active ? 'text-zinc-600' : 'text-zinc-500'
                        }`}
                      >
                        {ch.matchReason}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
