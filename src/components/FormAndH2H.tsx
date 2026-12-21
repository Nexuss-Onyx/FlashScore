import { History } from 'lucide-react';
import { formatShortDate, formatShortDateWithYear } from '../lib/football';
import type { H2HMeeting, H2HSummary, TeamFormGroup } from '../lib/types';
import { TeamBadge } from './Icons';

interface FormAndH2HProps {
  homeForm: TeamFormGroup | null;
  awayForm: TeamFormGroup | null;
  headToHead: H2HMeeting[];
  h2hSummary?: H2HSummary | null;
  homeAbbr?: string;
  awayAbbr?: string;
}

function ResultPip({ result }: { result: 'W' | 'D' | 'L' }) {
  const cls =
    result === 'W'
      ? 'bg-white text-[#0A0A0C]'
      : result === 'D'
        ? 'bg-zinc-700 text-zinc-200'
        : 'bg-[#18181D] text-zinc-500 border border-white/15';
  return (
    <span
      className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px] font-mono font-bold shrink-0 ${cls}`}
      title={result === 'W' ? 'Win' : result === 'D' ? 'Draw' : 'Loss'}
    >
      {result}
    </span>
  );
}

function TeamFormColumn({ group }: { group: TeamFormGroup }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
        <div className="flex items-center gap-2 min-w-0">
          <TeamBadge src={group.teamLogo} name={group.teamName} size="sm" />
          <span className="text-sm font-semibold text-[#F5F5F7] truncate">{group.teamAbbr}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {group.games.map((g, i) => (
            <ResultPip key={`${g.id}-${i}`} result={g.result} />
          ))}
        </div>
      </div>

      <div className="divide-y divide-white/[0.045]">
        {group.games.map((g, i) => (
          <div key={`${g.id}-${i}`} className="flex items-center justify-between gap-2 py-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <ResultPip result={g.result} />
              <TeamBadge src={g.opponentLogo} name={g.opponentName} size="xs" />
              <span className="text-zinc-300 truncate">
                {g.isHome ? 'vs' : '@'} {g.opponentAbbr}
              </span>
            </div>
            <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
              <span className="font-semibold text-[#F5F5F7]">{g.score}</span>
              <span className="text-[10px] text-zinc-500 w-10 text-right">{formatShortDate(g.date)}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function FormAndH2H({
  homeForm,
  awayForm,
  headToHead,
  h2hSummary,
  homeAbbr = 'HOME',
  awayAbbr = 'AWAY',
}: FormAndH2HProps) {
  if (!homeForm && !awayForm && headToHead.length === 0) {
    return (
      <div className="py-16 text-center space-y-2">
        <History className="w-7 h-7 text-zinc-600 mx-auto" />
        <p className="text-sm text-zinc-300 font-medium">No form history available</p>
        <p className="text-xs text-zinc-500">Recent results will appear once scheduled fixtures sync.</p>
      </div>
    );
  }

  const totalH2H = h2hSummary ? h2hSummary.homeWins + h2hSummary.draws + h2hSummary.awayWins : 0;

  return (
    <div className="space-y-7">
      {/* H2H Visual Summary Bar */}
      {h2hSummary && totalH2H > 0 && (
        <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#F5F5F7]">Head-to-head balance</span>
            <span className="font-mono text-[11px] text-zinc-500">{h2hSummary.summary}</span>
          </div>

          <div className="grid grid-cols-3 text-center font-mono tabular-nums">
            <div>
              <div className="text-lg font-bold text-white">{h2hSummary.homeWins}</div>
              <div className="text-[10px] text-zinc-500">{homeAbbr} wins</div>
            </div>
            <div>
              <div className="text-lg font-bold text-zinc-300">{h2hSummary.draws}</div>
              <div className="text-[10px] text-zinc-500">Draws</div>
            </div>
            <div>
              <div className="text-lg font-bold text-zinc-400">{h2hSummary.awayWins}</div>
              <div className="text-[10px] text-zinc-500">{awayAbbr} wins</div>
            </div>
          </div>

          <div className="h-2 w-full rounded-full overflow-hidden flex gap-0.5 bg-white/[0.06]">
            <div
              className="h-full bg-[#F5F5F7]"
              style={{ width: `${(h2hSummary.homeWins / totalH2H) * 100}%` }}
            />
            <div
              className="h-full bg-[#52525B]"
              style={{ width: `${(h2hSummary.draws / totalH2H) * 100}%` }}
            />
            <div
              className="h-full bg-[#27272A] flex-1"
            />
          </div>
        </div>
      )}

      {headToHead.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-xs font-semibold text-zinc-400 border-b border-white/[0.08] pb-2">
            Recent meetings
          </h3>
          <div className="divide-y divide-white/[0.045]">
            {headToHead.map((m) => (
              <div key={m.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                <span className="font-mono text-[11px] text-zinc-500 w-16 shrink-0">{formatShortDateWithYear(m.date)}</span>
                <div className="flex-1 flex items-center justify-center gap-2 min-w-0">
                  <span className="text-zinc-200 truncate text-right flex-1">{m.homeName}</span>
                  <span className="font-mono font-bold text-white tabular-nums px-2 py-0.5 rounded bg-white/[0.06] shrink-0">
                    {m.homeScore}–{m.awayScore}
                  </span>
                  <span className="text-zinc-200 truncate text-left flex-1">{m.awayName}</span>
                </div>
                {m.competition && !/\bvs\.?\b/i.test(m.competition) ? (
                  <span className="text-[10px] text-zinc-500 hidden sm:inline truncate max-w-[110px] text-right">
                    {m.competition}
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      )}

      {(homeForm || awayForm) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {homeForm && <TeamFormColumn group={homeForm} />}
          {awayForm && <TeamFormColumn group={awayForm} />}
        </div>
      )}
    </div>
  );
}
