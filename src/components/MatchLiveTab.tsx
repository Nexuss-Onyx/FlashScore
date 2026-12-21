/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Radio, RefreshCw, Tv } from 'lucide-react';
import type {
  CricifyChannelDetail,
  CricifyMatchIntegrationResponse,
  CricifyResolvedStream,
  CricifyStreamItem,
} from '../lib/cricify/types';
import type { MatchDetailPayload } from '../lib/types';
import { HlsVideoPlayer } from './HlsVideoPlayer';
import { TeamBadge } from './Icons';

interface MatchLiveTabProps {
  detail: MatchDetailPayload;
}

function scoreStreamCandidate(item: CricifyStreamItem): number {
  const link = (item.link || '').toLowerCase();
  const title = (item.title || '').toLowerCase();
  let score = 0;
  if (link.includes('.m3u8')) score += 40;
  else if (link.includes('.mpd')) score += 25;
  if (item.drmType && /widevine|playready/i.test(item.drmType)) score -= 50;
  if (/xtra|hd1|hd2|alt/i.test(title)) score += 10;
  return score;
}

export function MatchLiveTab({ detail }: MatchLiveTabProps) {
  const [matchData, setMatchData] = useState<CricifyMatchIntegrationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeChannelSlug, setActiveChannelSlug] = useState<string>('');
  const [activeChannelTitle, setActiveChannelTitle] = useState<string>('');
  const [activeChannelSubtitle, setActiveChannelSubtitle] = useState<string>('');
  const [streamList, setStreamList] = useState<CricifyStreamItem[]>([]);
  const [activeStreamIdx, setActiveStreamIdx] = useState<number>(0);

  const [resolvedStream, setResolvedStream] = useState<CricifyResolvedStream | null>(null);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  const channelDetailCacheRef = useRef<Map<string, CricifyChannelDetail>>(new Map());
  const resolveSeqRef = useRef(0);

  const resolveStreamItem = useCallback(
    async (item: CricifyStreamItem, title: string, subtitle: string) => {
      const seq = ++resolveSeqRef.current;
      setResolving(true);
      setResolveError(null);
      setActiveChannelTitle(title);
      setActiveChannelSubtitle(subtitle);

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
        if (!res.ok) throw new Error(`Resolve HTTP ${res.status}`);
        const resolved: CricifyResolvedStream = await res.json();
        if (resolveSeqRef.current !== seq) return;
        setResolvedStream(resolved);
      } catch {
        if (resolveSeqRef.current !== seq) return;
        setResolvedStream(null);
        setResolveError('Could not prepare this match feed. Try another server.');
      } finally {
        if (resolveSeqRef.current === seq) {
          setResolving(false);
        }
      }
    },
    []
  );

  const selectChannelBySlug = useCallback(
    async (slug: string, title: string, subtitle: string, presetStreams?: CricifyStreamItem[]) => {
      setActiveChannelSlug(slug);
      setActiveChannelTitle(title);
      setActiveChannelSubtitle(subtitle);
      setResolveError(null);

      let streams = presetStreams;
      if (!streams || streams.length === 0) {
        const cached = channelDetailCacheRef.current.get(slug);
        if (cached) {
          streams = cached.streamUrls;
        } else {
          setResolving(true);
          try {
            const res = await fetch(`/api/cricify/channel/${encodeURIComponent(slug)}`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const chDetail: CricifyChannelDetail = await res.json();
            channelDetailCacheRef.current.set(slug, chDetail);
            streams = chDetail.streamUrls;
          } catch {
            setStreamList([]);
            setResolvedStream(null);
            setResolving(false);
            setResolveError(`Feeds for "${title}" could not be loaded.`);
            return;
          }
        }
      }

      if (!streams || streams.length === 0) {
        setStreamList([]);
        setResolvedStream(null);
        setResolving(false);
        setResolveError(`No active streams listed for ${title}.`);
        return;
      }

      let bestIdx = 0;
      let bestScore = Number.NEGATIVE_INFINITY;
      streams.forEach((s, idx) => {
        const sc = scoreStreamCandidate(s);
        if (sc > bestScore) {
          bestScore = sc;
          bestIdx = idx;
        }
      });

      setStreamList(streams);
      setActiveStreamIdx(bestIdx);
      await resolveStreamItem(streams[bestIdx], title, `${subtitle} · ${streams[bestIdx].title}`);
    },
    [resolveStreamItem]
  );

  const loadCricifyMatch = useCallback(
    async (forceFresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          home: detail.home.name,
          homeShort: detail.home.shortName,
          away: detail.away.name,
          awayShort: detail.away.shortName,
          league: detail.league,
          leagueName: detail.leagueName,
          broadcasts: detail.broadcasts.join('||'),
          date: detail.date,
          state: detail.state,
        });
        if (forceFresh) params.set('fresh', '1');
        const res = await fetch(`/api/cricify/match?${params.toString()}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: CricifyMatchIntegrationResponse = await res.json();
        setMatchData(data);

        if (data.matchedEvents.length > 0 && data.matchedEvents[0].links.length > 0) {
          const ev = data.matchedEvents[0];
          void selectChannelBySlug(
            ev.slug || ev.id,
            ev.title,
            ev.eventType || ev.matchReason,
            ev.links
          );
        } else if (data.matchedChannels.length > 0) {
          const ch = data.matchedChannels[0];
          void selectChannelBySlug(ch.slug, ch.title, ch.matchReason);
        }
      } catch {
        setError('Unable to load Cricify match streams.');
      } finally {
        setLoading(false);
      }
    },
    [
      detail.home.name,
      detail.home.shortName,
      detail.away.name,
      detail.away.shortName,
      detail.league,
      detail.leagueName,
      detail.broadcasts,
      detail.date,
      detail.state,
      selectChannelBySlug,
    ]
  );

  useEffect(() => {
    void loadCricifyMatch(false);
  }, [detail.id, loadCricifyMatch]);

  const handleSelectStreamIndex = (idx: number) => {
    const item = streamList[idx];
    if (!item) return;
    setActiveStreamIdx(idx);
    void resolveStreamItem(item, activeChannelTitle, `${item.title}`);
  };

  if (loading && !matchData) {
    return (
      <div className="space-y-4 animate-pulse" aria-label="Loading fixture live stream">
        <div className="aspect-[16/9] rounded-xl bg-white/[0.04]" />
        <div className="h-14 rounded-xl bg-white/[0.04]" />
      </div>
    );
  }

  if (error && !matchData) {
    return (
      <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-8 text-center space-y-3">
        <Tv className="w-7 h-7 text-zinc-500 mx-auto" />
        <p className="text-sm font-medium text-zinc-200">{error}</p>
        <button
          type="button"
          onClick={() => void loadCricifyMatch(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200 transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry Stream</span>
        </button>
      </div>
    );
  }

  const hasEvents = matchData && matchData.matchedEvents.length > 0;
  const hasChannels = matchData && matchData.matchedChannels.length > 0;

  if (!hasEvents && !hasChannels) {
    return (
      <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-8 text-center space-y-2">
        <Radio className="w-7 h-7 text-zinc-600 mx-auto" />
        <p className="text-sm font-medium text-zinc-200">
          No direct live streams matched for {detail.home.shortName} vs {detail.away.shortName}
        </p>
        <p className="text-xs text-zinc-500 max-w-md mx-auto">
          Browse general sports TV channels and 24/7 live feeds under the top-level <span className="text-zinc-300 font-medium">Live</span> tab.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Active Player Stage */}
      <div className="space-y-2.5">
        {resolving ? (
          <div className="aspect-[16/9] rounded-xl border border-white/[0.08] bg-[#0B0B0E] flex flex-col items-center justify-center gap-2.5">
            <div className="w-8 h-8 rounded-full border-2 border-white/25 border-t-white animate-spin" />
            <span className="font-mono text-xs text-zinc-400">
              Connecting {activeChannelTitle || 'match feed'}...
            </span>
          </div>
        ) : resolveError ? (
          <div className="aspect-[16/9] rounded-xl border border-white/[0.08] bg-[#0B0B0E] flex flex-col items-center justify-center gap-3 p-6 text-center">
            <Radio className="w-7 h-7 text-zinc-500" />
            <p className="text-xs sm:text-sm text-zinc-200 max-w-md">{resolveError}</p>
            <button
              type="button"
              onClick={() => handleSelectStreamIndex(activeStreamIdx)}
              className="px-3.5 py-2 rounded-lg bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200"
            >
              Retry Feed
            </button>
          </div>
        ) : resolvedStream ? (
          resolvedStream.mediaKind === 'embed' ? (
            <div className="rounded-xl border border-white/[0.09] bg-[#0B0B0E] overflow-hidden">
              <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-[#111114] border-b border-white/[0.07]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-white animate-live-dot shrink-0" />
                  <span className="text-xs font-semibold text-white truncate">
                    {activeChannelTitle}
                  </span>
                </div>
                <span className="font-mono text-[10px] text-zinc-400 shrink-0">Embed Player</span>
              </div>
              <iframe
                src={resolvedStream.url}
                title={activeChannelTitle || 'Match Stream'}
                allow="autoplay; fullscreen; encrypted-media"
                allowFullScreen
                className="w-full aspect-[16/9] bg-black border-0"
              />
            </div>
          ) : (
            <HlsVideoPlayer
              src={resolvedStream.proxyUrl}
              title={activeChannelTitle || `${detail.home.shortName} vs ${detail.away.shortName}`}
              subtitle={activeChannelSubtitle}
              isLive
              autoPlay
              compact
              mediaKind={resolvedStream.mediaKind}
              drm={resolvedStream.drm}
              hasAlternateStream={streamList.length > 1}
              onTryAlternateStream={() => {
                const nextIdx = (activeStreamIdx + 1) % streamList.length;
                handleSelectStreamIndex(nextIdx);
              }}
            />
          )
        ) : (
          <div className="aspect-[16/9] rounded-xl border border-white/[0.08] bg-[#0B0B0E] flex flex-col items-center justify-center gap-2 p-6 text-center">
            <Tv className="w-7 h-7 text-zinc-600" />
            <p className="text-sm text-zinc-300">Select a matched feed below to start watching</p>
          </div>
        )}

        {/* Stream Feeds Switcher */}
        {streamList.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {streamList.map((s, idx) => {
              const active = idx === activeStreamIdx;
              const isDash = (s.link || '').toLowerCase().includes('.mpd') || s.type === 7;
              return (
                <button
                  key={`${s.title}-${idx}`}
                  type="button"
                  onClick={() => handleSelectStreamIndex(idx)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs whitespace-nowrap shrink-0 min-h-[34px] border transition-colors ${
                    active
                      ? 'bg-[#F5F5F7] text-[#0A0A0C] border-[#F5F5F7] font-semibold'
                      : 'bg-[#111114] text-zinc-300 border-white/[0.08] hover:border-white/[0.2] hover:text-white'
                  }`}
                >
                  <span>{s.title || `Feed ${idx + 1}`}</span>
                  <span className={`font-mono text-[10px] uppercase ${active ? 'text-zinc-600' : 'text-zinc-500'}`}>
                    {isDash ? 'DASH' : 'HLS'}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Matched Fixture Streams */}
      {hasEvents && (
        <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-zinc-200 inline-flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-live-dot" />
              <span>Matched Fixture Streams</span>
            </span>
            <span className="font-mono text-[10px] text-zinc-500">
              {matchData.matchedEvents[0].matchReason}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {matchData.matchedEvents.map((ev) => {
              const active = activeChannelSlug === (ev.slug || ev.id);
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() =>
                    void selectChannelBySlug(
                      ev.slug || ev.id,
                      ev.title,
                      ev.eventType || ev.eventInfo,
                      ev.links
                    )
                  }
                  className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border text-left transition-colors ${
                    active
                      ? 'bg-[#F5F5F7] text-[#0A0A0C] border-[#F5F5F7]'
                      : 'bg-white/[0.03] text-zinc-200 border-white/[0.07] hover:border-white/[0.2]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {ev.eventLogo && <TeamBadge src={ev.eventLogo} name={ev.title} size="xs" />}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{ev.title}</div>
                      <div className={`font-mono text-[10px] truncate ${active ? 'text-zinc-600' : 'text-zinc-500'}`}>
                        {ev.eventType || ev.eventInfo} · {ev.links.length} feeds
                      </div>
                    </div>
                  </div>
                  <span className="font-mono text-[10px] font-semibold shrink-0">WATCH</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Matched Broadcasters */}
      {hasChannels && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-zinc-200">
              Recommended Broadcasters for {detail.leagueShort}
            </span>
            <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
              {matchData.matchedChannels.length} matched
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {matchData.matchedChannels.slice(0, 6).map((ch) => {
              const active = activeChannelSlug === ch.slug;
              return (
                <button
                  key={ch.slug}
                  type="button"
                  onClick={() => void selectChannelBySlug(ch.slug, ch.title, ch.matchReason)}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left transition-colors min-h-[52px] ${
                    active
                      ? 'bg-[#F5F5F7] text-[#0A0A0C] border-[#F5F5F7]'
                      : 'bg-[#111114] text-zinc-200 border-white/[0.08] hover:border-white/[0.22]'
                  }`}
                >
                  {ch.channelLogo ? (
                    <TeamBadge src={ch.channelLogo} name={ch.title} size="xs" />
                  ) : (
                    <Tv className="w-4 h-4 shrink-0 text-zinc-400" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">{ch.title}</div>
                    <div className={`text-[10px] truncate ${active ? 'text-zinc-600' : 'text-zinc-500'}`}>
                      {ch.matchReason}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
