import { useEffect, useState } from 'react';
import { Award, Calendar, Globe, Shield, TrendingUp, X } from 'lucide-react';
import { formatShortDateWithYear } from '../lib/football';
import type { PlayerProfilePayload, PlayerStatMap } from '../lib/types';
import { CardGlyph, PlayerAvatar, TeamBadge } from './Icons';

export interface PlayerDrawerSeed {
  playerKey: string;
  name: string;
  jersey?: string;
  position?: string;
  teamId?: string;
  club?: string;
  clubLogo?: string;
  headshot?: string;
  matchStats?: PlayerStatMap;
}

interface PlayerDrawerProps {
  seed: PlayerDrawerSeed;
  profile: PlayerProfilePayload | null;
  loading: boolean;
  error: string | null;
  canSelectClub?: boolean;
  onSelectClub?: (teamId: string) => void;
  onClose: () => void;
  onRetry: () => void;
}

function formatDob(raw?: string): string {
  if (!raw) return '';
  const dmy = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) {
    const dt = new Date(Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])));
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      });
    }
  }
  const ts = Date.parse(raw);
  if (Number.isNaN(ts)) return raw;
  return new Date(ts).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function PlayerDrawer({
  seed,
  profile,
  loading,
  error,
  canSelectClub = false,
  onSelectClub,
  onClose,
  onRetry,
}: PlayerDrawerProps) {
  const [tab, setTab] = useState<'season' | 'career'>('season');

  useEffect(() => {
    setTab('season');
  }, [seed.playerKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const displayName = profile?.name || seed.name;
  const displayJersey = profile?.jersey || seed.jersey || '';
  const displayPosition = profile?.position || seed.position || '';
  const displayClub = profile?.teamName || seed.club || '';
  const displayClubId = profile?.teamId || seed.teamId || '';
  const displayClubLogo = profile?.teamLogo || seed.clubLogo || '';
  const displayHeadshot = profile?.headshot || seed.headshot || '';

  const seasonSplits = profile?.seasonSplits || [];
  const totals = seasonSplits.reduce(
    (acc, s) => ({
      starts: acc.starts + s.starts,
      goals: acc.goals + s.goals,
      assists: acc.assists + s.assists,
      shots: acc.shots + s.shots,
      yellowCards: acc.yellowCards + s.yellowCards,
      redCards: acc.redCards + s.redCards,
    }),
    { starts: 0, goals: 0, assists: 0, shots: 0, yellowCards: 0, redCards: 0 }
  );

  const clubs = (profile?.careerClubs || []).filter((c) => !c.isNationalTeam);
  const nationalTeams = (profile?.careerClubs || []).filter((c) => c.isNationalTeam);
  const careerSeasons = profile?.careerSeasons || [];
  const recentGames = profile?.recentGames || [];

  const metaItems = [
    profile?.age ? { label: 'Age', value: `${profile.age}` } : null,
    profile?.dob ? { label: 'Born', value: formatDob(profile.dob) } : null,
    profile?.height ? { label: 'Height', value: profile.height } : null,
    profile?.weight ? { label: 'Weight', value: profile.weight } : null,
    profile?.nationality ? { label: 'Nation', value: profile.nationality } : null,
  ].filter((x): x is { label: string; value: string } => Boolean(x));

  const clickableClub = Boolean(canSelectClub && onSelectClub && displayClubId);

  return (
    <div className="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-modal="true" aria-label={displayName}>
      <button
        type="button"
        aria-label="Close player drawer"
        onClick={onClose}
        className="fixed inset-0 bg-black/70 backdrop-blur-[2px] cursor-default"
      />

      <aside className="relative z-10 w-full max-w-md h-full bg-[#0E0E11] border-l border-white/[0.1] flex flex-col shadow-2xl">
        {/* Hero Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] shrink-0 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <PlayerAvatar
                src={displayHeadshot}
                name={displayName}
                jersey={displayJersey}
                size="xl"
                variant="neutral"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="font-display text-2xl font-bold text-[#F5F5F7] truncate leading-tight">
                    {displayName}
                  </h2>
                </div>
                <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] font-mono text-zinc-400 mt-1">
                  {displayJersey && <span className="text-white font-semibold tabular-nums">#{displayJersey}</span>}
                  {displayPosition && <span>{displayPosition}</span>}
                  {displayClub && (
                    <>
                      {(displayJersey || displayPosition) && <span className="text-zinc-600">·</span>}
                      {clickableClub ? (
                        <button
                          type="button"
                          onClick={() => onSelectClub?.(displayClubId)}
                          className="inline-flex items-center gap-1.5 text-zinc-300 hover:text-white hover:underline underline-offset-4"
                        >
                          {displayClubLogo && <TeamBadge src={displayClubLogo} name={displayClub} size="xs" />}
                          <span>{displayClub}</span>
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1.5">
                          {displayClubLogo && <TeamBadge src={displayClubLogo} name={displayClub} size="xs" />}
                          <span>{displayClub}</span>
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] shrink-0 min-h-[38px] min-w-[38px] flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Bio snippet */}
          {(profile?.description || profile?.bio) && (
            <p className="text-xs text-zinc-400 leading-relaxed line-clamp-3">
              {profile.bio || profile.description}
            </p>
          )}

          {/* Compact bio metadata grid */}
          {metaItems.length > 0 && (
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 pt-1">
              {metaItems.map((m) => (
                <div key={m.label} className="min-w-0">
                  <div className="text-[10px] font-mono text-zinc-500">{m.label}</div>
                  <div className="text-xs font-medium text-[#F5F5F7] truncate tabular-nums">{m.value}</div>
                </div>
              ))}
            </div>
          )}

          {/* Live / current match stat strip when clicked from lineup */}
          {seed.matchStats && (
            <div className="rounded-lg bg-white/[0.04] border border-white/[0.07] px-3 py-2 flex items-center justify-between gap-3">
              <span className="text-[10px] font-mono text-zinc-500 shrink-0">This match</span>
              <div className="flex items-center gap-4 font-mono text-xs tabular-nums">
                <span>
                  <strong className="text-white">{seed.matchStats.goals}</strong>{' '}
                  <span className="text-[10px] text-zinc-500">G</span>
                </span>
                <span>
                  <strong className="text-white">{seed.matchStats.assists}</strong>{' '}
                  <span className="text-[10px] text-zinc-500">A</span>
                </span>
                <span>
                  <strong className="text-white">
                    {seed.matchStats.shotsOnTarget}/{seed.matchStats.shots}
                  </strong>{' '}
                  <span className="text-[10px] text-zinc-500">SOT</span>
                </span>
                <span>
                  <strong className="text-white">{seed.matchStats.foulsCommitted}</strong>{' '}
                  <span className="text-[10px] text-zinc-500">FLS</span>
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Sub Tabs */}
        <div className="px-5 pt-3 pb-2 border-b border-white/[0.06] shrink-0">
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setTab('season')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-medium ${
                tab === 'season' ? 'bg-white text-[#0A0A0C]' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Season</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('career')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-medium ${
                tab === 'career' ? 'bg-white text-[#0A0A0C]' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Award className="w-3.5 h-3.5" />
              <span>Career</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
          {loading && !profile ? (
            <div className="space-y-2.5 animate-pulse">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="h-11 rounded-lg bg-white/[0.04]" />
              ))}
            </div>
          ) : error && !profile ? (
            <div className="py-16 text-center space-y-3">
              <p className="text-sm text-zinc-400">{error}</p>
              <button
                type="button"
                onClick={onRetry}
                className="px-4 py-2 rounded-md bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200"
              >
                Retry
              </button>
            </div>
          ) : tab === 'season' ? (
            <>
              {/* Season totals */}
              {seasonSplits.length > 0 && (
                <div className="grid grid-cols-5 gap-2 rounded-xl bg-[#141418] border border-white/[0.07] p-3 text-center font-mono tabular-nums">
                  <div>
                    <div className="text-base font-bold text-white">{totals.starts}</div>
                    <div className="text-[10px] text-zinc-500">Starts</div>
                  </div>
                  <div>
                    <div className="text-base font-bold text-white">{totals.goals}</div>
                    <div className="text-[10px] text-zinc-500">Goals</div>
                  </div>
                  <div>
                    <div className="text-base font-bold text-white">{totals.assists}</div>
                    <div className="text-[10px] text-zinc-500">Ast</div>
                  </div>
                  <div>
                    <div className="text-base font-bold text-white">{totals.shots}</div>
                    <div className="text-[10px] text-zinc-500">Shots</div>
                  </div>
                  <div>
                    <div className="text-base font-bold text-white flex items-center justify-center gap-1">
                      <span>{totals.yellowCards}</span>
                      {totals.redCards > 0 && <span className="text-[#E05252]">/{totals.redCards}</span>}
                    </div>
                    <div className="text-[10px] text-zinc-500">YC{totals.redCards > 0 ? '/RC' : ''}</div>
                  </div>
                </div>
              )}

              {/* Competition splits */}
              {seasonSplits.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-[11px] font-mono font-semibold text-zinc-500">By competition</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-white/[0.08] text-[10px] font-mono text-zinc-500">
                          <th className="py-1.5 pr-2 font-medium">Comp</th>
                          <th className="py-1.5 px-1.5 text-center font-medium">ST</th>
                          <th className="py-1.5 px-1.5 text-center font-medium">G</th>
                          <th className="py-1.5 px-1.5 text-center font-medium">A</th>
                          <th className="py-1.5 px-1.5 text-center font-medium">SH</th>
                          <th className="py-1.5 pl-1.5 text-right font-medium">YC</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.045] font-mono tabular-nums">
                        {seasonSplits.map((s) => (
                          <tr key={s.competition} className="text-zinc-300">
                            <td className="py-2 pr-2 font-sans text-zinc-200 truncate max-w-[140px]">
                              {s.competition}
                            </td>
                            <td className="py-2 px-1.5 text-center text-zinc-400">{s.starts}</td>
                            <td className="py-2 px-1.5 text-center font-semibold text-white">{s.goals}</td>
                            <td className="py-2 px-1.5 text-center">{s.assists}</td>
                            <td className="py-2 px-1.5 text-center text-zinc-400">{s.shots}</td>
                            <td className="py-2 pl-1.5 text-right text-zinc-400">{s.yellowCards}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Recent match log */}
              {recentGames.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-mono font-semibold text-zinc-500">
                    <Calendar className="w-3 h-3" />
                    <span>Recent matches</span>
                  </div>
                  <div className="divide-y divide-white/[0.05]">
                    {recentGames.map((g) => {
                      const pip =
                        g.result === 'W'
                          ? 'bg-white text-[#0A0A0C]'
                          : g.result === 'D'
                            ? 'bg-zinc-700 text-zinc-200'
                            : 'bg-[#18181D] text-zinc-500 border border-white/15';
                      return (
                        <div key={g.id} className="flex items-center justify-between gap-2.5 py-2.5 text-xs">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-5 h-5 rounded-full inline-flex items-center justify-center font-mono text-[10px] font-bold shrink-0 ${pip}`}
                            >
                              {g.result}
                            </span>
                            <TeamBadge src={g.opponentLogo} name={g.opponentName} size="xs" />
                            <div className="min-w-0">
                              <div className="font-medium text-[#F5F5F7] truncate">
                                {g.isHome ? 'vs' : '@'} {g.opponentName}
                              </div>
                              <div className="text-[10px] font-mono text-zinc-500 truncate">
                                {formatShortDateWithYear(g.date)}
                                {g.competition ? ` · ${g.competition}` : ''}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0 font-mono tabular-nums">
                            <div className="flex items-center gap-1 text-[10px]">
                              {g.goals > 0 && (
                                <span className="px-1 py-0.5 rounded bg-white text-[#0A0A0C] font-bold leading-none">
                                  {g.goals}G
                                </span>
                              )}
                              {g.assists > 0 && (
                                <span className="px-1 py-0.5 rounded bg-zinc-700 text-white font-bold leading-none">
                                  {g.assists}A
                                </span>
                              )}
                              {g.yellowCards > 0 && <CardGlyph color="yellow" className="w-2 h-2.5" />}
                              {g.redCards > 0 && <CardGlyph color="red" className="w-2 h-2.5" />}
                            </div>
                            <span className="text-xs font-bold text-white w-9 text-right">{g.score}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {seasonSplits.length === 0 && recentGames.length === 0 && (
                <div className="py-12 text-center text-xs text-zinc-500">
                  No current-season match stats available yet.
                </div>
              )}
            </>
          ) : (
            <>
              {/* Career Clubs Timeline (Wikidata P54) */}
              {clubs.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-mono font-semibold text-zinc-500">
                    <Shield className="w-3 h-3" />
                    <span>Club career</span>
                  </div>
                  <div className="divide-y divide-white/[0.05]">
                    {clubs.map((c, idx) => (
                      <div key={`${c.name}-${c.from}-${idx}`} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-[#F5F5F7] truncate">{c.name}</div>
                          <div className="text-[10px] font-mono text-zinc-500 tabular-nums">
                            {c.from || '—'} – {c.to}
                          </div>
                        </div>
                        <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums shrink-0 text-zinc-400">
                          {c.appearances !== undefined && (
                            <span>
                              <strong className="text-zinc-200">{c.appearances}</strong> app
                            </span>
                          )}
                          {c.goals !== undefined && (
                            <span>
                              <strong className="text-white">{c.goals}</strong> g
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* National Team Timeline */}
              {nationalTeams.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-mono font-semibold text-zinc-500">
                    <Globe className="w-3 h-3" />
                    <span>International career</span>
                  </div>
                  <div className="divide-y divide-white/[0.05]">
                    {nationalTeams.map((c, idx) => (
                      <div key={`${c.name}-${c.from}-${idx}`} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-[#F5F5F7] truncate">{c.name}</div>
                          <div className="text-[10px] font-mono text-zinc-500 tabular-nums">
                            {c.from || '—'} – {c.to}
                          </div>
                        </div>
                        <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums shrink-0 text-zinc-400">
                          {c.appearances !== undefined && (
                            <span>
                              <strong className="text-zinc-200">{c.appearances}</strong> cap
                            </span>
                          )}
                          {c.goals !== undefined && (
                            <span>
                              <strong className="text-white">{c.goals}</strong> g
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Season-by-season ESPN stats */}
              {careerSeasons.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-[11px] font-mono font-semibold text-zinc-500">Season stats</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-white/[0.08] text-[10px] font-mono text-zinc-500">
                          <th className="py-1.5 pr-2 font-medium">Season</th>
                          <th className="py-1.5 pr-2 font-medium">Club</th>
                          <th className="py-1.5 px-1 text-center font-medium">ST</th>
                          <th className="py-1.5 px-1 text-center font-medium">G</th>
                          <th className="py-1.5 px-1 text-center font-medium">A</th>
                          <th className="py-1.5 pl-1 text-right font-medium">YC</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.045] font-mono tabular-nums">
                        {careerSeasons.map((r, idx) => (
                          <tr key={`${r.season}-${r.teamId || r.competition}-${idx}`} className="text-zinc-300">
                            <td className="py-2 pr-2 whitespace-nowrap text-zinc-400">{r.season}</td>
                            <td className="py-2 pr-2 font-sans text-zinc-200 truncate max-w-[130px]" title={r.competition}>
                              {r.teamName || r.competition}
                            </td>
                            <td className="py-2 px-1 text-center text-zinc-400">{r.starts}</td>
                            <td className="py-2 px-1 text-center font-semibold text-white">{r.goals}</td>
                            <td className="py-2 px-1 text-center">{r.assists}</td>
                            <td className="py-2 pl-1 text-right text-zinc-400">{r.yellowCards}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {clubs.length === 0 && nationalTeams.length === 0 && careerSeasons.length === 0 && (
                <div className="py-12 text-center text-xs text-zinc-500">
                  No career history available for this player.
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
