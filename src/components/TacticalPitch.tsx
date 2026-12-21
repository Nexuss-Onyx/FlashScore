import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Shield, Users, X } from 'lucide-react';
import { normalizePlayerLookupKey } from '../lib/football';
import type { MatchPlayer, MatchTeamRoster } from '../lib/types';
import { BallGlyph, CardGlyph, PlayerAvatar, TeamBadge } from './Icons';

interface TacticalPitchProps {
  home: MatchTeamRoster | null;
  away: MatchTeamRoster | null;
  playerPhotos?: Record<string, string>;
  unavailablePlayerKeys?: Set<string>;
  onSelectPlayer?: (player: MatchPlayer, teamId: string, clubName: string, clubLogo?: string) => void;
}

function getLastName(shortName: string, fullName: string): string {
  const base = shortName || fullName || '';
  const parts = base.split(/\s+/);
  const last = parts[parts.length - 1] || base;
  return last.length > 12 ? `${last.slice(0, 11)}.` : last;
}

function resolvePlayerPhoto(player: MatchPlayer, photos: Record<string, string>): string {
  return (
    player.headshot ||
    photos[player.name] ||
    photos[normalizePlayerLookupKey(player.name)] ||
    photos[player.shortName] ||
    photos[normalizePlayerLookupKey(player.shortName)] ||
    ''
  );
}

function isPlayerUnavailable(player: MatchPlayer, unavailable?: Set<string>): boolean {
  if (!unavailable || unavailable.size === 0) return false;
  return (
    unavailable.has(player.id) ||
    unavailable.has(normalizePlayerLookupKey(player.name))
  );
}

function PlayerStatBadges({ player }: { player: MatchPlayer }) {
  const { goals, assists, yellowCards, redCards } = player.stats;
  return (
    <span className="inline-flex items-center gap-0.5">
      {goals > 0 && (
        <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded-full bg-white text-[#0A0A0C] text-[9px] font-mono font-bold leading-none">
          <BallGlyph className="w-2.5 h-2.5" />
          {goals > 1 ? goals : ''}
        </span>
      )}
      {assists > 0 && (
        <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-zinc-700 text-white text-[8px] font-mono font-bold leading-none">
          A
        </span>
      )}
      {yellowCards > 0 && <CardGlyph color="yellow" className="w-2 h-2.5" />}
      {redCards > 0 && <CardGlyph color="red" className="w-2 h-2.5" />}
      {player.subbedOut && (
        <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-[#1C1C22] border border-white/15 text-zinc-400">
          <ArrowDownLeft className="w-2.5 h-2.5" />
        </span>
      )}
    </span>
  );
}

function RosterList({
  roster,
  isHome,
  selectedId,
  playerPhotos,
  unavailablePlayerKeys,
  onSelect,
}: {
  roster: MatchTeamRoster;
  isHome: boolean;
  selectedId: string | null;
  playerPhotos: Record<string, string>;
  unavailablePlayerKeys?: Set<string>;
  onSelect: (p: MatchPlayer, isHome: boolean) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <TeamBadge src={roster.logo} name={roster.name} size="sm" />
          <div className="min-w-0">
            <div className="font-semibold text-sm text-[#F5F5F7] truncate leading-tight">{roster.name}</div>
            {roster.manager && (
              <div className="text-[11px] text-zinc-500 truncate mt-0.5">{roster.manager}</div>
            )}
          </div>
        </div>
        {roster.formation && (
          <span className="font-mono text-xs text-zinc-400 tabular-nums shrink-0">{roster.formation}</span>
        )}
      </div>

      <div>
        <div className="text-[11px] text-zinc-500 font-medium mb-2 flex items-center gap-1.5">
          <Shield className="w-3 h-3" />
          <span>Starting XI</span>
        </div>
        <div className="divide-y divide-white/[0.05]">
          {roster.starters.map((p) => {
            const active = selectedId === p.id;
            const photo = resolvePlayerPhoto(p, playerPhotos);
            const unavail = isPlayerUnavailable(p, unavailablePlayerKeys);
            const inner = (
              <>
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="relative shrink-0">
                    <PlayerAvatar src={photo} name={p.name} jersey={p.jersey} isHome={isHome} size="sm" />
                    {photo && p.jersey && (
                      <span className="absolute -bottom-0.5 -right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#0A0A0C] border border-white/25 text-[8px] font-mono font-bold text-[#F5F5F7] inline-flex items-center justify-center leading-none tabular-nums">
                        {p.jersey}
                      </span>
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[#F5F5F7] truncate flex items-center gap-1.5">
                      <span className={`truncate ${unavail ? 'text-zinc-300' : 'group-hover:underline underline-offset-4'}`}>
                        {p.name}
                      </span>
                      {p.isCaptain && (
                        <span className="font-mono text-[9px] font-bold text-zinc-300 border border-white/25 rounded px-1 leading-[14px] shrink-0">
                          C
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500">{p.position}</div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <PlayerStatBadges player={p} />
                  {p.stats.shots > 0 && (
                    <span className="text-[10px] font-mono text-zinc-500 tabular-nums" title="Shots">
                      {p.stats.shots}sh
                    </span>
                  )}
                </div>
              </>
            );
            if (unavail) {
              return (
                <div key={p.id} className="w-full flex items-center justify-between gap-2 py-2 px-2 text-left rounded-md">
                  {inner}
                </div>
              );
            }
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelect({ ...p, headshot: photo || p.headshot }, isHome)}
                className={`w-full flex items-center justify-between gap-2 py-2 px-2 text-left transition-colors rounded-md group ${
                  active ? 'bg-white/[0.1]' : 'hover:bg-white/[0.04]'
                }`}
              >
                {inner}
              </button>
            );
          })}
        </div>
      </div>

      {roster.bench.length > 0 && (
        <div>
          <div className="text-[11px] text-zinc-500 font-medium mb-2 flex items-center gap-1.5">
            <Users className="w-3 h-3" />
            <span>Bench · {roster.bench.length}</span>
          </div>
          <div className="divide-y divide-white/[0.04]">
            {roster.bench.map((p) => {
              const active = selectedId === p.id;
              const photo = resolvePlayerPhoto(p, playerPhotos);
              const unavail = isPlayerUnavailable(p, unavailablePlayerKeys);
              const inner = (
                <>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <PlayerAvatar src={photo} name={p.name} jersey={p.jersey} size="xs" variant="neutral" />
                    <span className={`text-xs truncate ${unavail ? 'text-zinc-400' : 'text-zinc-200 group-hover:underline underline-offset-4'}`}>
                      {p.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {p.jersey && (
                      <span className="font-mono text-[10px] text-zinc-500 tabular-nums">#{p.jersey}</span>
                    )}
                    {p.subbedIn && (
                      <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-white/10 text-white" title="Subbed on">
                        <ArrowUpRight className="w-2.5 h-2.5" />
                      </span>
                    )}
                    <PlayerStatBadges player={p} />
                  </div>
                </>
              );
              if (unavail) {
                return (
                  <div key={p.id} className="w-full flex items-center justify-between gap-2 py-1.5 px-2 text-left rounded-md">
                    {inner}
                  </div>
                );
              }
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelect({ ...p, headshot: photo || p.headshot }, isHome)}
                  className={`w-full flex items-center justify-between gap-2 py-1.5 px-2 text-left transition-colors rounded-md group ${
                    active ? 'bg-white/[0.1]' : 'hover:bg-white/[0.04]'
                  }`}
                >
                  {inner}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function TacticalPitch({
  home,
  away,
  playerPhotos = {},
  unavailablePlayerKeys,
  onSelectPlayer,
}: TacticalPitchProps) {
  const [selected, setSelected] = useState<{ player: MatchPlayer; isHome: boolean; teamAbbr: string } | null>(null);

  if (!home && !away) {
    return (
      <div className="py-16 text-center space-y-2">
        <Users className="w-7 h-7 text-zinc-600 mx-auto" />
        <p className="text-sm text-zinc-300 font-medium">Lineups not announced</p>
        <p className="text-xs text-zinc-500">Confirmed XI &amp; formations appear ~60 min before kickoff.</p>
      </div>
    );
  }

  const handleSelect = (player: MatchPlayer, isHome: boolean) => {
    const roster = isHome ? home : away;
    if (isPlayerUnavailable(player, unavailablePlayerKeys)) return;
    if (onSelectPlayer && roster) {
      const photo = resolvePlayerPhoto(player, playerPhotos);
      onSelectPlayer(
        { ...player, headshot: photo || player.headshot },
        roster.teamId,
        roster.name,
        roster.logo
      );
      return;
    }
    setSelected({ player, isHome, teamAbbr: roster?.abbreviation || '' });
  };

  const renderPitchNode = (p: MatchPlayer, isHome: boolean, vertical: boolean) => {
    const px = p.pitchX ?? 50;
    const py = p.pitchY ?? 50;

    let leftPct = 50;
    let topPct = 50;

    if (!vertical) {
      const depthNorm = (89 - py) / (89 - 17); // 0=GK, 1=ST
      if (isHome) {
        leftPct = 5.5 + depthNorm * 37.5;
        topPct = 10 + (px / 100) * 80;
      } else {
        leftPct = 94.5 - depthNorm * 37.5;
        topPct = 90 - (px / 100) * 80;
      }
    } else {
      const depthNorm = (89 - py) / (89 - 17);
      if (isHome) {
        leftPct = 10 + (px / 100) * 80;
        topPct = 5 + depthNorm * 38.5;
      } else {
        leftPct = 90 - (px / 100) * 80;
        topPct = 95 - depthNorm * 38.5;
      }
    }

    const isActive = selected?.player.id === p.id;
    const photo = resolvePlayerPhoto(p, playerPhotos);
    const unavail = isPlayerUnavailable(p, unavailablePlayerKeys);
    const hasEvent = p.stats.goals > 0 || p.stats.assists > 0 || p.stats.yellowCards > 0 || p.stats.redCards > 0 || p.subbedOut;

    const nodeInner = (
      <>
        <span className="relative">
          <PlayerAvatar
            src={photo}
            name={p.name}
            jersey={p.jersey}
            isHome={isHome}
            size="md"
            className={`transition-transform duration-150 shadow-[0_2px_12px_rgba(0,0,0,0.6)] ${
              isActive
                ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#0E0E11]'
                : !unavail
                  ? 'group-hover:scale-110'
                  : ''
            }`}
          />

          {photo && p.jersey && (
            <span
              className={`absolute -bottom-1 -right-1 min-w-[16px] h-[16px] px-0.5 rounded-full text-[9px] font-mono font-bold inline-flex items-center justify-center leading-none tabular-nums shadow ${
                isHome
                  ? 'bg-[#F5F5F7] text-[#0A0A0C]'
                  : 'bg-[#141418] text-[#F5F5F7] border border-white/70'
              }`}
            >
              {p.jersey}
            </span>
          )}

          {p.isCaptain && (
            <span className="absolute -top-1 -left-1.5 w-[14px] h-[14px] rounded-full bg-white text-[#0A0A0C] text-[8px] font-mono font-bold inline-flex items-center justify-center leading-none shadow pointer-events-none">
              C
            </span>
          )}

          {hasEvent && (
            <span className="absolute -top-1.5 -right-2 flex items-center gap-0.5 pointer-events-none">
              {p.stats.goals > 0 && (
                <span className="w-3.5 h-3.5 rounded-full bg-white text-[#0A0A0C] inline-flex items-center justify-center shadow">
                  <BallGlyph className="w-2.5 h-2.5" />
                </span>
              )}
              {p.stats.yellowCards > 0 && <CardGlyph color="yellow" className="w-2 h-3 shadow" />}
              {p.stats.redCards > 0 && <CardGlyph color="red" className="w-2 h-3 shadow" />}
              {p.subbedOut && (
                <span className="w-3.5 h-3.5 rounded-full bg-[#1C1C22] border border-white/30 text-zinc-300 inline-flex items-center justify-center">
                  <ArrowDownLeft className="w-2 h-2" />
                </span>
              )}
            </span>
          )}
        </span>

        <span
          className={`px-1.5 py-0.5 rounded bg-[#0A0A0C]/85 text-[10px] leading-none font-medium text-[#F5F5F7] whitespace-nowrap backdrop-blur-[2px] border border-white/[0.06] ${
            isActive ? 'border-white/40' : ''
          }`}
        >
          {getLastName(p.shortName, p.name)}
        </span>
      </>
    );

    if (unavail) {
      return (
        <div
          key={`${isHome ? 'h' : 'a'}-${p.id}`}
          style={{ left: `${leftPct}%`, top: `${topPct}%` }}
          className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-1 z-10 cursor-default"
        >
          {nodeInner}
        </div>
      );
    }

    return (
      <button
        key={`${isHome ? 'h' : 'a'}-${p.id}`}
        type="button"
        onClick={() => handleSelect({ ...p, headshot: photo || p.headshot }, isHome)}
        style={{ left: `${leftPct}%`, top: `${topPct}%` }}
        aria-label={`${p.name} #${p.jersey}`}
        className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-1 group focus:outline-none z-10"
      >
        {nodeInner}
      </button>
    );
  };

  return (
    <div className="space-y-6">
      {/* Formation Header Strip */}
      <div className="flex items-center justify-between gap-4 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-3 h-3 rounded-full bg-[#F5F5F7] shrink-0" aria-hidden="true" />
          <span className="font-semibold text-[#F5F5F7] truncate">{home?.abbreviation}</span>
          {home?.formation && (
            <span className="font-mono text-zinc-400 tabular-nums">{home.formation}</span>
          )}
        </div>
        <div className="flex items-center gap-2 min-w-0">
          {away?.formation && (
            <span className="font-mono text-zinc-400 tabular-nums">{away.formation}</span>
          )}
          <span className="font-semibold text-[#F5F5F7] truncate">{away?.abbreviation}</span>
          <span className="w-3 h-3 rounded-full bg-[#141418] border-[1.75px] border-white/80 shrink-0" aria-hidden="true" />
        </div>
      </div>

      {/* Desktop Horizontal Full Tactical Pitch */}
      <div className="hidden sm:block relative w-full max-w-[760px] mx-auto aspect-[105/58] rounded-xl border border-white/[0.1] pitch-surface overflow-hidden">
        <svg viewBox="0 0 1050 640" className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true">
          <rect x="24" y="24" width="1002" height="592" stroke="rgba(255,255,255,0.14)" strokeWidth="2" fill="none" />
          <line x1="525" y1="24" x2="525" y2="616" stroke="rgba(255,255,255,0.14)" strokeWidth="2" />
          <circle cx="525" cy="320" r="78" stroke="rgba(255,255,255,0.14)" strokeWidth="2" fill="none" />
          <circle cx="525" cy="320" r="4" fill="rgba(255,255,255,0.28)" />
          <rect x="24" y="138" width="148" height="364" stroke="rgba(255,255,255,0.14)" strokeWidth="2" fill="none" />
          <rect x="24" y="226" width="52" height="188" stroke="rgba(255,255,255,0.14)" strokeWidth="2" fill="none" />
          <circle cx="122" cy="320" r="3" fill="rgba(255,255,255,0.24)" />
          <path d="M172 252 A72 72 0 0 1 172 388" stroke="rgba(255,255,255,0.14)" strokeWidth="2" fill="none" />
          <rect x="878" y="138" width="148" height="364" stroke="rgba(255,255,255,0.14)" strokeWidth="2" fill="none" />
          <rect x="974" y="226" width="52" height="188" stroke="rgba(255,255,255,0.14)" strokeWidth="2" fill="none" />
          <circle cx="928" cy="320" r="3" fill="rgba(255,255,255,0.24)" />
          <path d="M878 252 A72 72 0 0 0 878 388" stroke="rgba(255,255,255,0.14)" strokeWidth="2" fill="none" />
          <rect x="14" y="280" width="10" height="80" stroke="rgba(255,255,255,0.25)" strokeWidth="1.5" fill="none" />
          <rect x="1026" y="280" width="10" height="80" stroke="rgba(255,255,255,0.25)" strokeWidth="1.5" fill="none" />
        </svg>

        {home?.starters.map((p) => renderPitchNode(p, true, false))}
        {away?.starters.map((p) => renderPitchNode(p, false, false))}
      </div>

      {/* Mobile Vertical Tactical Pitch */}
      <div className="sm:hidden relative w-full aspect-[68/112] rounded-xl border border-white/[0.1] pitch-surface overflow-hidden">
        <svg viewBox="0 0 640 1020" className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true">
          <rect x="20" y="20" width="600" height="980" stroke="rgba(255,255,255,0.14)" strokeWidth="2" fill="none" />
          <line x1="20" y1="510" x2="620" y2="510" stroke="rgba(255,255,255,0.14)" strokeWidth="2" />
          <circle cx="320" cy="510" r="72" stroke="rgba(255,255,255,0.14)" strokeWidth="2" fill="none" />
          <circle cx="320" cy="510" r="4" fill="rgba(255,255,255,0.28)" />
          <rect x="145" y="20" width="350" height="140" stroke="rgba(255,255,255,0.14)" strokeWidth="2" fill="none" />
          <rect x="230" y="20" width="180" height="50" stroke="rgba(255,255,255,0.14)" strokeWidth="2" fill="none" />
          <rect x="145" y="860" width="350" height="140" stroke="rgba(255,255,255,0.14)" strokeWidth="2" fill="none" />
          <rect x="230" y="950" width="180" height="50" stroke="rgba(255,255,255,0.14)" strokeWidth="2" fill="none" />
        </svg>

        {home?.starters.map((p) => renderPitchNode(p, true, true))}
        {away?.starters.map((p) => renderPitchNode(p, false, true))}
      </div>

      {/* Fallback Inline Match Card if no PlayerDrawer callback is wired */}
      {selected && !onSelectPlayer && (
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 rounded-lg bg-[#16161B] border border-white/[0.12]">
          <div className="flex items-center gap-3 min-w-0">
            <PlayerAvatar
              src={resolvePlayerPhoto(selected.player, playerPhotos)}
              name={selected.player.name}
              jersey={selected.player.jersey}
              isHome={selected.isHome}
              size="md"
            />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#F5F5F7] truncate">{selected.player.name}</div>
              <div className="text-xs text-zinc-400 font-mono">
                {selected.teamAbbr} · {selected.player.positionFull || selected.player.position}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4 font-mono tabular-nums text-xs">
            <div className="text-center">
              <div className="text-sm font-semibold text-[#F5F5F7]">{selected.player.stats.goals}</div>
              <div className="text-[10px] text-zinc-500">G</div>
            </div>
            <div className="text-center">
              <div className="text-sm font-semibold text-[#F5F5F7]">{selected.player.stats.assists}</div>
              <div className="text-[10px] text-zinc-500">A</div>
            </div>
            <div className="text-center">
              <div className="text-sm font-semibold text-[#F5F5F7]">
                {selected.player.stats.shotsOnTarget}/{selected.player.stats.shots}
              </div>
              <div className="text-[10px] text-zinc-500">SOT/SH</div>
            </div>
            <div className="text-center">
              <div className="text-sm font-semibold text-[#F5F5F7]">{selected.player.stats.foulsCommitted}</div>
              <div className="text-[10px] text-zinc-500">FLS</div>
            </div>
            <button
              type="button"
              onClick={() => setSelected(null)}
              aria-label="Close player stats"
              className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.08]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Side-by-side Starting XI & Bench Lists */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
        {home && (
          <RosterList
            roster={home}
            isHome={true}
            selectedId={selected?.player.id ?? null}
            playerPhotos={playerPhotos}
            unavailablePlayerKeys={unavailablePlayerKeys}
            onSelect={handleSelect}
          />
        )}
        {away && (
          <RosterList
            roster={away}
            isHome={false}
            selectedId={selected?.player.id ?? null}
            playerPhotos={playerPhotos}
            unavailablePlayerKeys={unavailablePlayerKeys}
            onSelect={handleSelect}
          />
        )}
      </div>
    </div>
  );
}

