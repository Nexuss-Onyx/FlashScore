import { BarChart3 } from 'lucide-react';
import type { MatchStatRow, TeamRef } from '../lib/types';

interface MatchStatsPanelProps {
  stats: MatchStatRow[];
  home: TeamRef;
  away: TeamRef;
}

export function MatchStatsPanel({ stats, home, away }: MatchStatsPanelProps) {
  if (stats.length === 0) {
    return (
      <div className="py-16 text-center space-y-2">
        <BarChart3 className="w-7 h-7 text-zinc-600 mx-auto" />
        <p className="text-sm text-zinc-300 font-medium">Statistics unavailable</p>
        <p className="text-xs text-zinc-500">Live match metrics populate once the ball is in play.</p>
      </div>
    );
  }

  const possession = stats.find((s) => s.key === 'possessionPct');
  const otherStats = stats.filter((s) => s.key !== 'possessionPct');

  return (
    <div className="space-y-6">
      {/* Possession Hero Split Bar */}
      {possession && (
        <div className="space-y-2.5">
          <div className="flex items-end justify-between">
            <div>
              <div className="text-[11px] text-zinc-500 font-medium">{home.abbreviation}</div>
              <div className="font-display text-3xl font-bold text-[#F5F5F7] tabular-nums leading-none mt-0.5">
                {possession.homeValue}
              </div>
            </div>
            <div className="text-xs font-medium text-zinc-400 pb-1">Possession</div>
            <div className="text-right">
              <div className="text-[11px] text-zinc-500 font-medium">{away.abbreviation}</div>
              <div className="font-display text-3xl font-bold text-zinc-300 tabular-nums leading-none mt-0.5">
                {possession.awayValue}
              </div>
            </div>
          </div>

          <div className="h-2.5 w-full rounded-full bg-white/[0.08] overflow-hidden flex gap-0.5">
            <div
              className="h-full bg-[#F5F5F7] transition-all duration-500 ease-out"
              style={{
                width: `${
                  possession.homeNum + possession.awayNum > 0
                    ? (possession.homeNum / (possession.homeNum + possession.awayNum)) * 100
                    : 50
                }%`,
              }}
            />
            <div
              className="h-full bg-[#52525B] transition-all duration-500 ease-out flex-1"
            />
          </div>
        </div>
      )}

      {/* Mirrored Monochrome Comparison Bars */}
      <div className="divide-y divide-white/[0.05]">
        {otherStats.map((row) => {
          const total = row.homeNum + row.awayNum;
          const homePct = total > 0 ? (row.homeNum / total) * 100 : 0;
          const awayPct = total > 0 ? (row.awayNum / total) * 100 : 0;
          const homeLeads = row.homeNum > row.awayNum;
          const awayLeads = row.awayNum > row.homeNum;

          return (
            <div key={row.key} className="py-3 space-y-1.5">
              <div className="grid grid-cols-3 items-center text-xs">
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    homeLeads ? 'text-[#F5F5F7]' : 'text-zinc-400'
                  }`}
                >
                  {row.homeValue}
                </span>
                <span className="text-center text-zinc-400 font-medium truncate">{row.label}</span>
                <span
                  className={`text-right font-mono tabular-nums font-semibold ${
                    awayLeads ? 'text-[#F5F5F7]' : 'text-zinc-400'
                  }`}
                >
                  {row.awayValue}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5 h-1.5">
                <div className="bg-white/[0.06] rounded-full overflow-hidden flex justify-end">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      homeLeads ? 'bg-[#F5F5F7]' : 'bg-zinc-500/70'
                    }`}
                    style={{ width: `${homePct}%` }}
                  />
                </div>
                <div className="bg-white/[0.06] rounded-full overflow-hidden flex justify-start">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      awayLeads ? 'bg-[#F5F5F7]' : 'bg-zinc-500/70'
                    }`}
                    style={{ width: `${awayPct}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
