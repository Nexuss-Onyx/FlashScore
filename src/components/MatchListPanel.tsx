import { useMemo } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Search, Star } from 'lucide-react';
import { buildDateStrip, formatDateKey, formatKickoffTime, LEAGUES, parseDateKey } from '../lib/football';
import type { LeagueSlug, MatchListItem } from '../lib/types';
import { CardGlyph, TeamBadge } from './Icons';

export type StatusFilter = 'all' | 'in' | 'pre' | 'post';

interface MatchListPanelProps {
  matches: MatchListItem[];
  loading: boolean;
  error: string | null;
  todayKey: string;
  selectedDate: string;
  onSelectDate: (dateKey: string) => void;
  statusFilter: StatusFilter;
  onStatusFilterChange: (filter: StatusFilter) => void;
  selectedMatchId: string | null;
  onSelectMatch: (match: MatchListItem) => void;
  onPrefetchMatch?: (match: MatchListItem) => void;
  pinnedMatchIds: Set<string>;
  onTogglePin: (matchId: string) => void;
  searchQuery: string;
  activeLeagueFilter: 'all' | 'saved' | LeagueSlug;
  onRetry: () => void;
}

export function MatchListPanel({
  matches,
  loading,
  error,
  todayKey,
  selectedDate,
  onSelectDate,
  statusFilter,
  onStatusFilterChange,
  selectedMatchId,
  onSelectMatch,
  onPrefetchMatch,
  pinnedMatchIds,
  onTogglePin,
  searchQuery,
  activeLeagueFilter,
  onRetry,
}: MatchListPanelProps) {
  const dateTabs = useMemo(() => {
    const tabs = buildDateStrip(selectedDate, 2);
    return tabs.map((t) => ({
      ...t,
      label:
        t.key === todayKey
          ? 'Today'
          : t.key === formatDateKey(new Date(parseDateKey(todayKey).getTime() - 86_400_000))
            ? 'Yest'
            : t.key === formatDateKey(new Date(parseDateKey(todayKey).getTime() + 86_400_000))
              ? 'Tom'
              : new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(parseDateKey(t.key)),
      isToday: t.key === todayKey,
    }));
  }, [selectedDate, todayKey]);

  const shiftDate = (days: number) => {
    const base = parseDateKey(selectedDate);
    onSelectDate(formatDateKey(new Date(base.getTime() + days * 86_400_000)));
  };

  const counts = useMemo(() => {
    return {
      all: matches.length,
      in: matches.filter((m) => m.state === 'in').length,
      pre: matches.filter((m) => m.state === 'pre').length,
      post: matches.filter((m) => m.state === 'post').length,
    };
  }, [matches]);

  const visibleMatches = useMemo(() => {
    if (statusFilter === 'all') return matches;
    return matches.filter((m) => m.state === statusFilter);
  }, [matches, statusFilter]);

  const grouped = useMemo(() => {
    const map = new Map<LeagueSlug, MatchListItem[]>();
    for (const m of visibleMatches) {
      const existing = map.get(m.league) || [];
      existing.push(m);
      map.set(m.league, existing);
    }
    const order = new Map(LEAGUES.map((l, i) => [l.slug, i]));
    return Array.from(map.entries()).sort((a, b) => (order.get(a[0]) ?? 99) - (order.get(b[0]) ?? 99));
  }, [visibleMatches]);

  const leagueLogoBySlug = useMemo(() => new Map(LEAGUES.map((l) => [l.slug, l.logoUrl])), []);

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Compact Date Scroller with Prev/Next Day Arrows */}
      {activeLeagueFilter !== 'saved' && (
        <div className="px-2 pt-3 pb-2 border-b border-white/[0.06] shrink-0">
          <div className="flex items-center gap-1" role="group" aria-label="Select match date">
            <button
              type="button"
              onClick={() => shiftDate(-1)}
              aria-label="Previous day"
              className="p-1 rounded-md text-zinc-500 hover:text-white hover:bg-white/[0.06] min-h-[42px] flex items-center justify-center shrink-0"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="grid grid-cols-5 gap-1 flex-1 min-w-0">
              {dateTabs.map((tab) => {
                const active = tab.key === selectedDate;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => onSelectDate(tab.key)}
                    className={`flex flex-col items-center justify-center py-1.5 px-0.5 rounded-lg transition-colors min-h-[42px] ${
                      active
                        ? 'bg-[#F5F5F7] text-[#0A0A0C]'
                        : 'text-zinc-400 hover:bg-white/[0.05] hover:text-white'
                    }`}
                  >
                    <span className={`text-[10px] font-medium leading-none ${active ? 'text-[#0A0A0C]/70' : 'text-zinc-500'}`}>
                      {tab.label}
                    </span>
                    <span className="font-mono text-xs font-bold tabular-nums leading-none mt-1">
                      {tab.dayNum}
                    </span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => shiftDate(1)}
              aria-label="Next day"
              className="p-1 rounded-md text-zinc-500 hover:text-white hover:bg-white/[0.06] min-h-[42px] flex items-center justify-center shrink-0"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Status Filter Segmented Bar */}
      <div className="px-3 py-2.5 border-b border-white/[0.06] shrink-0">
        <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06]">
          {(
            [
              { id: 'all', label: 'All', count: counts.all },
              { id: 'in', label: 'Live', count: counts.in },
              { id: 'pre', label: 'Next', count: counts.pre },
              { id: 'post', label: 'FT', count: counts.post },
            ] as const
          ).map((item) => {
            const active = statusFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onStatusFilterChange(item.id)}
                className={`py-1.5 px-1 rounded-md text-[11px] font-medium transition-colors flex items-center justify-center gap-1 whitespace-nowrap min-h-[34px] ${
                  active
                    ? 'bg-[#222228] text-white border border-white/[0.12]'
                    : 'text-zinc-400 hover:text-white border border-transparent'
                }`}
              >
                {item.id === 'in' && item.count > 0 && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full animate-live-dot shrink-0 ${
                      active ? 'bg-white' : 'bg-zinc-300'
                    }`}
                    aria-hidden="true"
                  />
                )}
                <span>{item.label}</span>
                {item.count > 0 && (
                  <span className="font-mono text-[10px] text-zinc-500 tabular-nums">{item.count}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Match Rows Scroll Area */}
      <div className="flex-1 overflow-y-auto min-h-0 px-2 py-2 space-y-4">
        {loading && matches.length === 0 ? (
          <div className="space-y-2 px-1 py-2" aria-label="Loading matches">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-16 rounded-lg bg-white/[0.035] animate-pulse" />
            ))}
          </div>
        ) : error && matches.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-3">
            <Calendar className="w-6 h-6 text-zinc-600 mx-auto" />
            <p className="text-sm text-zinc-300">{error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="px-3.5 py-2 rounded-md bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200 transition-colors"
            >
              Retry
            </button>
          </div>
        ) : grouped.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2.5">
            {activeLeagueFilter === 'saved' ? (
              <Star className="w-6 h-6 text-zinc-600 mx-auto" />
            ) : searchQuery ? (
              <Search className="w-6 h-6 text-zinc-600 mx-auto" />
            ) : (
              <Calendar className="w-6 h-6 text-zinc-600 mx-auto" />
            )}
            <p className="text-sm font-medium text-zinc-300">
              {activeLeagueFilter === 'saved'
                ? 'No pinned matches'
                : statusFilter === 'in'
                  ? 'No live matches right now'
                  : 'No fixtures found'}
            </p>
            <p className="text-xs text-zinc-500">
              {activeLeagueFilter === 'saved'
                ? 'Tap the star on any fixture to pin it here.'
                : 'Try another filter or date.'}
            </p>
            {statusFilter !== 'all' && (
              <button
                type="button"
                onClick={() => onStatusFilterChange('all')}
                className="text-xs font-medium text-white underline underline-offset-4 hover:text-zinc-300 pt-1"
              >
                Show all matches
              </button>
            )}
          </div>
        ) : (
          grouped.map(([slug, items]) => {
            const first = items[0];
            return (
              <section key={slug} className="space-y-1">
                <div className="flex items-center justify-between px-2 py-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <TeamBadge
                      src={leagueLogoBySlug.get(slug)}
                      name={first.leagueShort}
                      size="xs"
                      className="opacity-90"
                    />
                    <h2 className="text-[11px] font-semibold text-zinc-400 truncate tracking-wide">
                      {first.leagueName}
                    </h2>
                  </div>
                  <span className="font-mono text-[10px] text-zinc-600 tabular-nums shrink-0">{items.length}</span>
                </div>

                <div className="space-y-0.5">
                  {items.map((match) => {
                    const isSelected = selectedMatchId === match.id;
                    const isPinned = pinnedMatchIds.has(match.id);
                    const isLive = match.state === 'in';
                    const isPost = match.state === 'post';
                    const homeWon = isPost && Number(match.home.score) > Number(match.away.score);
                    const awayWon = isPost && Number(match.away.score) > Number(match.home.score);

                    return (
                      <div
                        key={match.id}
                        className={`group relative flex items-center rounded-lg border transition-colors ${
                          isSelected
                            ? 'bg-[#19191F] border-white/[0.18]'
                            : 'bg-transparent border-transparent hover:bg-white/[0.04]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectMatch(match)}
                          onMouseEnter={() => onPrefetchMatch?.(match)}
                          onFocus={() => onPrefetchMatch?.(match)}
                          className="flex-1 flex items-center gap-2.5 py-2.5 pl-2.5 pr-1 text-left min-w-0 min-h-[56px]"
                        >
                          {/* Status / Time column */}
                          <div className="w-11 shrink-0 flex flex-col items-center justify-center font-mono tabular-nums">
                            {isLive ? (
                              <>
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-white">
                                  <span className="w-1.5 h-1.5 rounded-full bg-white animate-live-dot" aria-hidden="true" />
                                  {match.statusShort || match.clock}
                                </span>
                              </>
                            ) : isPost ? (
                              <span className="text-[11px] font-medium text-zinc-500">FT</span>
                            ) : (
                              <span className="text-[11px] font-medium text-zinc-300">
                                {formatKickoffTime(match.date)}
                              </span>
                            )}
                          </div>

                          {/* Teams & Scores */}
                          <div className="flex-1 min-w-0 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <TeamBadge src={match.home.logo} name={match.home.name} size="xs" />
                                <span
                                  className={`text-[13px] truncate leading-tight ${
                                    isLive || homeWon || isSelected
                                      ? 'font-semibold text-[#F5F5F7]'
                                      : isPost
                                        ? 'text-zinc-400 font-medium'
                                        : 'text-zinc-200 font-medium'
                                  }`}
                                >
                                  {match.home.shortName}
                                </span>
                                {(match.home.redCards ?? 0) > 0 && (
                                  <CardGlyph color="red" className="w-2 h-2.5 shrink-0" />
                                )}
                              </div>
                              <span
                                className={`font-mono text-[13px] tabular-nums w-5 text-right shrink-0 ${
                                  match.state === 'pre'
                                    ? 'text-zinc-600'
                                    : isLive || homeWon
                                      ? 'font-bold text-white'
                                      : 'text-zinc-400 font-medium'
                                }`}
                              >
                                {match.state === 'pre' ? '-' : match.home.score}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <TeamBadge src={match.away.logo} name={match.away.name} size="xs" />
                                <span
                                  className={`text-[13px] truncate leading-tight ${
                                    isLive || awayWon || isSelected
                                      ? 'font-semibold text-[#F5F5F7]'
                                      : isPost
                                        ? 'text-zinc-400 font-medium'
                                        : 'text-zinc-200 font-medium'
                                  }`}
                                >
                                  {match.away.shortName}
                                </span>
                                {(match.away.redCards ?? 0) > 0 && (
                                  <CardGlyph color="red" className="w-2 h-2.5 shrink-0" />
                                )}
                              </div>
                              <span
                                className={`font-mono text-[13px] tabular-nums w-5 text-right shrink-0 ${
                                  match.state === 'pre'
                                    ? 'text-zinc-600'
                                    : isLive || awayWon
                                      ? 'font-bold text-white'
                                      : 'text-zinc-400 font-medium'
                                }`}
                              >
                                {match.state === 'pre' ? '-' : match.away.score}
                              </span>
                            </div>
                          </div>
                        </button>

                        {/* Pin Star */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onTogglePin(match.id);
                          }}
                          aria-label={isPinned ? `Unpin ${match.home.shortName} vs ${match.away.shortName}` : `Pin ${match.home.shortName} vs ${match.away.shortName}`}
                          className={`p-2 mr-1 rounded-md transition-colors shrink-0 min-h-[36px] min-w-[36px] flex items-center justify-center ${
                            isPinned ? 'text-white' : 'text-zinc-600 hover:text-zinc-300'
                          }`}
                        >
                          <Star className="w-3.5 h-3.5" fill={isPinned ? 'currentColor' : 'none'} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}
