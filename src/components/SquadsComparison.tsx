import { Users } from 'lucide-react';
import { normalizePlayerLookupKey } from '../lib/football';
import type { SquadPlayer, TeamProfilePayload, TeamRef } from '../lib/types';
import { PlayerAvatar, TeamBadge } from './Icons';

interface SquadsComparisonProps {
  home: TeamRef;
  away: TeamRef;
  homeProfile: TeamProfilePayload | null;
  awayProfile: TeamProfilePayload | null;
  loading: boolean;
  playerPhotos?: Record<string, string>;
  unavailablePlayerKeys?: Set<string>;
  unavailableTeamIds?: Set<string>;
  onSelectClub: (teamId: string) => void;
  onSelectPlayer?: (player: SquadPlayer, teamId: string, clubName: string, clubLogo?: string) => void;
}

const GROUPS: Array<{ id: SquadPlayer['positionGroup']; label: string }> = [
  { id: 'GK', label: 'Goalkeepers' },
  { id: 'DEF', label: 'Defenders' },
  { id: 'MID', label: 'Midfielders' },
  { id: 'FWD', label: 'Forwards' },
];

function SquadColumn({
  team,
  profile,
  isHome,
  playerPhotos,
  unavailablePlayerKeys,
  clubUnavailable,
  onSelectClub,
  onSelectPlayer,
}: {
  team: TeamRef;
  profile: TeamProfilePayload | null;
  isHome: boolean;
  playerPhotos: Record<string, string>;
  unavailablePlayerKeys?: Set<string>;
  clubUnavailable: boolean;
  onSelectClub: (teamId: string) => void;
  onSelectPlayer?: (player: SquadPlayer, teamId: string, clubName: string, clubLogo?: string) => void;
}) {
  const players = profile?.squad || [];

  const headerInner = (
    <>
      <div className="flex items-center gap-2.5 min-w-0">
        <TeamBadge src={team.logo} name={team.name} size="sm" />
        <div className="min-w-0">
          <div className={`text-sm font-semibold text-[#F5F5F7] truncate ${clubUnavailable ? '' : 'group-hover:underline underline-offset-4'}`}>
            {team.shortName}
          </div>
          {profile?.standingSummary && (
            <div className="text-[10px] font-mono text-zinc-500 truncate">{profile.standingSummary}</div>
          )}
        </div>
      </div>
      <span className="font-mono text-[11px] text-zinc-500 tabular-nums shrink-0">{players.length}</span>
    </>
  );

  return (
    <div className="space-y-4">
      {clubUnavailable || !team.id ? (
        <div className="w-full flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5 text-left">
          {headerInner}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onSelectClub(team.id)}
          className="w-full flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5 group text-left"
        >
          {headerInner}
        </button>
      )}

      {players.length === 0 ? (
        <div className="py-8 text-center text-xs text-zinc-500">Squad unavailable.</div>
      ) : (
        <div className="space-y-4">
          {GROUPS.map((g) => {
            const list = players.filter((p) => p.positionGroup === g.id);
            if (list.length === 0) return null;
            return (
              <div key={g.id} className="space-y-1">
                <div className="text-[10px] font-mono font-semibold text-zinc-500 tracking-wide">
                  {g.label}
                </div>
                <div className="divide-y divide-white/[0.045]">
                  {list.map((p) => {
                    const photo = p.headshot || playerPhotos[p.name] || playerPhotos[normalizePlayerLookupKey(p.name)];
                    const key = p.id || normalizePlayerLookupKey(p.name);
                    const unavail = Boolean(unavailablePlayerKeys?.has(key) || unavailablePlayerKeys?.has(normalizePlayerLookupKey(p.name)));
                    const inner = (
                      <>
                        <div className="flex items-center gap-2.5 min-w-0">
                          <PlayerAvatar src={photo} name={p.name} jersey={p.jersey} isHome={isHome} size="sm" />
                          <div className="min-w-0 text-left">
                            <div className={`text-xs font-medium truncate ${unavail ? 'text-zinc-300' : 'text-zinc-200 group-hover:underline underline-offset-4'}`}>
                              {p.name}
                            </div>
                            <div className="text-[10px] text-zinc-500 truncate">
                              {p.position}{p.jersey ? ` · #${p.jersey}` : ''}
                            </div>
                          </div>
                        </div>
                        <span className="font-mono text-[10px] text-zinc-500 tabular-nums shrink-0">
                          {p.age ? `${p.age}y` : p.position}
                        </span>
                      </>
                    );

                    if (onSelectPlayer && !unavail) {
                      return (
                        <button
                          key={p.id || p.name}
                          type="button"
                          onClick={() => onSelectPlayer({ ...p, headshot: photo }, team.id, team.name, team.logo)}
                          className="w-full flex items-center justify-between gap-2 py-1.5 px-1 -mx-1 rounded-md hover:bg-white/[0.04] transition-colors group"
                        >
                          {inner}
                        </button>
                      );
                    }

                    return (
                      <div key={p.id || p.name} className="flex items-center justify-between gap-2 py-1.5 px-1 -mx-1">
                        {inner}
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
  );
}

export function SquadsComparison({
  home,
  away,
  homeProfile,
  awayProfile,
  loading,
  playerPhotos = {},
  unavailablePlayerKeys,
  unavailableTeamIds,
  onSelectClub,
  onSelectPlayer,
}: SquadsComparisonProps) {
  if (loading && !homeProfile && !awayProfile) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 py-2 animate-pulse" aria-label="Loading squads">
        {Array.from({ length: 2 }).map((_, c) => (
          <div key={c} className="space-y-2.5">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-8 rounded-md bg-white/[0.04]" />
            ))}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2 text-xs text-zinc-400 px-3 py-2.5 rounded-lg bg-[#111114] border border-white/[0.07]">
        <Users className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
        <span>Active season squads — confirmed Starting XI &amp; formations post ~60 min before kickoff.</span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <SquadColumn
          team={home}
          profile={homeProfile}
          isHome={true}
          playerPhotos={playerPhotos}
          unavailablePlayerKeys={unavailablePlayerKeys}
          clubUnavailable={Boolean(unavailableTeamIds?.has(home.id))}
          onSelectClub={onSelectClub}
          onSelectPlayer={onSelectPlayer}
        />
        <SquadColumn
          team={away}
          profile={awayProfile}
          isHome={false}
          playerPhotos={playerPhotos}
          unavailablePlayerKeys={unavailablePlayerKeys}
          clubUnavailable={Boolean(unavailableTeamIds?.has(away.id))}
          onSelectClub={onSelectClub}
          onSelectPlayer={onSelectPlayer}
        />
      </div>
    </div>
  );
}

