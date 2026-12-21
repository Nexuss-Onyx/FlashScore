import { useMemo, useState } from 'react';
import { Radio } from 'lucide-react';
import { filterCommentary } from '../lib/football';
import type { CommentaryFilter, CommentaryItem, MatchState } from '../lib/types';
import { EventKindIcon } from './Icons';
import { EventRadar } from './EventRadar';

interface CommentaryFeedProps {
  commentary: CommentaryItem[];
  keyEvents: CommentaryItem[];
  homeAbbr: string;
  awayAbbr: string;
  state: MatchState;
  isStreaming: boolean;
}

const FILTERS: Array<{ id: CommentaryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'key', label: 'Key' },
  { id: 'goals', label: 'Goals' },
  { id: 'shots', label: 'Shots' },
  { id: 'cards', label: 'Cards' },
  { id: 'subs', label: 'Subs' },
];

export function CommentaryFeed({
  commentary,
  keyEvents,
  homeAbbr,
  awayAbbr,
  state,
  isStreaming,
}: CommentaryFeedProps) {
  const [filter, setFilter] = useState<CommentaryFilter>('all');

  const sourceList = useMemo(() => {
    if (commentary.length > 0) return commentary;
    return [...keyEvents].reverse();
  }, [commentary, keyEvents]);

  const filtered = useMemo(() => filterCommentary(sourceList, filter), [sourceList, filter]);

  if (sourceList.length === 0) {
    return (
      <div className="py-16 text-center space-y-2">
        <Radio className="w-7 h-7 text-zinc-600 mx-auto" />
        <p className="text-sm text-zinc-300 font-medium">
          {state === 'pre' ? 'Broadcast starts at kickoff' : 'No live commentary yet'}
        </p>
        <p className="text-xs text-zinc-500">
          {state === 'pre'
            ? 'Check Lineups & Form while teams warm up.'
            : 'Minute-by-minute updates appear automatically.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      {/* Live Pitch Event & Shot Radar */}
      <EventRadar commentary={commentary} homeAbbr={homeAbbr} awayAbbr={awayAbbr} />

      {/* Segmented Event Filter Bar */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div
          className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06] overflow-x-auto no-scrollbar max-w-full"
          role="group"
          aria-label="Filter commentary events"
        >
          {FILTERS.map((f) => {
            const count = f.id === 'all' ? sourceList.length : filterCommentary(sourceList, f.id).length;
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                  active
                    ? 'bg-white text-[#0A0A0C]'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <span>{f.label}</span>
                {count > 0 && (
                  <span className={`font-mono text-[10px] tabular-nums ${active ? 'text-[#0A0A0C]/65' : 'text-zinc-500'}`}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {state === 'in' && isStreaming && (
          <div className="inline-flex items-center gap-1.5 text-[11px] font-mono text-zinc-400 shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-live-dot" aria-hidden="true" />
            <span>Live stream</span>
          </div>
        )}
      </div>

      {/* Commentary Timeline */}
      {filtered.length === 0 ? (
        <div className="py-10 text-center space-y-2">
          <p className="text-sm text-zinc-400">No {filter} events recorded yet.</p>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className="text-xs font-medium text-white underline underline-offset-4 hover:text-zinc-300"
          >
            Show all updates
          </button>
        </div>
      ) : (
        <ol className="divide-y divide-white/[0.05]">
          {filtered.map((item) => {
            const isGoal = item.kind === 'goal' || item.kind === 'penalty' || item.kind === 'own-goal';
            const isCard = item.kind === 'yellow' || item.kind === 'red';
            const isWhistle = item.kind === 'whistle';
            return (
              <li
                key={`${item.id}-${item.sequence}`}
                className={`flex items-start gap-3 py-3 px-2 -mx-2 rounded-lg transition-colors ${
                  isGoal
                    ? 'bg-white/[0.06] border border-white/[0.12] my-1.5 px-3 mx-0'
                    : isWhistle
                      ? 'bg-white/[0.025]'
                      : 'hover:bg-white/[0.025]'
                }`}
              >
                <div className="w-11 shrink-0 pt-0.5 text-right font-mono text-xs tabular-nums font-semibold text-zinc-300">
                  {item.minute || '·'}
                </div>

                <div className="pt-0.5 shrink-0">
                  <EventKindIcon kind={item.kind} />
                </div>

                <div className="min-w-0 flex-1 space-y-0.5">
                  {isGoal && item.shortText && (
                    <div className="font-display text-base font-bold tracking-wide text-white uppercase leading-tight">
                      {item.shortText}
                    </div>
                  )}
                  <p
                    className={`text-[13px] leading-relaxed ${
                      isGoal
                        ? 'text-white font-medium'
                        : isCard
                          ? 'text-zinc-200 font-medium'
                          : isWhistle
                            ? 'text-zinc-300 font-medium'
                            : 'text-zinc-400'
                    }`}
                  >
                    {item.text}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
