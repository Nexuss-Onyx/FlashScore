import { useEffect, useState } from 'react';
import { Calendar, MapPin, Shield, UserCheck, Users, X } from 'lucide-react';
import { formatKickoffTime, formatShortDate, normalizePlayerLookupKey } from '../lib/football';
import type { SquadPlayer, TeamProfilePayload } from '../lib/types';
import { PlayerAvatar, TeamBadge } from './Icons';

interface ClubDrawerProps {
  profile: TeamProfilePayload | null;
  loading: boolean;
  error: string | null;
  playerPhotos?: Record<string, string>;
  unavailablePlayerKeys?: Set<string>;
  onSelectPlayer?: (player: SquadPlayer, teamId: string, clubName: string, clubLogo?: string) => void;
  onClose: () => void;
  onRetry: () => void;
}

const GROUPS: Array<{ id: SquadPlayer['positionGroup']; label: string }> = [
  { id: 'GK', label: 'Goalkeepers' },
  { id: 'DEF', label: 'Defenders' },
  { id: 'MID', label: 'Midfielders' },
  { id: 'FWD', label: 'Forwards' },
];

export function ClubDrawer({
  profile,
  loading,
  error,
  playerPhotos = {},
  unavailablePlayerKeys,
  onSelectPlayer,
  onClose,
  onRetry,
}: ClubDrawerProps) {
  const [tab, setTab] = useState<'fixtures' | 'squad'>('fixtures');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const upcoming = (profile?.fixtures || []).filter((f) => f.state !== 'post').slice(0, 6);
  const recent = (profile?.fixtures || [])
    .filter((f) => f.state === 'post')
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .slice(0, 8);

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={profile?.name || 'Club profile'}>
      <button
        type="button"
        aria-label="Close club drawer"
        onClick={onClose}
        className="fixed inset-0 bg-black/65 backdrop-blur-[2px] cursor-default"
      />

      <aside className="relative z-10 w-full max-w-md h-full bg-[#0E0E11] border-l border-white/[0.1] flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] shrink-0 space-y-3">
          <div className="flex items-start justify-between gap-3">
            {profile ? (
              <div className="flex items-center gap-3.5 min-w-0">
                <TeamBadge src={profile.logo} name={profile.name} size="lg" />
                <div className="min-w-0">
                  <h2 className="font-display text-2xl font-bold text-[#F5F5F7] truncate leading-tight">
                    {profile.name}
                  </h2>
                  <div className="text-[11px] font-mono text-zinc-400 truncate mt-0.5">
                    {profile.standingSummary || profile.leagueName}
                    {profile.recordSummary ? ` · ${profile.recordSummary}` : ''}
                  </div>
                  {profile.nickname && (
                    <div className="text-[10px] font-mono text-zinc-500 truncate mt-0.5">
                      {profile.nickname}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <span className="text-sm font-semibold text-zinc-300">Club profile</span>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] shrink-0 min-h-[38px] min-w-[38px] flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {profile && (profile.manager || profile.venue || profile.city || profile.founded) && (
            <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-[11px] pt-1">
              {profile.manager && (
                <div className="flex items-center gap-1.5 text-zinc-300 min-w-0">
                  <UserCheck className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  <span className="truncate">{profile.manager}</span>
                </div>
              )}
              {profile.founded && (
                <div className="flex items-center gap-1.5 text-zinc-300 min-w-0 font-mono tabular-nums">
                  <Shield className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  <span className="truncate">Est. {profile.founded}</span>
                </div>
              )}
              {(profile.venue || profile.city) && (
                <div className="col-span-2 flex items-center gap-1.5 text-zinc-400 min-w-0">
                  <MapPin className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  <span className="truncate">
                    {[profile.venue, profile.city].filter(Boolean).join(', ')}
                  </span>
                </div>
              )}
            </div>
          )}

          {profile?.summary && (
            <p className="text-xs text-zinc-400 leading-relaxed line-clamp-3">
              {profile.summary}
            </p>
          )}
        </div>

        {/* Sub Tabs */}
        <div className="px-5 pt-3 pb-2 border-b border-white/[0.06] shrink-0">
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setTab('fixtures')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-medium transition-colors ${
                tab === 'fixtures' ? 'bg-white text-[#0A0A0C]' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>Fixtures</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('squad')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-medium transition-colors ${
                tab === 'squad' ? 'bg-white text-[#0A0A0C]' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Squad {profile?.squad.length ? `(${profile.squad.length})` : ''}</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
          {loading && !profile ? (
            <div className="space-y-2.5 animate-pulse">
              {Array.from({ length: 10 }).map((_, i) => (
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
          ) : tab === 'fixtures' ? (
            <>
              {upcoming.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-[11px] font-mono font-semibold text-zinc-500">Upcoming</h3>
                  <div className="divide-y divide-white/[0.05]">
                    {upcoming.map((f) => (
                      <div key={f.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <TeamBadge src={f.opponentLogo} name={f.opponentName} size="xs" />
                          <div className="min-w-0">
                            <div className="font-medium text-[#F5F5F7] truncate">
                              {f.isHome ? 'vs' : '@'} {f.opponentName}
                            </div>
                            <div className="text-[10px] font-mono text-zinc-500">{formatShortDate(f.date)}</div>
                          </div>
                        </div>
                        <span className="font-mono text-xs text-zinc-300 tabular-nums shrink-0">
                          {f.state === 'in' ? f.statusShort : formatKickoffTime(f.date)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {recent.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-[11px] font-mono font-semibold text-zinc-500">Recent results</h3>
                  <div className="divide-y divide-white/[0.05]">
                    {recent.map((f) => {
                      const pip =
                        f.result === 'W'
                          ? 'bg-white text-[#0A0A0C]'
                          : f.result === 'D'
                            ? 'bg-zinc-700 text-zinc-200'
                            : 'bg-[#18181D] text-zinc-500 border border-white/15';
                      return (
                        <div key={f.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                          <div className="flex items-center gap-2.5 min-w-0">
                            {f.result && (
                              <span className={`w-5 h-5 rounded-full inline-flex items-center justify-center font-mono text-[10px] font-bold shrink-0 ${pip}`}>
                                {f.result}
                              </span>
                            )}
                            <TeamBadge src={f.opponentLogo} name={f.opponentName} size="xs" />
                            <div className="min-w-0">
                              <div className="font-medium text-zinc-200 truncate">
                                {f.isHome ? 'vs' : '@'} {f.opponentName}
                              </div>
                              <div className="text-[10px] font-mono text-zinc-500">{formatShortDate(f.date)}</div>
                            </div>
                          </div>
                          <span className="font-mono text-xs font-bold text-white tabular-nums shrink-0">
                            {f.homeScore}–{f.awayScore}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="space-y-5">
              {GROUPS.map((g) => {
                const list = (profile?.squad || []).filter((p) => p.positionGroup === g.id);
                if (list.length === 0) return null;
                return (
                  <div key={g.id} className="space-y-1.5">
                    <h3 className="text-[11px] font-mono font-semibold text-zinc-500">{g.label}</h3>
                    <div className="divide-y divide-white/[0.045]">
                      {list.map((p) => {
                        const key = p.id || normalizePlayerLookupKey(p.name);
                        const isUnavailable = Boolean(unavailablePlayerKeys?.has(key) || unavailablePlayerKeys?.has(normalizePlayerLookupKey(p.name)));
                        const photo = p.headshot || playerPhotos[p.name] || playerPhotos[normalizePlayerLookupKey(p.name)];
                        const rowInner = (
                          <>
                            <div className="flex items-center gap-2.5 min-w-0">
                              <PlayerAvatar src={photo} name={p.name} jersey={p.jersey} size="sm" variant="neutral" />
                              <div className="min-w-0 text-left">
                                <div className={`text-xs font-medium truncate ${isUnavailable ? 'text-zinc-300' : 'text-[#F5F5F7] group-hover:underline underline-offset-4'}`}>
                                  {p.name}
                                </div>
                                <div className="text-[10px] text-zinc-500 truncate">
                                  {p.position}{p.nationality ? ` · ${p.nationality}` : ''}{p.jersey ? ` · #${p.jersey}` : ''}
                                </div>
                              </div>
                            </div>
                            <span className="font-mono text-[11px] text-zinc-500 tabular-nums shrink-0">
                              {p.age ? `${p.age}y` : p.height || ''}
                            </span>
                          </>
                        );
                        if (onSelectPlayer && profile && !isUnavailable) {
                          return (
                            <button
                              key={p.id || p.name}
                              type="button"
                              onClick={() => onSelectPlayer({ ...p, headshot: photo }, profile.id, profile.name, profile.logo)}
                              className="w-full flex items-center justify-between gap-3 py-2 px-1 -mx-1 rounded-md hover:bg-white/[0.04] transition-colors group"
                            >
                              {rowInner}
                            </button>
                          );
                        }
                        return (
                          <div key={p.id || p.name} className="flex items-center justify-between gap-3 py-2 px-1 -mx-1">
                            {rowInner}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

