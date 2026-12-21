import { useEffect, useState } from 'react';
import { ArrowUpRight, Clock, Flame, Newspaper, TrendingUp } from 'lucide-react';
import { formatCountdown, formatShortDate, normalizePlayerLookupKey } from '../lib/football';
import type { MatchDetailPayload, TeamLeader, TeamRef } from '../lib/types';
import { PlayerAvatar, TeamBadge } from './Icons';

interface PreMatchPreviewProps {
  detail: MatchDetailPayload;
  playerPhotos?: Record<string, string>;
  unavailablePlayerKeys?: Set<string>;
  unavailableTeamIds?: Set<string>;
  onSelectClub: (teamId: string) => void;
  onSelectPlayer?: (leader: TeamLeader, team: TeamRef, headshot?: string) => void;
}

function FormDots({ form }: { form?: string }) {
  if (!form) return null;
  const chars = form.toUpperCase().split('').slice(-5);
  return (
    <div className="flex items-center gap-1">
      {chars.map((c, idx) => {
        const cls =
          c === 'W'
            ? 'bg-white text-[#0A0A0C]'
            : c === 'D'
              ? 'bg-zinc-700 text-zinc-200'
              : 'bg-[#18181D] text-zinc-500 border border-white/15';
        return (
          <span
            key={idx}
            className={`w-4 h-4 rounded-full inline-flex items-center justify-center text-[9px] font-mono font-bold ${cls}`}
            title={c === 'W' ? 'Win' : c === 'D' ? 'Draw' : 'Loss'}
          >
            {c}
          </span>
        );
      })}
    </div>
  );
}

function LeaderRow({
  leader,
  isHome,
  team,
  photo,
  unavailable,
  onSelectPlayer,
}: {
  leader: TeamLeader;
  isHome: boolean;
  team: TeamRef;
  photo?: string;
  unavailable: boolean;
  onSelectPlayer?: (leader: TeamLeader, team: TeamRef, headshot?: string) => void;
}) {
  const inner = (
    <>
      <div className="flex items-center gap-2.5 min-w-0">
        <PlayerAvatar src={photo} name={leader.name} jersey={leader.jersey} isHome={isHome} size="sm" />
        <div className="min-w-0 text-left">
          <div className={`text-xs font-semibold truncate ${unavailable ? 'text-zinc-300' : 'text-[#F5F5F7] group-hover:underline underline-offset-4'}`}>
            {leader.shortName || leader.name}
          </div>
          <div className="text-[10px] font-mono text-zinc-500 truncate">
            {leader.category}{leader.position ? ` · ${leader.position}` : ''}
          </div>
        </div>
      </div>
      <span className="font-mono text-[11px] text-zinc-300 tabular-nums shrink-0 text-right">
        {leader.shortValue || leader.displayValue}
      </span>
    </>
  );

  if (onSelectPlayer && !unavailable) {
    return (
      <button
        type="button"
        onClick={() => onSelectPlayer(leader, team, photo)}
        className="w-full flex items-center justify-between gap-2.5 py-2 px-1 -mx-1 rounded-md hover:bg-white/[0.04] transition-colors group"
      >
        {inner}
      </button>
    );
  }

  return <div className="flex items-center justify-between gap-2.5 py-2 px-1 -mx-1">{inner}</div>;
}

export function PreMatchPreview({
  detail,
  playerPhotos = {},
  unavailablePlayerKeys,
  unavailableTeamIds,
  onSelectClub,
  onSelectPlayer,
}: PreMatchPreviewProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const countdown = formatCountdown(detail.date, nowMs);
  const { odds, seasonStats, leaders, news, records, h2hSummary } = detail;

  const hasLeaders = leaders.home.length > 0 || leaders.away.length > 0;

  return (
    <div className="space-y-6">
      {/* Kickoff Countdown & Season Record Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-center gap-4 rounded-xl border border-white/[0.08] bg-[#111114] px-4 py-4">
        {detail.home.id && !unavailableTeamIds?.has(detail.home.id) ? (
          <button
            type="button"
            onClick={() => onSelectClub(detail.home.id)}
            className="flex flex-col items-center sm:items-start gap-1.5 group text-left"
          >
            <div className="flex items-center gap-2">
              <TeamBadge src={detail.home.logo} name={detail.home.name} size="sm" />
              <span className="text-xs font-semibold text-[#F5F5F7] group-hover:underline underline-offset-4">
                {detail.home.shortName}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-400 tabular-nums">
              {records.home && <span>{records.home}</span>}
              {records.homePoints && (
                <>
                  <span className="text-zinc-600">·</span>
                  <span className="text-white font-semibold">{records.homePoints} pts</span>
                </>
              )}
            </div>
            <FormDots form={detail.home.form} />
          </button>
        ) : (
          <div className="flex flex-col items-center sm:items-start gap-1.5 text-left">
            <div className="flex items-center gap-2">
              <TeamBadge src={detail.home.logo} name={detail.home.name} size="sm" />
              <span className="text-xs font-semibold text-[#F5F5F7]">{detail.home.shortName}</span>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-400 tabular-nums">
              {records.home && <span>{records.home}</span>}
              {records.homePoints && (
                <>
                  <span className="text-zinc-600">·</span>
                  <span className="text-white font-semibold">{records.homePoints} pts</span>
                </>
              )}
            </div>
            <FormDots form={detail.home.form} />
          </div>
        )}

        <div className="flex flex-col items-center justify-center px-3 py-1 border-y sm:border-y-0 sm:border-x border-white/[0.06]">
          <div className="flex items-center gap-1.5 text-[10px] font-mono text-zinc-500">
            <Clock className="w-3 h-3" />
            <span>Kickoff in</span>
          </div>
          <div className="font-mono text-xl sm:text-2xl font-semibold text-white tabular-nums tracking-tight mt-0.5">
            {countdown}
          </div>
          {h2hSummary?.seriesScore && (
            <div className="text-[10px] font-mono text-zinc-500 mt-1">
              H2H {h2hSummary.seriesScore}
            </div>
          )}
        </div>

        {detail.away.id && !unavailableTeamIds?.has(detail.away.id) ? (
          <button
            type="button"
            onClick={() => onSelectClub(detail.away.id)}
            className="flex flex-col items-center sm:items-end gap-1.5 group text-right"
          >
            <div className="flex items-center gap-2 flex-row-reverse sm:flex-row">
              <span className="text-xs font-semibold text-[#F5F5F7] group-hover:underline underline-offset-4">
                {detail.away.shortName}
              </span>
              <TeamBadge src={detail.away.logo} name={detail.away.name} size="sm" />
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-400 tabular-nums">
              {records.awayPoints && (
                <>
                  <span className="text-white font-semibold">{records.awayPoints} pts</span>
                  <span className="text-zinc-600">·</span>
                </>
              )}
              {records.away && <span>{records.away}</span>}
            </div>
            <FormDots form={detail.away.form} />
          </button>
        ) : (
          <div className="flex flex-col items-center sm:items-end gap-1.5 text-right">
            <div className="flex items-center gap-2 flex-row-reverse sm:flex-row">
              <span className="text-xs font-semibold text-[#F5F5F7]">{detail.away.shortName}</span>
              <TeamBadge src={detail.away.logo} name={detail.away.name} size="sm" />
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-400 tabular-nums">
              {records.awayPoints && (
                <>
                  <span className="text-white font-semibold">{records.awayPoints} pts</span>
                  <span className="text-zinc-600">·</span>
                </>
              )}
              {records.away && <span>{records.away}</span>}
            </div>
            <FormDots form={detail.away.form} />
          </div>
        )}
      </div>

      {/* Implied Win Probability Bar (from real moneyline odds) */}
      {odds && (
        <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#F5F5F7]">
              <TrendingUp className="w-3.5 h-3.5 text-zinc-400" />
              Win probability
            </span>
            <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
              {odds.details}
              {typeof odds.overUnder === 'number' ? ` · O/U ${odds.overUnder}` : ''}
            </span>
          </div>

          <div className="grid grid-cols-3 text-xs font-mono tabular-nums">
            <div>
              <div className="text-zinc-500 text-[10px]">{detail.home.abbreviation}</div>
              <div className="text-base font-bold text-white">{odds.homeProb}%</div>
            </div>
            <div className="text-center">
              <div className="text-zinc-500 text-[10px]">Draw</div>
              <div className="text-base font-bold text-zinc-300">{odds.drawProb}%</div>
            </div>
            <div className="text-right">
              <div className="text-zinc-500 text-[10px]">{detail.away.abbreviation}</div>
              <div className="text-base font-bold text-zinc-400">{odds.awayProb}%</div>
            </div>
          </div>

          <div className="h-2.5 w-full rounded-full overflow-hidden flex gap-0.5 bg-white/[0.06]">
            <div
              className="h-full bg-[#F5F5F7] transition-all duration-500"
              style={{ width: `${odds.homeProb}%` }}
            />
            <div
              className="h-full bg-[#52525B] transition-all duration-500"
              style={{ width: `${odds.drawProb}%` }}
            />
            <div
              className="h-full bg-[#27272A] transition-all duration-500 flex-1"
            />
          </div>
        </div>
      )}

      {/* Season Comparison Snapshot */}
      {seasonStats.length > 0 && (
        <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-4 space-y-2">
          <div className="text-xs font-semibold text-[#F5F5F7] pb-2 border-b border-white/[0.06]">
            Season comparison
          </div>
          <div className="divide-y divide-white/[0.045]">
            {seasonStats.map((row) => {
              const absHome = Math.max(0, row.homeNum);
              const absAway = Math.max(0, row.awayNum);
              const sum = absHome + absAway;
              const homePct = sum > 0 ? (absHome / sum) * 100 : 50;
              const awayPct = sum > 0 ? (absAway / sum) * 100 : 50;
              const homeBetter = row.key === 'goalsConceded' ? row.homeNum < row.awayNum : row.homeNum > row.awayNum;
              const awayBetter = row.key === 'goalsConceded' ? row.awayNum < row.homeNum : row.awayNum > row.homeNum;
              return (
                <div key={row.key} className="py-2.5 space-y-1.5">
                  <div className="grid grid-cols-3 items-center text-xs">
                    <span className={`font-mono tabular-nums font-semibold ${homeBetter ? 'text-white' : 'text-zinc-400'}`}>
                      {row.homeValue}
                    </span>
                    <span className="text-center text-zinc-400 font-medium">{row.label}</span>
                    <span className={`text-right font-mono tabular-nums font-semibold ${awayBetter ? 'text-white' : 'text-zinc-400'}`}>
                      {row.awayValue}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 h-1.5">
                    <div className="bg-white/[0.06] rounded-full overflow-hidden flex justify-end">
                      <div
                        className={`h-full rounded-full ${homeBetter ? 'bg-white' : 'bg-zinc-600'}`}
                        style={{ width: `${homePct}%` }}
                      />
                    </div>
                    <div className="bg-white/[0.06] rounded-full overflow-hidden flex justify-start">
                      <div
                        className={`h-full rounded-full ${awayBetter ? 'bg-white' : 'bg-zinc-600'}`}
                        style={{ width: `${awayPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Players to Watch */}
      {hasLeaders && (
        <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-4 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F5F5F7]">
            <Flame className="w-3.5 h-3.5 text-zinc-400" />
            <span>Players to watch</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {leaders.home.length > 0 && (
              <div className="divide-y divide-white/[0.045]">
                <div className="pb-1.5 text-[11px] font-mono text-zinc-500">{detail.home.abbreviation}</div>
                {leaders.home.map((l) => {
                  const key = l.playerId || normalizePlayerLookupKey(l.name);
                  return (
                    <LeaderRow
                      key={`${l.category}-${l.playerId}`}
                      leader={l}
                      isHome={true}
                      team={detail.home}
                      photo={playerPhotos[l.name] || playerPhotos[normalizePlayerLookupKey(l.name)]}
                      unavailable={Boolean(unavailablePlayerKeys?.has(key) || unavailablePlayerKeys?.has(normalizePlayerLookupKey(l.name)))}
                      onSelectPlayer={onSelectPlayer}
                    />
                  );
                })}
              </div>
            )}
            {leaders.away.length > 0 && (
              <div className="divide-y divide-white/[0.045]">
                <div className="pb-1.5 text-[11px] font-mono text-zinc-500">{detail.away.abbreviation}</div>
                {leaders.away.map((l) => {
                  const key = l.playerId || normalizePlayerLookupKey(l.name);
                  return (
                    <LeaderRow
                      key={`${l.category}-${l.playerId}`}
                      leader={l}
                      isHome={false}
                      team={detail.away}
                      photo={playerPhotos[l.name] || playerPhotos[normalizePlayerLookupKey(l.name)]}
                      unavailable={Boolean(unavailablePlayerKeys?.has(key) || unavailablePlayerKeys?.has(normalizePlayerLookupKey(l.name)))}
                      onSelectPlayer={onSelectPlayer}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Preview Headlines */}
      {news.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-400">
            <Newspaper className="w-3.5 h-3.5" />
            <span>Matchday stories</span>
          </div>
          <div className="divide-y divide-white/[0.05] rounded-xl border border-white/[0.08] bg-[#111114] px-4">
            {news.map((item) => {
              const content = (
                <div className="flex items-start justify-between gap-3 py-3 group">
                  <div className="min-w-0 space-y-1">
                    <div className="text-xs font-semibold text-[#F5F5F7] group-hover:underline underline-offset-4 leading-snug">
                      {item.headline}
                    </div>
                    {item.description && (
                      <p className="text-[11px] text-zinc-500 line-clamp-2 leading-relaxed">
                        {item.description}
                      </p>
                    )}
                    {item.published && (
                      <div className="text-[10px] font-mono text-zinc-600">{formatShortDate(item.published)}</div>
                    )}
                  </div>
                  {item.url && <ArrowUpRight className="w-3.5 h-3.5 text-zinc-500 group-hover:text-white shrink-0 mt-0.5" />}
                </div>
              );
              return item.url ? (
                <a
                  key={item.id}
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block"
                >
                  {content}
                </a>
              ) : (
                <div key={item.id}>{content}</div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
