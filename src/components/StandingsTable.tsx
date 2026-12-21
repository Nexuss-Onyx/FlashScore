import { useState } from 'react';
import { Trophy } from 'lucide-react';
import type { StandingsResponse } from '../lib/types';
import { TeamBadge } from './Icons';

interface StandingsTableProps {
  standings: StandingsResponse | null;
  loading?: boolean;
  error?: string | null;
  highlightTeamIds?: string[];
  unavailableTeamIds?: Set<string>;
  compact?: boolean;
  onRetry?: () => void;
  onSelectTeam?: (teamId: string) => void;
}

export function StandingsTable({
  standings,
  loading,
  error,
  highlightTeamIds = [],
  unavailableTeamIds,
  compact = false,
  onRetry,
  onSelectTeam,
}: StandingsTableProps) {
  const [groupIdx, setGroupIdx] = useState(0);

  if (loading && !standings) {
    return (
      <div className="space-y-2 py-2" aria-label="Loading standings">
        {Array.from({ length: 10 }).map((_, i) => (
          <div key={i} className="h-9 rounded-md bg-white/[0.04] animate-pulse" />
        ))}
      </div>
    );
  }

  if (error && !standings) {
    return (
      <div className="py-12 text-center space-y-3">
        <Trophy className="w-6 h-6 text-zinc-600 mx-auto" />
        <p className="text-sm text-zinc-400">{error}</p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="px-3 py-1.5 rounded-md bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200 transition-colors"
          >
            Retry
          </button>
        )}
      </div>
    );
  }

  if (!standings || standings.groups.length === 0) {
    return (
      <div className="py-12 text-center space-y-2">
        <Trophy className="w-6 h-6 text-zinc-600 mx-auto" />
        <p className="text-sm text-zinc-400">Standings unavailable for this competition.</p>
      </div>
    );
  }

  const safeIdx = groupIdx < standings.groups.length ? groupIdx : 0;
  const activeGroup = standings.groups[safeIdx];
  const highlightSet = new Set(highlightTeamIds.filter(Boolean));

  const zones = Array.from(
    new Map(
      activeGroup.entries
        .filter((e) => e.zoneLabel)
        .map((e) => [e.zoneLabel!, e.zoneColor || '#71717A'])
    ).entries()
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-[#F5F5F7] truncate">{standings.leagueName}</div>
          <div className="text-[11px] text-zinc-500 font-mono truncate">{standings.seasonName}</div>
        </div>

        {standings.groups.length > 1 && (
          <div className="inline-flex items-center p-0.5 rounded-md bg-white/[0.04] border border-white/[0.06]">
            {standings.groups.map((g, idx) => (
              <button
                key={g.name}
                type="button"
                onClick={() => setGroupIdx(idx)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  idx === safeIdx ? 'bg-white text-[#0A0A0C]' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {g.name.replace(' Conference', '')}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-white/[0.08] text-[11px] font-mono text-zinc-500">
              <th className="py-2 pl-2 pr-2 w-9 font-medium">#</th>
              <th className="py-2 pr-3 font-medium">Club</th>
              <th className="py-2 px-1.5 text-center font-medium w-9">MP</th>
              <th className="py-2 px-1.5 text-center font-medium w-9">W</th>
              <th className="py-2 px-1.5 text-center font-medium w-9">D</th>
              <th className="py-2 px-1.5 text-center font-medium w-9">L</th>
              {!compact && <th className="py-2 px-1.5 text-center font-medium w-10 hidden sm:table-cell">GF</th>}
              {!compact && <th className="py-2 px-1.5 text-center font-medium w-10 hidden sm:table-cell">GA</th>}
              <th className="py-2 px-1.5 text-center font-medium w-11">GD</th>
              <th className="py-2 pl-1.5 pr-3 text-right font-semibold text-zinc-300 w-11">PTS</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.045] text-xs">
            {activeGroup.entries.map((entry) => {
              const isHighlighted = highlightSet.has(entry.teamId);
              const isRelegation = entry.zoneLabel?.toLowerCase().includes('relegat');
              const isUCL = entry.zoneLabel?.toLowerCase().includes('champions');

              return (
                <tr
                  key={`${activeGroup.name}-${entry.teamId || entry.rank}`}
                  className={`transition-colors ${
                    isHighlighted
                      ? 'bg-white/[0.09] text-white'
                      : 'hover:bg-white/[0.03] text-zinc-200'
                  }`}
                >
                  <td className="py-2.5 pl-2 pr-2 font-mono tabular-nums">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-1 h-4 rounded-full shrink-0 ${
                          isUCL
                            ? 'bg-white'
                            : isRelegation
                              ? 'bg-[#E05252]'
                              : entry.zoneLabel
                                ? 'bg-zinc-500'
                                : 'bg-transparent'
                        }`}
                        aria-hidden="true"
                      />
                      <span className={isHighlighted ? 'font-bold text-white' : 'text-zinc-400'}>
                        {entry.rank}
                      </span>
                    </div>
                  </td>
                  <td className="py-2.5 pr-3">
                    {onSelectTeam && entry.teamId && !unavailableTeamIds?.has(entry.teamId) ? (
                      <button
                        type="button"
                        onClick={() => onSelectTeam(entry.teamId)}
                        className="flex items-center gap-2.5 min-w-0 w-full text-left group"
                      >
                        <TeamBadge src={entry.logo} name={entry.name} size="sm" />
                        <span
                          className={`truncate group-hover:underline underline-offset-4 ${
                            isHighlighted ? 'font-semibold text-white' : 'font-medium text-zinc-200'
                          }`}
                        >
                          {compact ? entry.shortName : entry.name}
                        </span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-2.5 min-w-0">
                        <TeamBadge src={entry.logo} name={entry.name} size="sm" />
                        <span
                          className={`truncate ${
                            isHighlighted ? 'font-semibold text-white' : 'font-medium text-zinc-200'
                          }`}
                        >
                          {compact ? entry.shortName : entry.name}
                        </span>
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-1.5 text-center font-mono tabular-nums text-zinc-400">{entry.played}</td>
                  <td className="py-2.5 px-1.5 text-center font-mono tabular-nums text-zinc-300">{entry.won}</td>
                  <td className="py-2.5 px-1.5 text-center font-mono tabular-nums text-zinc-400">{entry.drawn}</td>
                  <td className="py-2.5 px-1.5 text-center font-mono tabular-nums text-zinc-400">{entry.lost}</td>
                  {!compact && (
                    <td className="py-2.5 px-1.5 text-center font-mono tabular-nums text-zinc-400 hidden sm:table-cell">
                      {entry.goalsFor}
                    </td>
                  )}
                  {!compact && (
                    <td className="py-2.5 px-1.5 text-center font-mono tabular-nums text-zinc-400 hidden sm:table-cell">
                      {entry.goalsAgainst}
                    </td>
                  )}
                  <td className="py-2.5 px-1.5 text-center font-mono tabular-nums text-zinc-300">
                    {entry.goalDiff > 0 ? `+${entry.goalDiff}` : entry.goalDiff}
                  </td>
                  <td className="py-2.5 pl-1.5 pr-3 text-right font-mono tabular-nums font-bold text-[#F5F5F7]">
                    {entry.points}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {zones.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 text-[11px] text-zinc-500">
          {zones.map(([label]) => {
            const isRelegation = label.toLowerCase().includes('relegat');
            const isUCL = label.toLowerCase().includes('champions');
            return (
              <span key={label} className="inline-flex items-center gap-1.5">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isUCL ? 'bg-white' : isRelegation ? 'bg-[#E05252]' : 'bg-zinc-500'
                  }`}
                />
                <span>{label}</span>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
