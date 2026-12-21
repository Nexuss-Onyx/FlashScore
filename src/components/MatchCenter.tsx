import { lazy, Suspense } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Film,
  History,
  MapPin,
  Radio,
  Sparkles,
  Star,
  Table2,
  Tv,
  Users,
} from 'lucide-react';
import {
  formatKickoffTime,
  formatShortDate,
  getAvailableMatchTabs,
  hasConfirmedLineups,
} from '../lib/football';
import type {
  GoalHighlightMoment,
  MatchDetailPayload,
  MatchPlayer,
  MatchTab,
  MatchVideoClip,
  MatchVideosCricifyContext,
  SquadPlayer,
  StandingsResponse,
  TeamLeader,
  TeamProfilePayload,
  TeamRef,
} from '../lib/types';
import { CommentaryFeed } from './CommentaryFeed';
import { FormAndH2H } from './FormAndH2H';
import { BallGlyph, TeamBadge } from './Icons';
import { MatchLiveTab } from './MatchLiveTab';
import { MatchStatsPanel } from './MatchStatsPanel';
import { PreMatchPreview } from './PreMatchPreview';
import { SquadsComparison } from './SquadsComparison';

const MatchVideosPanel = lazy(() =>
  import('./MatchVideosPanel').then((m) => ({ default: m.MatchVideosPanel }))
);
const StandingsTable = lazy(() =>
  import('./StandingsTable').then((m) => ({ default: m.StandingsTable }))
);
const TacticalPitch = lazy(() =>
  import('./TacticalPitch').then((m) => ({ default: m.TacticalPitch }))
);

function TabFallback() {
  return (
    <div className="space-y-3 py-2" aria-label="Loading section">
      <div className="h-32 rounded-xl skeleton-shimmer" />
      <div className="h-24 rounded-xl skeleton-shimmer" />
    </div>
  );
}

export type { MatchTab };

interface MatchCenterProps {
  detail: MatchDetailPayload | null;
  loading: boolean;
  error: string | null;
  isStreaming: boolean;
  standings: StandingsResponse | null;
  standingsLoading: boolean;
  standingsError: string | null;
  homeProfile: TeamProfilePayload | null;
  awayProfile: TeamProfilePayload | null;
  squadsLoading: boolean;
  playerPhotos?: Record<string, string>;
  unavailablePlayerKeys?: Set<string>;
  unavailableTeamIds?: Set<string>;
  isPinned: boolean;
  onTogglePin: () => void;
  onRefresh: () => void;
  onRetryStandings: () => void;
  onSelectClub: (teamId: string) => void;
  onSelectMatchPlayer?: (player: MatchPlayer, teamId: string, clubName: string, clubLogo?: string) => void;
  onSelectSquadPlayer?: (player: SquadPlayer, teamId: string, clubName: string, clubLogo?: string) => void;
  onSelectLeaderPlayer?: (leader: TeamLeader, team: TeamRef, headshot?: string) => void;
  onBack?: () => void;
  activeTab: MatchTab;
  onTabChange: (tab: MatchTab) => void;
  matchVideos?: MatchVideoClip[];
  matchGoalHighlights?: GoalHighlightMoment[];
  matchCricifyContext?: MatchVideosCricifyContext | null;
  matchVideosLoading?: boolean;
  onRefreshVideos?: () => void;
}

const TAB_META: Record<MatchTab, { label: string; icon: typeof Radio }> = {
  preview: { label: 'Preview', icon: Sparkles },
  feed: { label: 'Feed', icon: Radio },
  live: { label: 'Live', icon: Tv },
  videos: { label: 'Videos', icon: Film },
  lineups: { label: 'Lineups', icon: Users },
  squads: { label: 'Squads', icon: Users },
  stats: { label: 'Stats', icon: BarChart3 },
  table: { label: 'Table', icon: Table2 },
  form: { label: 'Form', icon: History },
  h2h: { label: 'H2H', icon: History },
};

export function MatchCenter({
  detail,
  loading,
  error,
  isStreaming,
  standings,
  standingsLoading,
  standingsError,
  homeProfile,
  awayProfile,
  squadsLoading,
  playerPhotos = {},
  unavailablePlayerKeys,
  unavailableTeamIds,
  isPinned,
  onTogglePin,
  onRefresh,
  onRetryStandings,
  onSelectClub,
  onSelectMatchPlayer,
  onSelectSquadPlayer,
  onSelectLeaderPlayer,
  onBack,
  activeTab,
  onTabChange,
  matchVideos = [],
  matchGoalHighlights = [],
  matchCricifyContext = null,
  matchVideosLoading = false,
  onRefreshVideos,
}: MatchCenterProps) {
  if (loading && !detail) {
    return (
      <div className="p-6 space-y-6 animate-pulse" aria-label="Loading match center">
        <div className="h-44 rounded-xl bg-white/[0.04]" />
        <div className="h-10 rounded-lg bg-white/[0.04]" />
        <div className="space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-12 rounded-lg bg-white/[0.03]" />
          ))}
        </div>
      </div>
    );
  }

  if (error && !detail) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-3">
        <p className="text-sm font-medium text-zinc-200">{error}</p>
        <button
          type="button"
          onClick={onRefresh}
          className="px-4 py-2 rounded-lg bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200 transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-2">
        <Radio className="w-8 h-8 text-zinc-700" />
        <p className="text-sm font-medium text-zinc-300">Select a match</p>
        <p className="text-xs text-zinc-500">Live commentary, previews, lineups &amp; standings.</p>
      </div>
    );
  }

  const isLive = detail.state === 'in';
  const isPre = detail.state === 'pre';
  const confirmedLineups = hasConfirmedLineups(detail);
  const availableTabs = getAvailableMatchTabs(detail.state, confirmedLineups);
  const effectiveTab: MatchTab = availableTabs.includes(activeTab) ? activeTab : availableTabs[0];
  const mergedVideoCount = matchVideos.length > 0 ? matchVideos.length : (detail.videos?.length ?? 0);

  const homeGoals = detail.keyEvents.filter(
    (k) => (k.kind === 'goal' || k.kind === 'penalty' || k.kind === 'own-goal') && k.isHomeTeam === true
  );
  const awayGoals = detail.keyEvents.filter(
    (k) => (k.kind === 'goal' || k.kind === 'penalty' || k.kind === 'own-goal') && k.isHomeTeam === false
  );

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex-1 overflow-y-auto min-h-0">
        {/* Hero Scoreboard */}
        <div className="chrome-surface border-b border-white/[0.08] px-4 sm:px-6 pt-3 pb-3.5">
          {/* Top Utility Row */}
          <div className="flex items-center justify-between gap-3 mb-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  aria-label="Back to scores"
                  className="lg:hidden -ml-1.5 p-2 rounded-lg text-zinc-300 hover:text-white hover:bg-white/[0.08] min-h-[40px] min-w-[40px] flex items-center justify-center"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              )}
              <span className="text-xs font-medium text-zinc-400 truncate">
                {detail.leagueName}
                {detail.venue ? (
                  <>
                    <span className="mx-1.5 text-zinc-600">·</span>
                    <span className="hidden sm:inline text-zinc-500">{detail.venue}</span>
                  </>
                ) : null}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onTogglePin}
                aria-label={isPinned ? 'Unpin match' : 'Pin match'}
                className={`p-1.5 rounded-lg transition-colors min-h-[34px] min-w-[34px] flex items-center justify-center ${
                  isPinned ? 'text-white bg-white/[0.08]' : 'text-zinc-400 hover:text-white hover:bg-white/[0.07]'
                }`}
              >
                <Star className="w-4 h-4" fill={isPinned ? 'currentColor' : 'none'} />
              </button>
            </div>
          </div>

          {/* Main Score Grid */}
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-6">
            {/* Home Team (clickable to open Club Drawer when available) */}
            {detail.home.id && !unavailableTeamIds?.has(detail.home.id) ? (
              <button
                type="button"
                onClick={() => onSelectClub(detail.home.id)}
                className="flex flex-col items-center text-center gap-1.5 min-w-0 group"
                aria-label={`Open ${detail.home.name} club profile`}
              >
                <TeamBadge src={detail.home.logo} name={detail.home.name} size="lg" className="group-hover:scale-105 transition-transform" />
                <div className="min-w-0 w-full">
                  <h1 className="font-display text-lg sm:text-xl font-bold text-[#F5F5F7] tracking-tight leading-tight truncate group-hover:underline underline-offset-4">
                    {detail.home.shortName}
                  </h1>
                  {detail.rosters.home?.formation ? (
                    <div className="font-mono text-[10px] text-zinc-500 mt-0.5 tabular-nums">
                      {detail.rosters.home.formation}
                    </div>
                  ) : detail.records.home ? (
                    <div className="font-mono text-[10px] text-zinc-500 mt-0.5 tabular-nums">
                      {detail.records.home}
                    </div>
                  ) : null}
                </div>
              </button>
            ) : (
              <div className="flex flex-col items-center text-center gap-1.5 min-w-0">
                <TeamBadge src={detail.home.logo} name={detail.home.name} size="lg" />
                <div className="min-w-0 w-full">
                  <h1 className="font-display text-lg sm:text-xl font-bold text-[#F5F5F7] tracking-tight leading-tight truncate">
                    {detail.home.shortName}
                  </h1>
                  {detail.rosters.home?.formation ? (
                    <div className="font-mono text-[10px] text-zinc-500 mt-0.5 tabular-nums">
                      {detail.rosters.home.formation}
                    </div>
                  ) : detail.records.home ? (
                    <div className="font-mono text-[10px] text-zinc-500 mt-0.5 tabular-nums">
                      {detail.records.home}
                    </div>
                  ) : null}
                </div>
              </div>
            )}

            {/* Score / Time Center */}
            <div className="flex flex-col items-center justify-center min-w-[92px] sm:min-w-[124px]">
              {isPre ? (
                <div className="text-center">
                  <div className="font-display text-4xl font-bold text-[#F5F5F7] tabular-nums tracking-tight leading-none">
                    {formatKickoffTime(detail.date)}
                  </div>
                  <div className="mt-1.5 flex items-center justify-center gap-2">
                    <span className="text-[11px] font-mono text-zinc-500">
                      {formatShortDate(detail.date)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="text-center">
                  <div className="font-display text-4xl sm:text-5xl font-bold text-[#F5F5F7] tabular-nums tracking-tight leading-none flex items-center justify-center gap-2">
                    <span>{detail.home.score}</span>
                    <span className="text-zinc-600 text-2xl sm:text-3xl">–</span>
                    <span>{detail.away.score}</span>
                  </div>
                  <div className="mt-1.5 inline-flex items-center gap-2 font-mono text-[11px] tabular-nums">
                    <span className="inline-flex items-center gap-1.5">
                      {isLive && (
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-live-dot" aria-hidden="true" />
                      )}
                      <span className={isLive ? 'text-white font-semibold' : 'text-zinc-400'}>
                        {detail.statusShort || detail.clock || detail.statusDetail}
                      </span>
                    </span>
                    {isLive && (
                      <button
                        type="button"
                        onClick={() => onTabChange('live')}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-semibold transition-colors ${
                          effectiveTab === 'live'
                            ? 'bg-white text-[#0A0A0C]'
                            : 'bg-white/[0.1] text-white hover:bg-white/[0.2]'
                        }`}
                      >
                        <Tv className="w-2.5 h-2.5" />
                        <span>Live TV</span>
                      </button>
                    )}
                    {mergedVideoCount > 0 && (
                      <button
                        type="button"
                        onClick={() => onTabChange('videos')}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-semibold transition-colors ${
                          effectiveTab === 'videos'
                            ? 'bg-white text-[#0A0A0C]'
                            : 'bg-white/[0.1] text-white hover:bg-white/[0.2]'
                        }`}
                      >
                        <Film className="w-2.5 h-2.5" />
                        <span>{mergedVideoCount}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Away Team (clickable to open Club Drawer when available) */}
            {detail.away.id && !unavailableTeamIds?.has(detail.away.id) ? (
              <button
                type="button"
                onClick={() => onSelectClub(detail.away.id)}
                className="flex flex-col items-center text-center gap-1.5 min-w-0 group"
                aria-label={`Open ${detail.away.name} club profile`}
              >
                <TeamBadge src={detail.away.logo} name={detail.away.name} size="lg" className="group-hover:scale-105 transition-transform" />
                <div className="min-w-0 w-full">
                  <div className="font-display text-lg sm:text-xl font-bold text-[#F5F5F7] tracking-tight leading-tight truncate group-hover:underline underline-offset-4">
                    {detail.away.shortName}
                  </div>
                  {detail.rosters.away?.formation ? (
                    <div className="font-mono text-[10px] text-zinc-500 mt-0.5 tabular-nums">
                      {detail.rosters.away.formation}
                    </div>
                  ) : detail.records.away ? (
                    <div className="font-mono text-[10px] text-zinc-500 mt-0.5 tabular-nums">
                      {detail.records.away}
                    </div>
                  ) : null}
                </div>
              </button>
            ) : (
              <div className="flex flex-col items-center text-center gap-1.5 min-w-0">
                <TeamBadge src={detail.away.logo} name={detail.away.name} size="lg" />
                <div className="min-w-0 w-full">
                  <div className="font-display text-lg sm:text-xl font-bold text-[#F5F5F7] tracking-tight leading-tight truncate">
                    {detail.away.shortName}
                  </div>
                  {detail.rosters.away?.formation ? (
                    <div className="font-mono text-[10px] text-zinc-500 mt-0.5 tabular-nums">
                      {detail.rosters.away.formation}
                    </div>
                  ) : detail.records.away ? (
                    <div className="font-mono text-[10px] text-zinc-500 mt-0.5 tabular-nums">
                      {detail.records.away}
                    </div>
                  ) : null}
                </div>
              </div>
            )}
          </div>

          {/* Goalscorers Micro Strip */}
          {(homeGoals.length > 0 || awayGoals.length > 0) && (
            <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-4 mt-3.5 pt-3 border-t border-white/[0.06] text-[11px] text-zinc-400">
              <div className="space-y-0.5 text-right min-w-0">
                {homeGoals.map((g) => (
                  <div key={g.id} className="inline-flex items-center justify-end gap-1.5 w-full truncate">
                    <span className="truncate">{g.playerName || g.shortText}</span>
                    <span className="font-mono text-zinc-500 tabular-nums shrink-0">{g.minute}</span>
                  </div>
                ))}
              </div>
              <BallGlyph className="w-3.5 h-3.5 text-zinc-600 mt-0.5 shrink-0" />
              <div className="space-y-0.5 text-left min-w-0">
                {awayGoals.map((g) => (
                  <div key={g.id} className="inline-flex items-center justify-start gap-1.5 w-full truncate">
                    <span className="font-mono text-zinc-500 tabular-nums shrink-0">{g.minute}</span>
                    <span className="truncate">{g.playerName || g.shortText}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Venue & Broadcast Footnote */}
          {(detail.city || detail.broadcasts.length > 0) && (
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 mt-2.5 text-[11px] text-zinc-500">
              {detail.city && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3 h-3" />
                  {detail.city}
                  {detail.country ? `, ${detail.country}` : ''}
                </span>
              )}
              {detail.broadcasts.length > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Tv className="w-3 h-3" />
                  {detail.broadcasts.slice(0, 2).join(' · ')}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Dynamic Context-Aware Tabs */}
        <div
          className="sticky top-0 z-20 bg-[#0A0A0C]/95 backdrop-blur-md border-b border-white/[0.08] px-3 sm:px-6"
          role="tablist"
          aria-label="Match sections"
        >
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {availableTabs.map((tabId) => {
              const meta = TAB_META[tabId];
              const Icon = meta.icon;
              const active = effectiveTab === tabId;
              return (
                <button
                  key={tabId}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onTabChange(tabId)}
                  className={`relative flex items-center gap-1.5 px-3.5 py-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[44px] ${
                    active ? 'text-[#F5F5F7]' : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{meta.label}</span>
                  {tabId === 'live' && (
                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-live-dot" aria-hidden="true" />
                  )}
                  {tabId === 'videos' && mergedVideoCount > 0 && (
                    <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
                      {mergedVideoCount}
                    </span>
                  )}
                  {active && (
                    <span className="absolute bottom-0 left-3 right-3 h-[2px] bg-[#F5F5F7] rounded-full" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Tab Body */}
        <div className="px-4 sm:px-6 py-4 pb-24 lg:pb-8">
          {effectiveTab === 'preview' && (
            <PreMatchPreview
              detail={detail}
              playerPhotos={playerPhotos}
              unavailablePlayerKeys={unavailablePlayerKeys}
              unavailableTeamIds={unavailableTeamIds}
              onSelectClub={onSelectClub}
              onSelectPlayer={onSelectLeaderPlayer}
            />
          )}

          {effectiveTab === 'feed' && (
            <CommentaryFeed
              commentary={detail.commentary}
              keyEvents={detail.keyEvents}
              homeAbbr={detail.home.abbreviation}
              awayAbbr={detail.away.abbreviation}
              state={detail.state}
              isStreaming={isStreaming}
            />
          )}

          {effectiveTab === 'live' && <MatchLiveTab detail={detail} />}

          {effectiveTab === 'videos' && (
            <Suspense fallback={<TabFallback />}>
              <MatchVideosPanel
                detail={detail}
                videos={matchVideos.length > 0 ? matchVideos : detail.videos || []}
                goalHighlights={matchGoalHighlights}
                cricifyContext={matchCricifyContext}
                loading={matchVideosLoading}
                onRefresh={onRefreshVideos || onRefresh}
              />
            </Suspense>
          )}

          {effectiveTab === 'lineups' && (
            <Suspense fallback={<TabFallback />}>
              <TacticalPitch
                home={detail.rosters.home}
                away={detail.rosters.away}
                playerPhotos={playerPhotos}
                unavailablePlayerKeys={unavailablePlayerKeys}
                onSelectPlayer={onSelectMatchPlayer}
              />
            </Suspense>
          )}

          {effectiveTab === 'squads' && (
            <SquadsComparison
              home={detail.home}
              away={detail.away}
              homeProfile={homeProfile}
              awayProfile={awayProfile}
              loading={squadsLoading}
              playerPhotos={playerPhotos}
              unavailablePlayerKeys={unavailablePlayerKeys}
              unavailableTeamIds={unavailableTeamIds}
              onSelectClub={onSelectClub}
              onSelectPlayer={onSelectSquadPlayer}
            />
          )}

          {effectiveTab === 'stats' && (
            <MatchStatsPanel stats={detail.stats} home={detail.home} away={detail.away} />
          )}

          {effectiveTab === 'table' && (
            <Suspense fallback={<TabFallback />}>
              <StandingsTable
                standings={standings}
                loading={standingsLoading}
                error={standingsError}
                highlightTeamIds={[detail.home.id, detail.away.id]}
                unavailableTeamIds={unavailableTeamIds}
                compact
                onRetry={onRetryStandings}
                onSelectTeam={onSelectClub}
              />
            </Suspense>
          )}

          {(effectiveTab === 'form' || effectiveTab === 'h2h') && (
            <FormAndH2H
              homeForm={detail.form.home}
              awayForm={detail.form.away}
              headToHead={detail.headToHead}
              h2hSummary={detail.h2hSummary}
              homeAbbr={detail.home.abbreviation}
              awayAbbr={detail.away.abbreviation}
            />
          )}
        </div>
      </div>
    </div>
  );
}
