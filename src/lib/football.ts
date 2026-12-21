import type {
  CommentaryFilter,
  CommentaryItem,
  CommentaryKind,
  DateTab,
  GoalHighlightMoment,
  H2HMeeting,
  H2HSummary,
  LeagueConfig,
  LeagueSlug,
  LiveChannel,
  MatchDetailPayload,
  MatchListItem,
  MatchNewsItem,
  MatchOdds,
  MatchPlayer,
  MatchStatRow,
  MatchState,
  MatchTab,
  MatchTeamRoster,
  MatchVideoCategory,
  MatchVideoClip,
  RecentFormGame,
  SquadPlayer,
  StandingEntry,
  StandingsGroup,
  StandingsResponse,
  TeamFixtureItem,
  TeamFormGroup,
  TeamLeader,
  TeamProfilePayload,
  TeamRef,
} from './types';

export const LEAGUES: LeagueConfig[] = [
  {
    slug: 'eng.1',
    name: 'Premier League',
    shortName: 'Premier League',
    country: 'England',
    code: 'PL',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/23.png',
  },
  {
    slug: 'esp.1',
    name: 'LaLiga',
    shortName: 'LaLiga',
    country: 'Spain',
    code: 'LL',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/15.png',
  },
  {
    slug: 'ita.1',
    name: 'Serie A',
    shortName: 'Serie A',
    country: 'Italy',
    code: 'SA',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/12.png',
  },
  {
    slug: 'ger.1',
    name: 'Bundesliga',
    shortName: 'Bundesliga',
    country: 'Germany',
    code: 'BL',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/10.png',
  },
  {
    slug: 'fra.1',
    name: 'Ligue 1',
    shortName: 'Ligue 1',
    country: 'France',
    code: 'L1',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/9.png',
  },
  {
    slug: 'uefa.champions',
    name: 'UEFA Champions League',
    shortName: 'Champions League',
    country: 'Europe',
    code: 'UCL',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/2.png',
  },
  {
    slug: 'uefa.europa',
    name: 'UEFA Europa League',
    shortName: 'Europa League',
    country: 'Europe',
    code: 'UEL',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/2310.png',
  },
  {
    slug: 'usa.1',
    name: 'Major League Soccer',
    shortName: 'MLS',
    country: 'USA',
    code: 'MLS',
    logoUrl: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/19.png',
  },
];

export const LEAGUE_MAP: Record<LeagueSlug, LeagueConfig> = Object.fromEntries(
  LEAGUES.map((l) => [l.slug, l])
) as Record<LeagueSlug, LeagueConfig>;

export function isValidLeagueSlug(value: string): value is LeagueSlug {
  return value in LEAGUE_MAP;
}

export function isValidEventId(value: string): boolean {
  return /^\d{4,14}$/.test(value);
}

export function isValidDateKey(value: string): boolean {
  return /^\d{8}$/.test(value);
}

export function sanitizeImageUrl(url: unknown): string {
  if (typeof url !== 'string' || !url.trim()) return '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function getSafeInitials(name: string): string {
  const parts = (name || '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'FC';
  if (parts.length === 1) return parts[0].slice(0, 3).toUpperCase();
  return (parts[0][0] + parts[1][0] + (parts[2]?.[0] ?? '')).slice(0, 3).toUpperCase();
}

export function formatDateKey(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export function parseDateKey(key: string): Date {
  if (!isValidDateKey(key)) return new Date();
  const y = Number(key.slice(0, 4));
  const m = Number(key.slice(4, 6)) - 1;
  const d = Number(key.slice(6, 8));
  return new Date(Date.UTC(y, m, d, 12, 0, 0));
}

export function buildDateStrip(todayKey: string, radius = 3): DateTab[] {
  const base = parseDateKey(todayKey);
  const tabs: DateTab[] = [];
  const weekdayFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' });
  const monthFmt = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });

  for (let offset = -radius; offset <= radius; offset++) {
    const dt = new Date(base.getTime() + offset * 86_400_000);
    const key = formatDateKey(dt);
    let label = weekdayFmt.format(dt);
    if (offset === -1) label = 'Yest';
    if (offset === 0) label = 'Today';
    if (offset === 1) label = 'Tom';
    tabs.push({
      key,
      label,
      dayNum: String(dt.getUTCDate()),
      monthShort: monthFmt.format(dt),
      isToday: offset === 0,
    });
  }
  return tabs;
}

export function formatKickoffTime(isoDate: string): string {
  const dt = new Date(isoDate);
  if (Number.isNaN(dt.getTime())) return '--:--';
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(dt);
}

export function formatShortDate(isoDate: string): string {
  const dt = new Date(isoDate);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
  }).format(dt);
}

export function formatShortDateWithYear(isoDate: string): string {
  const dt = new Date(isoDate);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: '2-digit',
  }).format(dt);
}

export function classifyCommentaryEvent(rawType?: string, rawText?: string): CommentaryKind {
  const t = (rawType || '').toLowerCase();
  const txt = (rawText || '').toLowerCase();

  if (t.includes('own-goal') || txt.includes('own goal')) return 'own-goal';
  if (t.includes('penalty') && (t.includes('goal') || t.includes('scored') || txt.includes('converts the penalty'))) {
    return 'penalty';
  }
  if (t === 'goal' || t.includes('goal---') || t.includes('goal') || txt.startsWith('goal!')) return 'goal';
  if (t.includes('red-card') || t.includes('yellow-red') || txt.includes('red card') || txt.includes('sent off')) {
    return 'red';
  }
  if (t.includes('yellow-card') || txt.includes('yellow card')) return 'yellow';
  if (t.includes('substitution') || t === 'sub' || txt.startsWith('substitution,')) return 'sub';
  if (t.includes('var') || txt.includes('var decision') || txt.includes('video assistant')) return 'var';
  if (t.includes('shot-on-target') || t.includes('saved') || txt.startsWith('attempt saved')) return 'shot-on';
  if (t.includes('shot-off-target') || t.includes('shot-blocked') || t.includes('shot-hit-woodwork') || txt.startsWith('attempt missed') || txt.startsWith('attempt blocked')) {
    return 'shot-off';
  }
  if (t.includes('save')) return 'save';
  if (t.includes('corner') || txt.startsWith('corner,')) return 'corner';
  if (t.includes('offside') || txt.startsWith('offside,')) return 'offside';
  if (t.includes('foul') || t.includes('free-kick') || txt.startsWith('foul by')) return 'foul';
  if (
    t.includes('kickoff') ||
    t.includes('end-regular') ||
    t.includes('halftime') ||
    t.includes('full-time') ||
    t.includes('start-2nd') ||
    txt.includes('first half begins') ||
    txt.includes('second half begins') ||
    txt.includes('half ends') ||
    txt.includes('match ends')
  ) {
    return 'whistle';
  }
  if (t.includes('delay') || txt.startsWith('delay in match')) return 'delay';
  return 'info';
}

export function isKeyEventKind(kind: CommentaryKind): boolean {
  return (
    kind === 'goal' ||
    kind === 'own-goal' ||
    kind === 'penalty' ||
    kind === 'yellow' ||
    kind === 'red' ||
    kind === 'sub' ||
    kind === 'var' ||
    kind === 'whistle'
  );
}

export function filterCommentary(items: CommentaryItem[], filter: CommentaryFilter): CommentaryItem[] {
  switch (filter) {
    case 'key':
      return items.filter((item) => item.isKey || isKeyEventKind(item.kind));
    case 'goals':
      return items.filter((item) => item.kind === 'goal' || item.kind === 'penalty' || item.kind === 'own-goal');
    case 'cards':
      return items.filter((item) => item.kind === 'yellow' || item.kind === 'red');
    case 'shots':
      return items.filter(
        (item) =>
          item.kind === 'shot-on' ||
          item.kind === 'shot-off' ||
          item.kind === 'save' ||
          item.kind === 'goal' ||
          item.kind === 'penalty'
      );
    case 'subs':
      return items.filter((item) => item.kind === 'sub');
    case 'all':
    default:
      return items;
  }
}

export function normalizeState(rawState: unknown): MatchState {
  if (rawState === 'in') return 'in';
  if (rawState === 'post') return 'post';
  return 'pre';
}

export function parseFormationLines(formation: string | undefined, outfieldCount: number): number[] {
  if (formation && typeof formation === 'string') {
    const nums = formation
      .split(/[-–\s]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n >= 1 && n <= 6);
    const sum = nums.reduce((a, b) => a + b, 0);
    if (nums.length >= 2 && sum === outfieldCount) {
      return nums;
    }
  }
  if (outfieldCount === 10) return [4, 4, 2];
  if (outfieldCount <= 0) return [];
  // Fallback reasonable split for incomplete rosters
  const def = Math.min(4, Math.max(1, Math.round(outfieldCount * 0.4)));
  const fwd = Math.min(3, Math.max(1, Math.round(outfieldCount * 0.25)));
  const mid = Math.max(0, outfieldCount - def - fwd);
  return mid > 0 ? [def, mid, fwd] : [def, outfieldCount - def];
}

function getPositionRowPriority(posAbbr: string, posFull: string): number {
  const p = (posAbbr || '').toUpperCase();
  const f = (posFull || '').toLowerCase();
  if (p === 'G' || p === 'GK' || f.includes('goalkeeper')) return 0;
  if (p === 'SW' || f.includes('sweeper')) return 1;
  if (p.includes('CD') || p === 'CB' || p === 'LB' || p === 'RB' || p === 'D' || f.includes('defender')) return 2;
  if (p === 'LWB' || p === 'RWB' || p.includes('WB') || f.includes('wing back')) return 2.5;
  if (p.includes('DM') || f.includes('defensive midfielder')) return 3;
  if (p === 'CM' || p === 'LM' || p === 'RM' || p === 'M' || f.includes('midfielder') && !f.includes('attacking')) return 4;
  if (p.includes('AM') || p === 'LW' || p === 'RW' || f.includes('attacking midfielder') || f.includes('winger')) return 5;
  if (p === 'F' || p === 'ST' || p === 'CF' || p.includes('FW') || f.includes('forward') || f.includes('striker')) return 6;
  return 4;
}

function getHorizontalLanePriority(posAbbr: string, posFull: string, formationPlace: number): number {
  const p = (posAbbr || '').toUpperCase();
  const f = (posFull || '').toLowerCase();
  // Left side -> lower value, center -> 0, right side -> higher value
  if (p === 'LB' || p === 'LWB' || p === 'LW' || p === 'LM' || p.endsWith('-L') || f.includes('left')) {
    if (p.startsWith('CD') || f.includes('center left') || f.includes('centre left')) return -0.6;
    return -1.5;
  }
  if (p === 'RB' || p === 'RWB' || p === 'RW' || p === 'RM' || p.endsWith('-R') || f.includes('right')) {
    if (p.startsWith('CD') || f.includes('center right') || f.includes('centre right')) return 0.6;
    return 1.5;
  }
  // Fallback using standard shirt/slot numbering hints from ESPN formationPlace
  if (formationPlace === 3 || formationPlace === 6 || formationPlace === 11) return -1;
  if (formationPlace === 2 || formationPlace === 5 || formationPlace === 7) return 1;
  return 0;
}

/**
 * Computes normalized tactical pitch positions for a team attacking bottom -> top.
 * x: 0 (left touchline) .. 100 (right touchline)
 * y: 0 (opponent goal line) .. 100 (own goal line)
 */
export function assignTacticalPositions(starters: MatchPlayer[], formation?: string): MatchPlayer[] {
  if (starters.length === 0) return [];

  const cloned = starters.map((p) => ({ ...p }));
  const gkIdx = cloned.findIndex(
    (p) =>
      p.position.toUpperCase() === 'G' ||
      p.position.toUpperCase() === 'GK' ||
      p.formationPlace === 1
  );

  const gk = gkIdx >= 0 ? cloned.splice(gkIdx, 1)[0] : cloned.shift()!;
  gk.pitchX = 50;
  gk.pitchY = 89;

  // Sort outfield players back-to-front by positional role
  cloned.sort((a, b) => {
    const diff = getPositionRowPriority(a.position, a.positionFull) - getPositionRowPriority(b.position, b.positionFull);
    if (diff !== 0) return diff;
    return a.formationPlace - b.formationPlace;
  });

  const lines = parseFormationLines(formation, cloned.length);
  const lineCount = lines.length;
  const minY = 17; // attackers
  const maxY = 72; // defenders

  let cursor = 0;
  lines.forEach((count, lineIdx) => {
    const slice = cloned.slice(cursor, cursor + count);
    cursor += count;
    if (slice.length === 0) return;

    // Order players inside each tactical line left-to-right
    slice.sort(
      (a, b) =>
        getHorizontalLanePriority(a.position, a.positionFull, a.formationPlace) -
        getHorizontalLanePriority(b.position, b.positionFull, b.formationPlace)
    );

    const progress = lineCount === 1 ? 0.5 : lineIdx / (lineCount - 1);
    const baseY = maxY - progress * (maxY - minY);

    slice.forEach((player, i) => {
      let x = 50;
      if (slice.length === 1) {
        x = 50;
      } else if (slice.length === 2) {
        x = i === 0 ? 34 : 66;
      } else if (slice.length === 3) {
        x = [20, 50, 80][i] ?? 50;
      } else if (slice.length === 4) {
        x = [14, 38, 62, 86][i] ?? 50;
      } else if (slice.length === 5) {
        x = [11, 30.5, 50, 69.5, 89][i] ?? 50;
      } else {
        x = 12 + (i / (slice.length - 1)) * 76;
      }

      // Slight organic push forward for wide fullbacks/wingbacks and wingers
      let yOffset = 0;
      if (lineIdx === 0 && slice.length >= 4 && (i === 0 || i === slice.length - 1)) {
        yOffset = -3.5;
      } else if (lineIdx === lineCount - 1 && slice.length === 3 && (i === 0 || i === 2)) {
        yOffset = 3.5;
      }

      player.pitchX = Number(x.toFixed(1));
      player.pitchY = Number((baseY + yOffset).toFixed(1));
    });
  });

  // Any leftover players if lineup had unusual count
  while (cursor < cloned.length) {
    cloned[cursor].pitchX = 50;
    cloned[cursor].pitchY = 45;
    cursor++;
  }

  return [gk, ...cloned];
}

function pickLogo(teamObj: any): string {
  const logos: any[] = Array.isArray(teamObj?.logos) ? teamObj.logos : [];
  const preferred =
    logos.find((l) => Array.isArray(l.rel) && l.rel.includes('default')) ||
    logos[0];
  return sanitizeImageUrl(preferred?.href || teamObj?.logo || '');
}

function buildTeamRef(comp: any, isHome: boolean): TeamRef {
  const team = comp?.team || {};
  return {
    id: String(team.id || ''),
    name: String(team.displayName || team.name || 'TBD'),
    shortName: String(team.shortDisplayName || team.location || team.name || 'TBD'),
    abbreviation: String(team.abbreviation || getSafeInitials(team.displayName || 'TBD')),
    logo: pickLogo(team),
    score: comp?.score != null ? String(comp.score) : '0',
    isHome,
    winner: Boolean(comp?.winner),
    form: typeof comp?.form === 'string' ? comp.form : undefined,
  };
}

export function normalizeScoreboard(raw: any, league: LeagueConfig): MatchListItem[] {
  const events: any[] = Array.isArray(raw?.events) ? raw.events : [];
  return events.map((ev) => {
    const competition = ev?.competitions?.[0] || {};
    const competitors: any[] = Array.isArray(competition.competitors) ? competition.competitors : [];
    const homeComp = competitors.find((c) => c.homeAway === 'home') || competitors[0] || {};
    const awayComp = competitors.find((c) => c.homeAway === 'away') || competitors[1] || {};
    const statusType = competition.status?.type || ev?.status?.type || {};
    const state = normalizeState(statusType.state);
    const displayClock = String(competition.status?.displayClock || ev?.status?.displayClock || '');
    const shortDetail = String(statusType.shortDetail || statusType.detail || '');
    const detail = String(statusType.description || statusType.detail || shortDetail);

    const detailsArr: any[] = Array.isArray(competition.details) ? competition.details : [];
    const keyGoals: MatchListItem['keyGoals'] = [];
    const redCards: MatchListItem['redCards'] = [];

    for (const d of detailsArr) {
      const minute = String(d?.clock?.displayValue || '');
      const athlete = d?.athletesInvolved?.[0] || d?.participants?.[0]?.athlete;
      const player = String(athlete?.shortName || athlete?.displayName || '');
      const teamId = String(d?.team?.id || '');
      if (d?.scoringPlay) {
        keyGoals.push({
          minute,
          player,
          teamId,
          isPenalty: Boolean(d?.penaltyKick),
          isOwnGoal: Boolean(d?.ownGoal),
        });
      } else if (d?.redCard) {
        redCards.push({ minute, player, teamId });
      }
    }

    const home = buildTeamRef(homeComp, true);
    const away = buildTeamRef(awayComp, false);
    home.redCards = redCards.filter((r) => r.teamId === home.id).length;
    away.redCards = redCards.filter((r) => r.teamId === away.id).length;

    return {
      id: String(ev?.id || ''),
      league: league.slug,
      leagueName: league.name,
      leagueShort: league.shortName,
      leagueCode: league.code,
      date: String(ev?.date || competition?.date || ''),
      state,
      statusDetail: detail,
      statusShort: shortDetail || (state === 'pre' ? formatKickoffTime(ev?.date || '') : displayClock),
      clock: displayClock,
      period: Number(competition.status?.period || ev?.status?.period || 0),
      venue: String(competition.venue?.fullName || ''),
      home,
      away,
      keyGoals,
      redCards,
    };
  });
}

const STAT_DISPLAY_ORDER: Array<{ key: string; label: string; isPercent?: boolean }> = [
  { key: 'possessionPct', label: 'Possession', isPercent: true },
  { key: 'totalShots', label: 'Shots' },
  { key: 'shotsOnTarget', label: 'Shots on target' },
  { key: 'blockedShots', label: 'Blocked shots' },
  { key: 'wonCorners', label: 'Corners' },
  { key: 'totalPasses', label: 'Passes' },
  { key: 'accuratePasses', label: 'Accurate passes' },
  { key: 'totalCrosses', label: 'Crosses' },
  { key: 'totalLongBalls', label: 'Long balls' },
  { key: 'foulsCommitted', label: 'Fouls' },
  { key: 'offsides', label: 'Offsides' },
  { key: 'saves', label: 'Saves' },
  { key: 'totalTackles', label: 'Tackles' },
  { key: 'interceptions', label: 'Interceptions' },
  { key: 'totalClearance', label: 'Clearances' },
  { key: 'yellowCards', label: 'Yellow cards' },
  { key: 'redCards', label: 'Red cards' },
];

function extractNumber(val: unknown): number {
  const n = Number(String(val ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function normalizeTeamRoster(rawRoster: any): MatchTeamRoster | null {
  if (!rawRoster || !rawRoster.team) return null;
  const playersRaw: any[] = Array.isArray(rawRoster.roster) ? rawRoster.roster : [];

  const mapPlayer = (p: any): MatchPlayer => {
    const statList: any[] = Array.isArray(p?.stats) ? p.stats : [];
    const byName = new Map<string, number>();
    for (const s of statList) {
      if (s?.name) byName.set(String(s.name), extractNumber(s.value ?? s.displayValue));
    }

    return {
      id: String(p?.athlete?.id || `${p?.jersey}-${p?.athlete?.displayName || ''}`),
      name: String(p?.athlete?.displayName || p?.athlete?.fullName || 'Unknown'),
      shortName: String(p?.athlete?.shortName || p?.athlete?.displayName || 'Unknown'),
      jersey: String(p?.jersey ?? ''),
      position: String(p?.position?.abbreviation || (p?.starter ? 'MID' : 'SUB')),
      positionFull: String(p?.position?.displayName || p?.position?.name || ''),
      formationPlace: Number(p?.formationPlace || 0),
      starter: Boolean(p?.starter),
      subbedIn: Boolean(typeof p?.subbedIn === 'object' && p?.subbedIn !== null ? p.subbedIn.didSub : p?.subbedIn),
      subbedOut: Boolean(typeof p?.subbedOut === 'object' && p?.subbedOut !== null ? p.subbedOut.didSub : p?.subbedOut),
      stats: {
        goals: byName.get('totalGoals') ?? 0,
        assists: byName.get('goalAssists') ?? 0,
        shots: byName.get('totalShots') ?? 0,
        shotsOnTarget: byName.get('shotsOnTarget') ?? 0,
        yellowCards: byName.get('yellowCards') ?? 0,
        redCards: byName.get('redCards') ?? 0,
        foulsCommitted: byName.get('foulsCommitted') ?? 0,
        foulsSuffered: byName.get('foulsSuffered') ?? 0,
        offsides: byName.get('offsides') ?? 0,
        ownGoals: byName.get('ownGoals') ?? 0,
        saves: byName.has('saves') ? byName.get('saves') : undefined,
        goalsConceded: byName.has('goalsConceded') ? byName.get('goalsConceded') : undefined,
      },
    };
  };

  const allPlayers = playersRaw.map(mapPlayer);
  const rawStarters = allPlayers.filter((p) => p.starter);
  const bench = allPlayers.filter((p) => !p.starter);
  const formation = typeof rawRoster.formation === 'string' && rawRoster.formation.trim()
    ? rawRoster.formation.trim()
    : '';

  const starters = assignTacticalPositions(rawStarters, formation);

  return {
    teamId: String(rawRoster.team.id || ''),
    name: String(rawRoster.team.displayName || rawRoster.team.name || ''),
    abbreviation: String(rawRoster.team.abbreviation || getSafeInitials(rawRoster.team.displayName || '')),
    logo: pickLogo(rawRoster.team),
    formation,
    starters,
    bench,
  };
}

function normalizeRecentForm(rawForm: any): TeamFormGroup | null {
  if (!rawForm?.team) return null;
  const eventsRaw: any[] = Array.isArray(rawForm.events) ? rawForm.events : [];
  const sorted = [...eventsRaw].sort((a, b) => {
    const ta = Date.parse(String(a?.gameDate || ''));
    const tb = Date.parse(String(b?.gameDate || ''));
    const validA = Number.isFinite(ta) ? ta : 0;
    const validB = Number.isFinite(tb) ? tb : 0;
    return validB - validA;
  });
  const games: RecentFormGame[] = sorted.slice(0, 5).map((e) => {
    const res = String(e?.gameResult || 'D').toUpperCase();
    const result: 'W' | 'D' | 'L' = res === 'W' || res === 'L' ? res : 'D';
    return {
      id: String(e?.id || ''),
      date: String(e?.gameDate || ''),
      opponentName: String(e?.opponent?.displayName || 'Opponent'),
      opponentAbbr: String(e?.opponent?.abbreviation || getSafeInitials(e?.opponent?.displayName || 'OP')),
      opponentLogo: sanitizeImageUrl(e?.opponentLogo || e?.opponent?.logo || ''),
      score: String(e?.score || ''),
      isHome: String(e?.atVs || '').toLowerCase() !== '@',
      result,
      competition: String(e?.leagueAbbreviation || e?.leagueName || ''),
    };
  });

  return {
    teamId: String(rawForm.team.id || ''),
    teamAbbr: String(rawForm.team.abbreviation || getSafeInitials(rawForm.team.displayName || '')),
    teamName: String(rawForm.team.displayName || ''),
    teamLogo: pickLogo(rawForm.team),
    games,
  };
}

export function normalizeSummary(raw: any, league: LeagueConfig, eventId: string): MatchDetailPayload {
  const competition = raw?.header?.competitions?.[0] || {};
  const competitors: any[] = Array.isArray(competition.competitors) ? competition.competitors : [];
  const homeComp = competitors.find((c) => c.homeAway === 'home') || competitors[0] || {};
  const awayComp = competitors.find((c) => c.homeAway === 'away') || competitors[1] || {};
  const statusType = competition.status?.type || {};

  const home = buildTeamRef(homeComp, true);
  const away = buildTeamRef(awayComp, false);

  const rawCommentary: any[] = Array.isArray(raw?.commentary) ? raw.commentary : [];
  const commentary: CommentaryItem[] = rawCommentary
    .map((item, idx) => {
      const text = String(item?.text || item?.play?.text || '').trim();
      const shortText = item?.play?.shortText ? String(item.play.shortText) : undefined;
      const playType = item?.play?.type?.type || item?.play?.type?.text || '';
      const kind = classifyCommentaryEvent(playType, text);
      const teamName = item?.play?.team?.displayName ? String(item.play.team.displayName) : undefined;
      const isHomeTeam = teamName
        ? teamName.toLowerCase() === home.name.toLowerCase() || teamName.toLowerCase().includes(home.shortName.toLowerCase())
        : undefined;
      const playerName = item?.play?.participants?.[0]?.athlete?.displayName
        ? String(item.play.participants[0].athlete.displayName)
        : undefined;

      const x = typeof item?.play?.fieldPositionX === 'number' ? item.play.fieldPositionX : undefined;
      const y = typeof item?.play?.fieldPositionY === 'number' ? item.play.fieldPositionY : undefined;
      const x2 = typeof item?.play?.fieldPosition2X === 'number' ? item.play.fieldPosition2X : undefined;
      const y2 = typeof item?.play?.fieldPosition2Y === 'number' ? item.play.fieldPosition2Y : undefined;

      return {
        id: String(item?.play?.id || `c-${item?.sequence ?? idx}`),
        sequence: Number(item?.sequence ?? idx),
        minute: String(item?.time?.displayValue || item?.play?.clock?.displayValue || ''),
        clockValue: Number(item?.time?.value ?? item?.play?.clock?.value ?? 0),
        text,
        shortText,
        kind,
        isKey: isKeyEventKind(kind) || Boolean(item?.play?.scoringPlay),
        teamName,
        isHomeTeam,
        playerName,
        x,
        y,
        x2,
        y2,
        wallclock: item?.play?.wallclock ? String(item.play.wallclock) : undefined,
      };
    })
    .filter((c) => c.text.length > 0)
    .sort((a, b) => b.sequence - a.sequence); // newest first for live broadcast

  const rawKeyEvents: any[] = Array.isArray(raw?.keyEvents) ? raw.keyEvents : [];
  const keyEvents: CommentaryItem[] = rawKeyEvents
    .map((ev, idx) => {
      const text = String(ev?.text || ev?.shortText || ev?.type?.text || '').trim();
      const shortText = ev?.shortText ? String(ev.shortText) : undefined;
      const kind = classifyCommentaryEvent(ev?.type?.type || ev?.type?.text, text);
      const teamName = ev?.team?.displayName ? String(ev.team.displayName) : undefined;
      const isHomeTeam = teamName
        ? teamName.toLowerCase() === home.name.toLowerCase() || teamName.toLowerCase().includes(home.shortName.toLowerCase())
        : undefined;
      return {
        id: String(ev?.id || `k-${idx}`),
        sequence: idx,
        minute: String(ev?.clock?.displayValue || ''),
        clockValue: Number(ev?.clock?.value ?? 0),
        text,
        shortText,
        kind,
        isKey: true,
        teamName,
        isHomeTeam,
        playerName: ev?.participants?.[0]?.athlete?.displayName
          ? String(ev.participants[0].athlete.displayName)
          : undefined,
      };
    })
    .filter((k) => k.text.length > 0);

  const rostersRaw: any[] = Array.isArray(raw?.rosters) ? raw.rosters : [];
  const homeRosterRaw = rostersRaw.find((r) => r.homeAway === 'home' || String(r?.team?.id) === home.id) || rostersRaw[0];
  const awayRosterRaw = rostersRaw.find((r) => r.homeAway === 'away' || String(r?.team?.id) === away.id) || rostersRaw[1];

  const boxTeams: any[] = Array.isArray(raw?.boxscore?.teams) ? raw.boxscore.teams : [];
  const homeBox = boxTeams.find((b) => String(b?.team?.id) === home.id) || boxTeams[0];
  const awayBox = boxTeams.find((b) => String(b?.team?.id) === away.id) || boxTeams[1];

  const homeStatMap = new Map<string, string>();
  const awayStatMap = new Map<string, string>();
  for (const s of homeBox?.statistics || []) {
    if (s?.name) homeStatMap.set(String(s.name), String(s.displayValue ?? '0'));
  }
  for (const s of awayBox?.statistics || []) {
    if (s?.name) awayStatMap.set(String(s.name), String(s.displayValue ?? '0'));
  }

  const stats: MatchStatRow[] = STAT_DISPLAY_ORDER.filter(
    (def) => homeStatMap.has(def.key) || awayStatMap.has(def.key)
  ).map((def) => {
    const hv = homeStatMap.get(def.key) ?? '0';
    const av = awayStatMap.get(def.key) ?? '0';
    return {
      key: def.key,
      label: def.label,
      homeValue: def.isPercent ? `${hv}%` : hv,
      awayValue: def.isPercent ? `${av}%` : av,
      homeNum: extractNumber(hv),
      awayNum: extractNumber(av),
      isPercent: def.isPercent,
    };
  });

  const seasonStatsDefs: Array<{ key: string; label: string }> = [
    { key: 'totalGoals', label: 'Season goals' },
    { key: 'goalsConceded', label: 'Goals conceded' },
    { key: 'goalDifference', label: 'Goal difference' },
    { key: 'goalAssists', label: 'Assists' },
  ];
  const seasonStats: MatchStatRow[] = seasonStatsDefs
    .filter((def) => homeStatMap.has(def.key) || awayStatMap.has(def.key))
    .map((def) => {
      const hv = homeStatMap.get(def.key) ?? '0';
      const av = awayStatMap.get(def.key) ?? '0';
      return {
        key: def.key,
        label: def.label,
        homeValue: hv,
        awayValue: av,
        homeNum: extractNumber(hv),
        awayNum: extractNumber(av),
      };
    });

  const lastFive: any[] = Array.isArray(raw?.lastFiveGames) ? raw.lastFiveGames : [];
  const homeFormRaw = lastFive.find((f) => String(f?.team?.id) === home.id) || lastFive[0];
  const awayFormRaw = lastFive.find((f) => String(f?.team?.id) === away.id) || lastFive[1];

  const headToHead: H2HMeeting[] = [];
  let h2hSummary: H2HSummary | null = null;
  const seasonSeries: any[] = Array.isArray(raw?.seasonseries) ? raw.seasonseries : [];
  for (const ss of seasonSeries) {
    if (!h2hSummary && (ss?.summary || ss?.seriesScore)) {
      const scoreParts = String(ss.seriesScore || '')
        .split('-')
        .map((x) => Number(x.trim()))
        .filter((n) => Number.isFinite(n));
      h2hSummary = {
        summary: String(ss.summary || ''),
        seriesScore: String(ss.seriesScore || ''),
        homeWins: scoreParts[0] ?? 0,
        draws: scoreParts[1] ?? 0,
        awayWins: scoreParts[2] ?? 0,
        total: Number(ss.totalCompetitions || scoreParts.reduce((a, b) => a + b, 0) || 0),
      };
    }
    for (const ev of ss?.events || []) {
      const comps: any[] = Array.isArray(ev?.competitors) ? ev.competitors : [];
      const h = comps.find((c) => c.homeAway === 'home') || comps[0];
      const a = comps.find((c) => c.homeAway === 'away') || comps[1];
      if (!h && !a) continue;
      const rawTitle = String(ss?.title || '');
      const cleanCompetition =
        rawTitle && !/\bvs\.?\b/i.test(rawTitle) ? rawTitle : league.shortName;
      headToHead.push({
        id: String(ev?.id || `${ev?.date}-${headToHead.length}`),
        date: String(ev?.date || ''),
        homeName: String(h?.team?.shortDisplayName || h?.team?.displayName || ''),
        awayName: String(a?.team?.shortDisplayName || a?.team?.displayName || ''),
        homeScore: String(h?.score ?? '-'),
        awayScore: String(a?.score ?? '-'),
        competition: cleanCompetition,
      });
    }
  }
  headToHead.sort((a, b) => {
    const ta = Date.parse(a.date);
    const tb = Date.parse(b.date);
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });

  // Parse Odds / Implied Win Probabilities
  const rawOdds = Array.isArray(raw?.odds) && raw.odds.length > 0
    ? raw.odds[0]
    : Array.isArray(raw?.pickcenter) && raw.pickcenter.length > 0
      ? raw.pickcenter[0]
      : null;

  let odds: MatchOdds | null = null;
  if (rawOdds) {
    const homeML = typeof rawOdds?.homeTeamOdds?.moneyLine === 'number' ? rawOdds.homeTeamOdds.moneyLine : undefined;
    const drawML = typeof rawOdds?.drawOdds?.moneyLine === 'number' ? rawOdds.drawOdds.moneyLine : undefined;
    const awayML = typeof rawOdds?.awayTeamOdds?.moneyLine === 'number' ? rawOdds.awayTeamOdds.moneyLine : undefined;
    const probs = calculateThreeWayProbabilities(homeML, drawML, awayML);
    if (probs) {
      odds = {
        provider: String(rawOdds?.provider?.name || 'Market'),
        details: String(rawOdds?.details || ''),
        overUnder: typeof rawOdds?.overUnder === 'number' ? rawOdds.overUnder : undefined,
        homeMoneyLine: homeML,
        drawMoneyLine: drawML,
        awayMoneyLine: awayML,
        homeProb: probs.homeProb,
        drawProb: probs.drawProb,
        awayProb: probs.awayProb,
      };
    }
  }

  // Parse Leaders (Key Players to watch)
  const extractLeaders = (teamId: string): TeamLeader[] => {
    const groups: any[] = Array.isArray(raw?.leaders) ? raw.leaders : [];
    const block = groups.find((g) => String(g?.team?.id) === teamId);
    const categories: any[] = Array.isArray(block?.leaders) ? block.leaders : [];
    const out: TeamLeader[] = [];
    for (const cat of categories) {
      const top = Array.isArray(cat?.leaders) ? cat.leaders[0] : null;
      if (!top?.athlete) continue;
      out.push({
        category: String(cat.displayName || cat.name || 'Leader'),
        playerId: String(top.athlete.id || ''),
        name: String(top.athlete.displayName || top.athlete.fullName || ''),
        shortName: String(top.athlete.shortName || top.athlete.displayName || ''),
        jersey: String(top.athlete.jersey || ''),
        position: String(top.athlete.position?.abbreviation || ''),
        displayValue: String(top.displayValue || ''),
        shortValue: String(top.shortDisplayValue || top.displayValue || ''),
      });
    }
    return out.slice(0, 3);
  };

  // Parse Preview News (sanitized URLs only)
  const rawArticles: any[] = Array.isArray(raw?.news?.articles) ? raw.news.articles : [];
  const news: MatchNewsItem[] = rawArticles
    .slice(0, 4)
    .map((a, idx) => ({
      id: String(a?.id || `news-${idx}`),
      headline: String(a?.headline || '').trim(),
      description: String(a?.description || '').trim(),
      published: String(a?.published || ''),
      url: sanitizeImageUrl(a?.links?.web?.href || ''),
    }))
    .filter((a) => a.headline.length > 0);

  // Extract team season records & points from header
  const getRec = (comp: any, type: string) => {
    const recs: any[] = Array.isArray(comp?.record) ? comp.record : [];
    const found = recs.find((r) => r?.type === type);
    return found?.displayValue ? String(found.displayValue) : undefined;
  };

  const broadcasts: string[] = (Array.isArray(raw?.broadcasts) ? raw.broadcasts : [])
    .map((b: any) => String(b?.media?.shortName || b?.media?.name || '').trim())
    .filter(Boolean);

  const matchDate = String(competition.date || '');
  const rawVideos: any[] = Array.isArray(raw?.videos) ? raw.videos : [];
  const videos: MatchVideoClip[] = rawVideos
    .map((v, idx) => {
      if (!isEspnSummaryVideoForMatch(v, matchDate)) return null;
      const src = v?.links?.source || {};
      const hlsCandidate =
        src?.HLS?.cmaf?.href ||
        src?.HLS?.HD?.href ||
        src?.HLS?.href ||
        '';
      const mp4Candidate =
        src?.HD?.href ||
        src?.full?.href ||
        src?.href ||
        '';
      const hlsUrl = isAllowedHlsUpstreamUrl(hlsCandidate) ? hlsCandidate : '';
      const mp4Url = isAllowedHlsUpstreamUrl(mp4Candidate) ? mp4Candidate : '';
      if (!hlsUrl && !mp4Url) return null;
      const headline = String(v?.headline || 'Match Highlight').trim();
      const description = String(v?.description || '').trim();
      const duration = Number(v?.duration || 0);
      return {
        id: String(v?.id || `vid-${idx}`),
        headline,
        description,
        duration,
        category: classifyMatchVideoCategory(headline, description, duration),
        source: 'ESPN',
        thumbnail: sanitizeNewsImageUrl(v?.thumbnail) || undefined,
        hlsUrl: hlsUrl || undefined,
        mp4Url: mp4Url || undefined,
        published: String(v?.originalPublishDate || v?.lastModified || ''),
      } as MatchVideoClip;
    })
    .filter((v): v is MatchVideoClip => Boolean(v));

  return {
    id: eventId,
    league: league.slug,
    leagueName: league.name,
    leagueShort: league.shortName,
    date: String(competition.date || ''),
    state: normalizeState(statusType.state),
    statusDetail: String(statusType.description || statusType.detail || ''),
    statusShort: String(statusType.shortDetail || statusType.detail || ''),
    clock: String(competition.status?.displayClock || ''),
    period: Number(competition.status?.period || 0),
    venue: String(raw?.gameInfo?.venue?.fullName || ''),
    city: String(raw?.gameInfo?.venue?.address?.city || ''),
    country: String(raw?.gameInfo?.venue?.address?.country || ''),
    broadcasts: Array.from(new Set(broadcasts)),
    home,
    away,
    commentary,
    keyEvents,
    rosters: {
      home: normalizeTeamRoster(homeRosterRaw),
      away: normalizeTeamRoster(awayRosterRaw),
    },
    stats,
    form: {
      home: normalizeRecentForm(homeFormRaw),
      away: normalizeRecentForm(awayFormRaw),
    },
    headToHead: headToHead.slice(0, 8),
    h2hSummary,
    odds,
    leaders: {
      home: extractLeaders(home.id),
      away: extractLeaders(away.id),
    },
    news,
    videos: videos.length > 0 ? videos : undefined,
    seasonStats,
    records: {
      home: getRec(homeComp, 'total'),
      away: getRec(awayComp, 'total'),
      homePoints: getRec(homeComp, 'points'),
      awayPoints: getRec(awayComp, 'points'),
    },
    updatedAt: new Date().toISOString(),
  };
}

export function normalizeStandings(raw: any, league: LeagueConfig): StandingsResponse {
  const children: any[] = Array.isArray(raw?.children) ? raw.children : [];
  const sourceGroups = children.length > 0 ? children : raw?.standings ? [{ name: league.name, standings: raw.standings }] : [];

  const groups: StandingsGroup[] = sourceGroups.map((child) => {
    const entriesRaw: any[] = Array.isArray(child?.standings?.entries) ? child.standings.entries : [];
    const entries: StandingEntry[] = entriesRaw.map((entry, idx) => {
      const statsMap = new Map<string, number>();
      for (const s of entry?.stats || []) {
        if (s?.name) statsMap.set(String(s.name), extractNumber(s.value ?? s.displayValue));
      }

      const rank = statsMap.get('rank') ?? idx + 1;
      return {
        rank,
        teamId: String(entry?.team?.id || ''),
        name: String(entry?.team?.displayName || entry?.team?.name || 'Team'),
        shortName: String(entry?.team?.shortDisplayName || entry?.team?.location || entry?.team?.name || 'Team'),
        abbreviation: String(entry?.team?.abbreviation || getSafeInitials(entry?.team?.displayName || '')),
        logo: pickLogo(entry?.team),
        played: statsMap.get('gamesPlayed') ?? 0,
        won: statsMap.get('wins') ?? 0,
        drawn: statsMap.get('ties') ?? 0,
        lost: statsMap.get('losses') ?? 0,
        goalsFor: statsMap.get('pointsFor') ?? 0,
        goalsAgainst: statsMap.get('pointsAgainst') ?? 0,
        goalDiff: statsMap.get('pointDifferential') ?? 0,
        points: statsMap.get('points') ?? 0,
        zoneLabel: entry?.note?.description ? String(entry.note.description) : undefined,
        zoneColor: entry?.note?.color ? String(entry.note.color) : undefined,
      };
    });

    entries.sort((a, b) => a.rank - b.rank || b.points - a.points || b.goalDiff - a.goalDiff);

    return {
      name: String(child?.name || league.name),
      entries,
    };
  });

  const seasonName = String(
    children[0]?.standings?.seasonDisplayName ||
      raw?.season?.displayName ||
      league.name
  );

  return {
    league: league.slug,
    leagueName: league.name,
    leagueShort: league.shortName,
    seasonName,
    groups,
    updatedAt: new Date().toISOString(),
  };
}

export function americanOddsToProbability(moneyLine: number): number {
  if (!Number.isFinite(moneyLine) || moneyLine === 0) return 0;
  if (moneyLine < 0) {
    return Math.abs(moneyLine) / (Math.abs(moneyLine) + 100);
  }
  return 100 / (moneyLine + 100);
}

export function calculateThreeWayProbabilities(
  homeML?: number,
  drawML?: number,
  awayML?: number
): { homeProb: number; drawProb: number; awayProb: number } | null {
  if (typeof homeML !== 'number' || typeof drawML !== 'number' || typeof awayML !== 'number') {
    return null;
  }
  const hp = americanOddsToProbability(homeML);
  const dp = americanOddsToProbability(drawML);
  const ap = americanOddsToProbability(awayML);
  const sum = hp + dp + ap;
  if (sum <= 0) return null;

  const homeProb = Math.round((hp / sum) * 100);
  const drawProb = Math.round((dp / sum) * 100);
  const awayProb = Math.max(0, 100 - homeProb - drawProb);
  return { homeProb, drawProb, awayProb };
}

export function formatCountdown(isoDate: string, nowMs: number = Date.now()): string {
  const targetMs = Date.parse(isoDate);
  if (Number.isNaN(targetMs)) return '--:--';
  const diffSec = Math.floor((targetMs - nowMs) / 1000);
  if (diffSec <= 0) return 'Kickoff soon';
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) return `${days}d ${pad(hours)}h ${pad(mins)}m`;
  return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
}

export function hasConfirmedLineups(detail: Pick<MatchDetailPayload, 'rosters'> | null): boolean {
  if (!detail) return false;
  return (detail.rosters.home?.starters.length ?? 0) >= 7 || (detail.rosters.away?.starters.length ?? 0) >= 7;
}

export function getAvailableMatchTabs(
  state: MatchState,
  confirmedLineups: boolean
): MatchTab[] {
  if (state === 'pre') {
    return confirmedLineups
      ? ['preview', 'videos', 'lineups', 'table', 'h2h']
      : ['preview', 'videos', 'squads', 'table', 'h2h'];
  }
  if (state === 'in') {
    return ['feed', 'live', 'videos', 'lineups', 'stats', 'table', 'form'];
  }
  return ['feed', 'videos', 'lineups', 'stats', 'table', 'form'];
}

export function getDefaultMatchTab(state: MatchState): MatchTab {
  return state === 'pre' ? 'preview' : 'feed';
}

function classifyPositionGroup(posAbbr: string, posName: string): SquadPlayer['positionGroup'] {
  const p = (posAbbr || '').toUpperCase();
  const f = (posName || '').toLowerCase();
  if (p === 'G' || p === 'GK' || f.includes('goalkeeper')) return 'GK';
  if (p === 'D' || p.includes('CD') || p === 'CB' || p === 'LB' || p === 'RB' || p.includes('WB') || f.includes('defender')) return 'DEF';
  if (p === 'F' || p === 'ST' || p === 'CF' || p.includes('FW') || f.includes('forward') || f.includes('striker')) return 'FWD';
  return 'MID';
}

export function normalizeTeamProfile(
  rawRoster: any,
  rawSchedule: any,
  league: LeagueConfig,
  teamId: string
): TeamProfilePayload {
  const teamInfo = rawSchedule?.team || rawRoster?.team || {};
  const athletesRaw: any[] = Array.isArray(rawRoster?.athletes) ? rawRoster.athletes : [];

  const squad: SquadPlayer[] = athletesRaw.map((a) => {
    const posAbbr = String(a?.position?.abbreviation || '');
    const posName = String(a?.position?.displayName || a?.position?.name || '');
    return {
      id: String(a?.id || ''),
      name: String(a?.displayName || a?.fullName || 'Unknown'),
      shortName: String(a?.shortName || a?.displayName || 'Unknown'),
      jersey: String(a?.jersey ?? ''),
      position: posAbbr || 'M',
      positionGroup: classifyPositionGroup(posAbbr, posName),
      age: typeof a?.age === 'number' ? a.age : undefined,
      nationality: typeof a?.citizenship === 'string' ? a.citizenship : undefined,
      height: typeof a?.displayHeight === 'string' ? a.displayHeight : undefined,
    };
  });

  const groupRank: Record<SquadPlayer['positionGroup'], number> = { GK: 0, DEF: 1, MID: 2, FWD: 3 };
  squad.sort((a, b) => {
    const g = groupRank[a.positionGroup] - groupRank[b.positionGroup];
    if (g !== 0) return g;
    return (Number(a.jersey) || 99) - (Number(b.jersey) || 99);
  });

  const eventsRaw: any[] = Array.isArray(rawSchedule?.events) ? rawSchedule.events : [];
  const fixtures: TeamFixtureItem[] = eventsRaw.map((ev) => {
    const comp = ev?.competitions?.[0] || {};
    const comps: any[] = Array.isArray(comp.competitors) ? comp.competitors : [];
    const me = comps.find((c) => String(c?.team?.id) === teamId) || comps[0] || {};
    const opp = comps.find((c) => String(c?.team?.id) !== teamId) || comps[1] || {};
    const home = comps.find((c) => c?.homeAway === 'home') || comps[0] || {};
    const away = comps.find((c) => c?.homeAway === 'away') || comps[1] || {};
    const statusType = comp?.status?.type || {};
    const state = normalizeState(statusType.state);
    const isHome = me?.homeAway === 'home';
    const hs = home?.score?.displayValue ?? home?.score ?? '-';
    const as = away?.score?.displayValue ?? away?.score ?? '-';
    const myScore = Number(me?.score?.value ?? me?.score?.displayValue ?? me?.score);
    const oppScore = Number(opp?.score?.value ?? opp?.score?.displayValue ?? opp?.score);
    let result: 'W' | 'D' | 'L' | undefined;
    if (state === 'post' && Number.isFinite(myScore) && Number.isFinite(oppScore)) {
      result = myScore > oppScore ? 'W' : myScore < oppScore ? 'L' : 'D';
    }

    return {
      id: String(ev?.id || ''),
      date: String(ev?.date || ''),
      opponentName: String(opp?.team?.displayName || 'Opponent'),
      opponentAbbr: String(opp?.team?.abbreviation || getSafeInitials(opp?.team?.displayName || 'OP')),
      opponentLogo: pickLogo(opp?.team),
      isHome,
      state,
      statusShort: String(statusType.shortDetail || statusType.detail || (state === 'pre' ? formatKickoffTime(ev?.date || '') : '')),
      homeScore: String(hs),
      awayScore: String(as),
      result,
      competition: String(ev?.seasonType?.name || league.shortName),
    };
  });

  return {
    id: teamId,
    league: league.slug,
    leagueName: league.name,
    name: String(teamInfo?.displayName || teamInfo?.name || 'Club'),
    shortName: String(teamInfo?.shortDisplayName || teamInfo?.location || teamInfo?.displayName || 'Club'),
    abbreviation: String(teamInfo?.abbreviation || getSafeInitials(teamInfo?.displayName || 'CL')),
    logo: sanitizeImageUrl(teamInfo?.logo || pickLogo(teamInfo)),
    recordSummary: String(teamInfo?.recordSummary || ''),
    standingSummary: String(teamInfo?.standingSummary || ''),
    squad,
    fixtures,
    updatedAt: new Date().toISOString(),
  };
}

export const BBC_TOURNAMENT_MAP: Record<LeagueSlug, string> = {
  'eng.1': 'premier-league',
  'esp.1': 'spanish-la-liga',
  'ita.1': 'italian-serie-a',
  'ger.1': 'german-bundesliga',
  'fra.1': 'french-ligue-1',
  'uefa.champions': 'champions-league',
  'uefa.europa': 'europa-league',
  'usa.1': 'major-league-soccer',
};

const BBC_EVENT_URN_RE = /^urn:bbc:sportsdata:football:event:[a-z0-9-]+$/i;

export function isValidBbcEventUrn(value: string): boolean {
  return BBC_EVENT_URN_RE.test(value);
}

export function normalizeClubName(input: string): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’.]/g, '')
    .replace(/\butd\b/g, 'united')
    .replace(/\bnottm\b/g, 'nottingham')
    .replace(/\bnott\b/g, 'nottingham')
    .replace(/\bmgladbach\b/g, 'monchengladbach')
    .replace(/\bc palace\b/g, 'crystal palace')
    .replace(/\bman\b/g, 'manchester')
    .replace(/\batl\b/g, 'atletico')
    .replace(/\bspurs\b/g, 'tottenham')
    .replace(/\bwolves\b/g, 'wolverhampton')
    .replace(/\bsaint[- ]germain\b/g, 'psg')
    .replace(/\b(fc|cf|sc|ac|afc|afc|bc|rc|cd|ud|sd|ss|as|sv|vfb|vfl|tsg|rb|fk|sk|bsc|1)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function clubNamesMatch(a: string, b: string): boolean {
  const na = normalizeClubName(a);
  const nb = normalizeClubName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 4 && nb.includes(na)) return true;
  if (nb.length >= 4 && na.includes(nb)) return true;
  const tokensA = new Set(na.split(' ').filter((t) => t.length >= 3));
  const tokensB = new Set(nb.split(' ').filter((t) => t.length >= 3));
  if (tokensA.size === 0 || tokensB.size === 0) return false;
  let shared = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) shared += 1;
  }
  return shared > 0 && shared >= Math.min(tokensA.size, tokensB.size);
}

export function findMatchingBbcEventUrn(
  rawFixtures: any,
  homeCandidates: string[],
  awayCandidates: string[],
  matchIsoDate: string
): string | null {
  const groups: any[] = Array.isArray(rawFixtures?.eventGroups) ? rawFixtures.eventGroups : [];
  const targetMs = Date.parse(matchIsoDate);

  for (const g of groups) {
    const subs: any[] = Array.isArray(g?.secondaryGroups) ? g.secondaryGroups : [];
    for (const sg of subs) {
      const events: any[] = Array.isArray(sg?.events) ? sg.events : [];
      for (const ev of events) {
        const urn = typeof ev?.urn === 'string' ? ev.urn.trim() : '';
        if (!isValidBbcEventUrn(urn)) continue;

        const evMs = Date.parse(String(ev?.startDateTime || ev?.date?.iso || ''));
        if (Number.isFinite(targetMs) && Number.isFinite(evMs)) {
          // Allow up to 4 hours tolerance for rescheduled/TZ differences on the same date
          if (Math.abs(targetMs - evMs) > 4 * 3_600_000) continue;
        }

        const evHome = [ev?.home?.fullName, ev?.home?.shortName].filter(Boolean).map(String);
        const evAway = [ev?.away?.fullName, ev?.away?.shortName].filter(Boolean).map(String);

        const homeMatched = homeCandidates.some((hc) => evHome.some((eh) => clubNamesMatch(hc, eh)));
        const awayMatched = awayCandidates.some((ac) => evAway.some((ea) => clubNamesMatch(ac, ea)));
        if (homeMatched && awayMatched) return urn;
      }
    }
  }
  return null;
}

export function normalizeBbcFormation(rawFormation: any): string {
  const value = typeof rawFormation?.value === 'string' ? rawFormation.value : '';
  if (value) {
    return value.replace(/\s*-\s*/g, '-').trim();
  }
  const layout = typeof rawFormation?.layout === 'string' ? rawFormation.layout.trim() : '';
  if (/^\d{3,5}$/.test(layout)) {
    return layout.split('').join('-');
  }
  return '';
}

function mapBbcPositionAbbr(pos: string): string {
  const p = (pos || '').toLowerCase();
  if (p.includes('goalkeeper')) return 'GK';
  if (p.includes('wing back')) return 'WB';
  if (p.includes('defender')) return 'DEF';
  if (p.includes('midfielder')) return 'MID';
  if (p.includes('striker') || p.includes('forward')) return 'FWD';
  if (p.includes('substitute')) return 'SUB';
  return (pos || 'MID').slice(0, 3).toUpperCase();
}

function normalizeBbcLineupTeam(rawTeam: any, fallbackRef: TeamRef): MatchTeamRoster | null {
  const startersRaw: any[] = Array.isArray(rawTeam?.players?.starters) ? rawTeam.players.starters : [];
  if (startersRaw.length < 7) return null;
  const subsRaw: any[] = Array.isArray(rawTeam?.players?.substitutes) ? rawTeam.players.substitutes : [];
  const formation = normalizeBbcFormation(rawTeam?.formation);
  const manager = typeof rawTeam?.manager?.name?.full === 'string' ? rawTeam.manager.name.full.trim() : undefined;

  const subbedInUrns = new Set<string>();
  const mapPlayer = (p: any, isStarter: boolean): MatchPlayer => {
    const cards: any[] = Array.isArray(p?.cards) ? p.cards : [];
    const yellowCards = cards.filter((c) => /yellow/i.test(String(c?.type || ''))).length;
    const redCards = cards.filter((c) => /red/i.test(String(c?.type || ''))).length;
    const subsOut: any[] = Array.isArray(p?.substitutes) ? p.substitutes : [];
    for (const s of subsOut) {
      if (typeof s?.playerOnUrn === 'string') subbedInUrns.add(s.playerOnUrn);
    }
    const shortDisplay = String(p?.name?.shirt || p?.name?.short || p?.displayName || 'Unknown');
    const fullDisplay = String(p?.displayName || p?.name?.short || shortDisplay);
    const posFull = String(p?.position || (isStarter ? 'Midfielder' : 'Substitute'));

    return {
      id: String(p?.urn || `${fallbackRef.id}-${p?.shirtNumber || ''}-${fullDisplay}`),
      name: fullDisplay,
      shortName: shortDisplay,
      jersey: p?.shirtNumber != null ? String(p.shirtNumber) : '',
      position: mapBbcPositionAbbr(posFull),
      positionFull: posFull,
      formationPlace: Number(p?.formationPlace || 0),
      starter: isStarter,
      subbedIn: false,
      subbedOut: subsOut.length > 0,
      isCaptain: Boolean(p?.isCaptain),
      stats: {
        goals: 0,
        assists: 0,
        shots: 0,
        shotsOnTarget: 0,
        yellowCards,
        redCards,
        foulsCommitted: 0,
        foulsSuffered: 0,
        offsides: 0,
        ownGoals: 0,
      },
    };
  };

  const starters = startersRaw.map((p) => mapPlayer(p, true));
  const bench = subsRaw.map((p) => mapPlayer(p, false));
  for (const b of bench) {
    if (subbedInUrns.has(b.id)) b.subbedIn = true;
  }

  // Use BBC Opta's exact pitchLayout rows when available
  const pitchLayout: any[][] = Array.isArray(rawTeam?.pitchLayout) ? rawTeam.pitchLayout : [];
  let positioned: MatchPlayer[] = [];
  if (pitchLayout.length >= 2) {
    const byUrn = new Map(starters.map((s) => [s.id, s]));
    const assigned = new Set<string>();
    const rowCount = pitchLayout.length;
    const minY = 17;
    const maxY = 72;

    pitchLayout.forEach((rawRow, rowIdx) => {
      if (!Array.isArray(rawRow) || rawRow.length === 0) return;
      // BBC pitchLayout lists outfield lines right-to-left (facing GK); reverse so LB is left, RB is right
      const orderedRow = rowIdx === 0 ? rawRow : [...rawRow].reverse();
      const rowPlayers = orderedRow
        .map((cell) => byUrn.get(String(cell?.urn || '')))
        .filter((p): p is MatchPlayer => Boolean(p));

      if (rowPlayers.length === 0) return;
      const y =
        rowIdx === 0
          ? 89
          : maxY - ((rowIdx - 1) / Math.max(1, rowCount - 2)) * (maxY - minY);

      rowPlayers.forEach((player, i) => {
        let x = 50;
        if (rowPlayers.length === 1) x = 50;
        else if (rowPlayers.length === 2) x = i === 0 ? 34 : 66;
        else if (rowPlayers.length === 3) x = [20, 50, 80][i] ?? 50;
        else if (rowPlayers.length === 4) x = [14, 38, 62, 86][i] ?? 50;
        else if (rowPlayers.length === 5) x = [11, 30.5, 50, 69.5, 89][i] ?? 50;
        else x = 12 + (i / (rowPlayers.length - 1)) * 76;

        let yOffset = 0;
        if (rowIdx === 1 && rowPlayers.length >= 4 && (i === 0 || i === rowPlayers.length - 1)) {
          yOffset = -3.5;
        } else if (rowIdx === rowCount - 1 && rowPlayers.length === 3 && (i === 0 || i === 2)) {
          yOffset = 3.5;
        }

        player.pitchX = Number(x.toFixed(1));
        player.pitchY = Number((y + yOffset).toFixed(1));
        assigned.add(player.id);
        positioned.push(player);
      });
    });

    if (positioned.length < starters.length) {
      positioned = assignTacticalPositions(starters, formation);
    }
  } else {
    positioned = assignTacticalPositions(starters, formation);
  }

  return {
    teamId: fallbackRef.id,
    name: fallbackRef.name,
    abbreviation: fallbackRef.abbreviation,
    logo: fallbackRef.logo,
    formation,
    manager,
    starters: positioned,
    bench,
  };
}

export function normalizeBbcLineups(
  rawLineups: any,
  homeRef: TeamRef,
  awayRef: TeamRef
): { home: MatchTeamRoster | null; away: MatchTeamRoster | null } {
  return {
    home: normalizeBbcLineupTeam(rawLineups?.homeTeam, homeRef),
    away: normalizeBbcLineupTeam(rawLineups?.awayTeam, awayRef),
  };
}

export function isInLineupWindow(isoDate: string, nowMs: number = Date.now()): boolean {
  const kickoffMs = Date.parse(isoDate);
  if (Number.isNaN(kickoffMs)) return false;
  const diffMin = (kickoffMs - nowMs) / 60_000;
  // PL releases XIs at -75m, UCL/other top leagues -60m to -75m; watch aggressively from -105m through +20m
  return diffMin <= 105 && diffMin >= -20;
}

export function getAdaptiveMatchTtlMs(
  detail: Pick<MatchDetailPayload, 'state' | 'date' | 'rosters'> | undefined,
  nowMs: number = Date.now()
): number {
  if (!detail) return 900;
  if (detail.state === 'in') return 900;
  if (detail.state === 'post') return 120_000;
  if (!hasConfirmedLineups(detail) && isInLineupWindow(detail.date, nowMs)) {
    return 1_000;
  }
  return 5_000;
}

export function computeMatchDetailSignature(d: MatchDetailPayload): string {
  const lastComm = d.commentary[0];
  const lastSeq = lastComm?.sequence ?? -1;
  const lastLen = lastComm?.text.length ?? 0;
  const rosterSig = (r: MatchTeamRoster | null) => {
    if (!r) return '0';
    const startersKey = r.starters
      .map((p) => `${p.jersey}:${p.stats.goals}${p.stats.yellowCards}${p.stats.redCards}${p.subbedOut ? 1 : 0}`)
      .join(',');
    const benchKey = `${r.bench.length}:${r.bench.filter((b) => b.subbedIn).length}`;
    return `${r.formation}|${r.manager || ''}|${r.starters.length}|${startersKey}|${benchKey}`;
  };
  const statsKey = d.stats.map((s) => `${s.key}:${s.homeValue}-${s.awayValue}`).join('|');
  return [
    d.state,
    d.statusShort,
    d.clock,
    `${d.home.score}-${d.away.score}`,
    d.commentary.length,
    lastSeq,
    lastLen,
    d.keyEvents.length,
    d.videos?.length ?? 0,
    d.videos?.[0]?.id ?? '',
    rosterSig(d.rosters.home),
    rosterSig(d.rosters.away),
    statsKey,
  ].join('~');
}

export function normalizePlayerLookupKey(name: string): string {
  return (name || '')
    .replace(/[øØ]/g, 'o')
    .replace(/[łŁ]/g, 'l')
    .replace(/[đĐ]/g, 'd')
    .replace(/ß/g, 'ss')
    .replace(/[æÆ]/g, 'ae')
    .replace(/[œŒ]/g, 'oe')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizePortraitUrl(url: unknown): string {
  if (typeof url !== 'string' || !url.trim()) return '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'thumb.wikimedia.org' ||
      host === 'upload.wikimedia.org' ||
      host === 'a.espncdn.com'
    ) {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function parseEspnAthleteSplits(rawOverview: any): import('./types').PlayerSeasonSplit[] {
  const names: string[] = Array.isArray(rawOverview?.statistics?.names) ? rawOverview.statistics.names : [];
  const splits: any[] = Array.isArray(rawOverview?.statistics?.splits) ? rawOverview.statistics.splits : [];
  if (names.length === 0 || splits.length === 0) return [];

  const idxOf = (key: string) => names.indexOf(key);
  const val = (stats: any[], key: string) => {
    const i = idxOf(key);
    if (i < 0) return 0;
    const n = Number(String(stats?.[i] ?? '0').replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) ? n : 0;
  };

  return splits
    .map((s) => {
      const arr = Array.isArray(s?.stats) ? s.stats : [];
      return {
        competition: String(s?.displayName || '').trim(),
        starts: val(arr, 'starts'),
        goals: val(arr, 'totalGoals'),
        assists: val(arr, 'goalAssists'),
        shots: val(arr, 'totalShots'),
        shotsOnTarget: val(arr, 'shotsOnTarget'),
        yellowCards: val(arr, 'yellowCards'),
        redCards: val(arr, 'redCards'),
        foulsCommitted: val(arr, 'foulsCommitted'),
        foulsSuffered: val(arr, 'foulsSuffered'),
        offsides: val(arr, 'offsides'),
      };
    })
    .filter((s) => s.competition && (s.starts > 0 || s.goals > 0 || s.assists > 0 || s.shots > 0));
}

export function parseEspnAthleteCareerSeasons(rawStats: any): import('./types').PlayerCareerSeason[] {
  const categories: any[] = Array.isArray(rawStats?.categories) ? rawStats.categories : [];
  const cat = categories[0];
  const names: string[] = Array.isArray(cat?.names) ? cat.names : [];
  const rows: any[] = Array.isArray(cat?.statistics) ? cat.statistics : [];
  const teamsMap: Record<string, any> = rawStats?.teams && typeof rawStats.teams === 'object' ? rawStats.teams : {};
  if (names.length === 0 || rows.length === 0) return [];

  const idx = (key: string) => names.indexOf(key);
  const num = (arr: any[], key: string) => {
    const i = idx(key);
    if (i < 0) return 0;
    const n = Number(String(arr?.[i] ?? '0').replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) ? n : 0;
  };

  return rows
    .map((r) => {
      const arr = Array.isArray(r?.stats) ? r.stats : [];
      const teamId = r?.teamId ? String(r.teamId) : undefined;
      const teamName = teamId && teamsMap[teamId]?.displayName ? String(teamsMap[teamId].displayName) : undefined;
      return {
        season: String(r?.season?.abbreviation || r?.season?.year || '').trim(),
        teamId,
        teamName,
        competition: String(r?.season?.displayName || '').replace(/^\d{4}(-\d{2})?\s+/, '').trim(),
        starts: num(arr, 'STRT'),
        goals: num(arr, 'G'),
        assists: num(arr, 'A'),
        shots: num(arr, 'SHOT'),
        shotsOnTarget: num(arr, 'SOG'),
        yellowCards: num(arr, 'YC'),
        redCards: num(arr, 'RC'),
      };
    })
    .filter((r) => r.season);
}

export function parseEspnAthleteGameLog(rawGameLog: any): import('./types').PlayerRecentGame[] {
  const labels: string[] = Array.isArray(rawGameLog?.labels) ? rawGameLog.labels : [];
  const eventsMap: Record<string, any> = rawGameLog?.events && typeof rawGameLog.events === 'object' ? rawGameLog.events : {};
  const seasonTypes: any[] = Array.isArray(rawGameLog?.seasonTypes) ? rawGameLog.seasonTypes : [];
  const idx = (key: string) => labels.indexOf(key);
  const num = (arr: any[], key: string) => {
    const i = idx(key);
    if (i < 0) return 0;
    const n = Number(String(arr?.[i] ?? '0').replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) ? n : 0;
  };

  const out: import('./types').PlayerRecentGame[] = [];
  const seen = new Set<string>();
  for (const st of seasonTypes) {
    for (const cat of st?.categories || []) {
      for (const entry of cat?.events || []) {
        const evId = String(entry?.eventId || '');
        if (!evId || seen.has(evId)) continue;
        const ev = eventsMap[evId];
        if (!ev) continue;
        seen.add(evId);
        const arr = Array.isArray(entry?.stats) ? entry.stats : [];
        const resChar = String(ev?.gameResult || 'D').toUpperCase();
        const result: 'W' | 'D' | 'L' = resChar === 'W' || resChar === 'L' ? resChar : 'D';
        out.push({
          id: evId,
          date: String(ev?.gameDate || ''),
          opponentName: String(ev?.opponent?.displayName || 'Opponent'),
          opponentAbbr: String(ev?.opponent?.abbreviation || getSafeInitials(ev?.opponent?.displayName || 'OP')),
          opponentLogo: sanitizeImageUrl(ev?.opponent?.logo || ev?.opponent?.logoDark || ''),
          score: String(ev?.score || ''),
          isHome: String(ev?.atVs || '').toLowerCase() !== '@',
          result,
          competition: String(ev?.leagueShortName || ev?.leagueAbbreviation || ev?.leagueName || ''),
          goals: num(arr, 'G'),
          assists: num(arr, 'A'),
          shots: num(arr, 'SHOT'),
          shotsOnTarget: num(arr, 'SOG'),
          yellowCards: num(arr, 'YC'),
          redCards: num(arr, 'RC'),
        });
      }
    }
  }

  out.sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
  return out.slice(0, 10);
}

export function parseWikidataCareerClubs(
  claimsP54: any[],
  labelsById: Record<string, string>
): import('./types').PlayerCareerClub[] {
  if (!Array.isArray(claimsP54) || claimsP54.length === 0) return [];
  const items: import('./types').PlayerCareerClub[] = [];

  for (const c of claimsP54) {
    const qid = c?.mainsnak?.datavalue?.value?.id;
    const rawName = typeof qid === 'string' ? labelsById[qid] : '';
    if (!rawName) continue;
    const startRaw = String(c?.qualifiers?.P580?.[0]?.datavalue?.value?.time || '');
    const endRaw = String(c?.qualifiers?.P582?.[0]?.datavalue?.value?.time || '');
    const from = startRaw.length >= 5 ? startRaw.slice(1, 5) : '';
    const to = endRaw.length >= 5 ? endRaw.slice(1, 5) : 'Present';
    const caps = String(c?.qualifiers?.P1350?.[0]?.datavalue?.value?.amount || '').replace(/^\+/, '') || undefined;
    const goals = String(c?.qualifiers?.P1351?.[0]?.datavalue?.value?.amount || '').replace(/^\+/, '') || undefined;
    const isNationalTeam = /national|olympic|under-\d+|u\d{2}/i.test(rawName);
    items.push({
      name: rawName
        .replace(/\s+men's national association football team/i, '')
        .replace(/\s+national association football team/i, '')
        .replace(/\s+national football team/i, '')
        .trim(),
      from,
      to,
      appearances: caps,
      goals,
      isNationalTeam,
    });
  }

  // Sort clubs chronologically (newest first)
  items.sort((a, b) => {
    const aPres = a.to === 'Present' ? 1 : 0;
    const bPres = b.to === 'Present' ? 1 : 0;
    if (aPres !== bPres) return bPres - aPres;
    return (Number(b.from) || 0) - (Number(a.from) || 0);
  });

  return items;
}

export function playerMatchesName(candidate: string, query: string): boolean {
  const c = normalizePlayerLookupKey(candidate);
  const q = normalizePlayerLookupKey(query);
  if (!c || !q) return false;
  if (c === q) return true;
  if (c.includes(q) || q.includes(c)) return true;
  const ct = c.split(' ').filter((t) => t.length >= 3);
  const qt = q.split(' ').filter((t) => t.length >= 3);
  if (ct.length === 0 || qt.length === 0) return false;
  const cLast = ct[ct.length - 1];
  const qLast = qt[qt.length - 1];
  if (cLast === qLast && c[0] === q[0]) return true;
  return false;
}

const ALLOWED_NEWS_LINK_HOSTS = [
  'espn.com',
  'www.espn.com',
  'espn.co.uk',
  'www.espn.co.uk',
  'bbc.co.uk',
  'www.bbc.co.uk',
  'bbc.com',
  'www.bbc.com',
];

const ALLOWED_NEWS_IMAGE_HOSTS = [
  'a.espncdn.com',
  'espncdn.com',
  'espnmedia-cdn.akamaized.net',
  'ichef.bbci.co.uk',
];

export function sanitizeNewsUrl(url: unknown): string {
  if (typeof url !== 'string' || !url.trim()) return '';
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_NEWS_LINK_HOSTS.includes(host)) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function sanitizeNewsImageUrl(url: unknown): string {
  if (typeof url !== 'string' || !url.trim()) return '';
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_NEWS_IMAGE_HOSTS.includes(host)) return '';
    // Upgrade BBC Sport standard 240px thumbnails to crisp 800px Retina thumbnails
    if (host === 'ichef.bbci.co.uk' && parsed.pathname.includes('/ace/standard/240/')) {
      parsed.pathname = parsed.pathname.replace('/ace/standard/240/', '/ace/standard/800/');
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

export function decodeXmlEntities(input: string): string {
  return (input || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function extractXmlTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]) : '';
}

export function parseBbcRssNews(xml: string, maxItems = 60): import('./types').NewsArticle[] {
  if (!xml || typeof xml !== 'string') return [];
  const items = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [];
  const out: import('./types').NewsArticle[] = [];

  for (const item of items.slice(0, maxItems)) {
    const headline = extractXmlTag(item, 'title');
    const url = sanitizeNewsUrl(extractXmlTag(item, 'link'));
    if (!headline || !url) continue;

    const description = extractXmlTag(item, 'description');
    const pubRaw = extractXmlTag(item, 'pubDate');
    const pubMs = Date.parse(pubRaw);
    const published = Number.isFinite(pubMs) ? new Date(pubMs).toISOString() : '';
    const guid = extractXmlTag(item, 'guid') || url;
    const thumbMatch = item.match(/<media:thumbnail[^>]*\burl=["']([^"']+)["']/i);
    const image = sanitizeNewsImageUrl(thumbMatch ? decodeXmlEntities(thumbMatch[1]) : '');

    out.push({
      id: `bbc-${guid}`,
      headline,
      description,
      published,
      url,
      image: image || undefined,
      source: 'BBC Sport',
      league: 'all',
      leagueLabel: 'BBC Sport',
      isVideo: /\/videos?\//i.test(url),
    });
  }

  return out;
}

export function normalizeEspnNews(
  raw: any,
  league?: LeagueConfig
): import('./types').NewsArticle[] {
  const list: any[] = Array.isArray(raw?.articles) ? raw.articles : [];
  const out: import('./types').NewsArticle[] = [];

  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const headline = String(a?.headline || '').trim();
    const url = sanitizeNewsUrl(a?.links?.web?.href || a?.links?.mobile?.href || '');
    if (!headline || !url) continue;

    const imgs: any[] = Array.isArray(a?.images) ? a.images : [];
    const bestImg = imgs.find((im) => im?.type === 'header') || imgs[0];
    const image = sanitizeNewsImageUrl(bestImg?.url);
    const pubRaw = String(a?.published || a?.lastModified || '');
    const pubMs = Date.parse(pubRaw);
    const published = Number.isFinite(pubMs) ? new Date(pubMs).toISOString() : '';
    const isVideo = a?.type === 'Media' || /\/video\//i.test(url);
    const rawCats: any[] = Array.isArray(a?.categories) ? a.categories : [];
    const categories = rawCats
      .map((c) => String(c?.description || '').trim())
      .filter((c) => c && !/^sc4u/i.test(c) && c.toLowerCase() !== 'soccer' && c.toLowerCase() !== 'news')
      .slice(0, 3);

    out.push({
      id: `espn-${league?.slug || 'all'}-${String(a?.dataSourceIdentifier || a?.id || i)}`,
      headline,
      description: String(a?.description || '').trim(),
      published,
      url,
      image: image || undefined,
      source: 'ESPN',
      league: league?.slug || 'all',
      leagueLabel: league?.shortName || 'Football',
      isVideo,
      categories,
    });
  }

  return out;
}

export function mergeAndDedupeNews(
  lists: import('./types').NewsArticle[][],
  limit = 100
): import('./types').NewsArticle[] {
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const merged: import('./types').NewsArticle[] = [];

  for (const list of lists) {
    for (const item of list) {
      if (!item.headline || !item.url) continue;
      const cleanUrl = item.url.split('?')[0].toLowerCase();
      const titleKey = normalizePlayerLookupKey(item.headline).slice(0, 64);
      if (seenUrls.has(cleanUrl) || (titleKey && seenTitles.has(titleKey))) continue;
      seenUrls.add(cleanUrl);
      if (titleKey) seenTitles.add(titleKey);
      merged.push(item);
    }
  }

  merged.sort((a, b) => (Date.parse(b.published) || 0) - (Date.parse(a.published) || 0));
  return merged.slice(0, Math.max(1, Math.min(120, limit)));
}

export function formatRelativeTime(isoDate: string, nowMs: number = Date.now()): string {
  const ts = Date.parse(isoDate);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatShortDate(isoDate);
}

export const NEWS_TOP6_CLUBS: import('./types').NewsClubCategory[] = [
  {
    id: '359',
    name: 'Arsenal',
    shortName: 'Arsenal',
    league: 'eng.1',
    logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/359.png',
    group: 'top6',
    aliases: ['arsenal', 'gunners'],
  },
  {
    id: '382',
    name: 'Manchester City',
    shortName: 'Man City',
    league: 'eng.1',
    logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/382.png',
    group: 'top6',
    aliases: ['manchester city', 'man city'],
  },
  {
    id: '364',
    name: 'Liverpool',
    shortName: 'Liverpool',
    league: 'eng.1',
    logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/364.png',
    group: 'top6',
    aliases: ['liverpool'],
  },
  {
    id: '360',
    name: 'Manchester United',
    shortName: 'Man United',
    league: 'eng.1',
    logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/360.png',
    group: 'top6',
    aliases: ['manchester united', 'man united', 'man utd'],
  },
  {
    id: '363',
    name: 'Chelsea',
    shortName: 'Chelsea',
    league: 'eng.1',
    logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/363.png',
    group: 'top6',
    aliases: ['chelsea'],
  },
  {
    id: '367',
    name: 'Tottenham Hotspur',
    shortName: 'Tottenham',
    league: 'eng.1',
    logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/367.png',
    group: 'top6',
    aliases: ['tottenham', 'spurs'],
  },
];

export const NEWS_MORE_CLUBS: import('./types').NewsClubCategory[] = [
  {
    id: '86',
    name: 'Real Madrid',
    shortName: 'Real Madrid',
    league: 'esp.1',
    logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/86.png',
    group: 'more',
    aliases: ['real madrid'],
  },
  {
    id: '83',
    name: 'Barcelona',
    shortName: 'Barcelona',
    league: 'esp.1',
    logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/83.png',
    group: 'more',
    aliases: ['barcelona', 'barca'],
  },
  {
    id: '132',
    name: 'Bayern Munich',
    shortName: 'Bayern Munich',
    league: 'ger.1',
    logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/132.png',
    group: 'more',
    aliases: ['bayern munich', 'bayern'],
  },
  {
    id: '160',
    name: 'Paris Saint-Germain',
    shortName: 'PSG',
    league: 'fra.1',
    logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/160.png',
    group: 'more',
    aliases: ['paris saint-germain', 'psg', 'paris st-germain'],
  },
  {
    id: '110',
    name: 'Inter Milan',
    shortName: 'Inter Milan',
    league: 'ita.1',
    logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/110.png',
    group: 'more',
    aliases: ['inter milan', 'internazionale'],
  },
  {
    id: '103',
    name: 'AC Milan',
    shortName: 'AC Milan',
    league: 'ita.1',
    logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/103.png',
    group: 'more',
    aliases: ['ac milan'],
  },
];

export const ALL_NEWS_CLUBS: import('./types').NewsClubCategory[] = [
  ...NEWS_TOP6_CLUBS,
  ...NEWS_MORE_CLUBS,
];

function escapeRegexLiteral(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function articleMatchesClub(
  article: Pick<import('./types').NewsArticle, 'headline' | 'description' | 'categories'>,
  club: Pick<import('./types').NewsClubCategory, 'name' | 'aliases'>
): boolean {
  const hay = normalizePlayerLookupKey(
    `${article.headline} ${article.description || ''} ${(article.categories || []).join(' ')}`
  );
  if (!hay) return false;
  const candidates = club.aliases.length > 0 ? club.aliases : [club.name];
  for (const raw of candidates) {
    const alias = normalizePlayerLookupKey(raw);
    if (!alias) continue;
    const re = new RegExp(`(?:^|\\s)${escapeRegexLiteral(alias)}(?:$|\\s)`);
    if (re.test(hay)) return true;
  }
  return false;
}

export function getNewsCacheKey(target: import('./types').NewsCategoryTarget | null): string {
  if (!target) return 'all';
  if (target.kind === 'bbc') return 'bbc';
  if (target.kind === 'league') return `league:${target.league}`;
  return `team:${target.league}:${target.id}`;
}

export const LIVE_FOOTBALL_CHANNELS: LiveChannel[] = [
  {
    id: 'fifa-plus',
    name: 'FIFA+ Live',
    shortName: 'FIFA+',
    category: 'Global Football',
    description: 'Live football broadcasts, tournament replays & original shows',
    streamUrl: 'https://95cedebd.wurl.com/master/f36d25e7e52f1ba8d7e56eb859c636563214f541/Vml6aW9fRklGQVBsdXNFbmdsaXNoX0hMUw/playlist.m3u8',
    directCors: false,
    isLive24x7: true,
    keywords: ['fifa', 'world', 'global'],
  },
  {
    id: 'bein-xtra',
    name: 'beIN SPORTS XTRA',
    shortName: 'beIN XTRA',
    category: 'Live Football & Studio',
    description: 'Free live football matches, Ligue 1 & Copa highlights',
    streamUrl: 'https://bein-xtra-bein.amagi.tv/playlist.m3u8',
    directCors: false,
    isLive24x7: true,
    keywords: ['fra.1', 'psg', 'ligue', 'bein'],
  },
  {
    id: 'real-madrid-tv',
    name: 'Real Madrid TV',
    shortName: 'Real Madrid TV',
    category: 'Club Channel · LaLiga',
    description: 'Official Real Madrid live matchday studio, academy & classic games',
    logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/86.png',
    streamUrl: 'https://rmtv.akamaized.net/hls/live/2043154/rmtv-en-web/master.m3u8',
    directCors: true,
    isLive24x7: true,
    keywords: ['real madrid', 'esp.1', 'laliga', 'uefa.champions'],
  },
  {
    id: 'inter-tv',
    name: 'Inter TV',
    shortName: 'Inter TV',
    category: 'Club Channel · Serie A',
    description: 'Official Inter Milan training, youth matches & matchday analysis',
    logoUrl: 'https://a.espncdn.com/i/teamlogos/soccer/500/110.png',
    streamUrl: 'https://d3k8wzt41aflvx.cloudfront.net/INTERTV/Live.m3u8',
    directCors: false,
    isLive24x7: true,
    keywords: ['inter', 'internazionale', 'ita.1', 'serie a'],
  },
  {
    id: 'bein-xtra-es',
    name: 'beIN XTRA Español',
    shortName: 'beIN XTRA ES',
    category: 'LaLiga & South America',
    description: 'Spanish-language live football, LaLiga analysis & highlights',
    streamUrl: 'https://dc1644a9jazgj.cloudfront.net/beIN_Sports_Xtra_Espanol.m3u8',
    directCors: false,
    isLive24x7: true,
    keywords: ['esp.1', 'laliga', 'celta', 'atletico', 'barcelona'],
  },
  {
    id: 'fifa-women',
    name: 'FIFA+ Women',
    shortName: 'FIFA+ Women',
    category: "Women's Football",
    description: "24/7 live & classic women's international and club football",
    streamUrl: 'https://cffda8ff.wurl.com/master/f36d25e7e52f1ba8d7e56eb859c636563214f541/U2Ftc3VuZy1nYl9GSUZBUGx1c3dvbWVuX0hMUw/playlist.m3u8',
    directCors: false,
    isLive24x7: true,
    keywords: ['women', 'wsl'],
  },
];

const ALLOWED_HLS_SUFFIXES = [
  '.wurl.com',
  '.amagi.tv',
  '.akamaized.net',
  '.cloudfront.net',
  '.dssott.com',
  '.akamaihd.net',
  '.edgesuite.net',
  '.fastly.net',
  '.pluto.tv',
  '.wurl.tv',
  '.av.mk.io',
  '.dailymotion.com',
  '.dmcdn.net',
];

export function isAllowedHlsUpstreamUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password || parsed.port) return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) {
      return false;
    }
    return ALLOWED_HLS_SUFFIXES.some((sfx) => host === sfx.slice(1) || host.endsWith(sfx));
  } catch {
    return false;
  }
}

export function buildHlsProxyUrl(upstreamUrl: string, proxyPrefix = '/api/hls?url='): string {
  if (!upstreamUrl) return '';
  if (upstreamUrl.startsWith('/api/')) return upstreamUrl;
  return `${proxyPrefix}${encodeURIComponent(upstreamUrl)}`;
}

export function rewriteHlsManifest(
  manifestText: string,
  baseUrl: string,
  proxyPrefix = '/api/hls?url='
): string {
  const wrap = (rawRef: string): string => {
    const trimmed = rawRef.trim();
    if (!trimmed) return rawRef;
    try {
      const abs = new URL(trimmed, baseUrl).toString();
      if (!isAllowedHlsUpstreamUrl(abs)) return trimmed;
      return buildHlsProxyUrl(abs, proxyPrefix);
    } catch {
      return trimmed;
    }
  };

  return manifestText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/gi, (_m, uri) => `URI="${wrap(uri)}"`);
      }
      return wrap(trimmed);
    })
    .join('\n');
}

export function pickChannelForMatch(
  homeName: string,
  awayName: string,
  league: LeagueSlug
): LiveChannel {
  const hay = `${homeName} ${awayName} ${league}`.toLowerCase();
  const matched = LIVE_FOOTBALL_CHANNELS.find((ch) =>
    (ch.keywords || []).some((kw) => hay.includes(kw))
  );
  return matched || LIVE_FOOTBALL_CHANNELS[0];
}

export function isEspnSummaryVideoForMatch(rawVideo: any, matchDateIso: string): boolean {
  if (!rawVideo || typeof rawVideo !== 'object') return false;
  const clipDateIso = String(
    rawVideo?.timeRestrictions?.embargoDate ||
      rawVideo?.originalPublishDate ||
      rawVideo?.lastModified ||
      ''
  ).trim();
  if (!clipDateIso || !matchDateIso) return true;
  const clipMs = Date.parse(clipDateIso);
  const matchMs = Date.parse(matchDateIso);
  if (!Number.isFinite(clipMs) || !Number.isFinite(matchMs)) return true;
  const diffHours = (clipMs - matchMs) / 3_600_000;
  return diffHours >= -12 && diffHours <= 120;
}

export interface EspnMediaCandidate {
  id: string;
  headline: string;
  description: string;
  published: string;
  thumbnail?: string;
  clipApiUrl: string;
  externalUrl?: string;
  categoryHint?: MatchVideoCategory;
}

/**
 * Uses ESPN's structured API `categories` metadata (`eventId` + `teamId` + `editorialindicator`)
 * rather than loose keyword heuristics so only videos tagged to this fixture pass.
 */
export function extractEspnMediaArticlesForMatch(
  articles: any[],
  espnEventId: string,
  homeTeamId: string,
  awayTeamId: string
): EspnMediaCandidate[] {
  if (!Array.isArray(articles)) return [];
  const out: EspnMediaCandidate[] = [];
  const seen = new Set<string>();

  for (const a of articles) {
    if (!a || (a.type !== 'Media' && !a?.links?.api?.self?.href?.includes('/video/clips/'))) {
      continue;
    }
    const clipApiUrl = String(a?.links?.api?.self?.href || a?.links?.api?.video?.href || '').trim();
    if (!clipApiUrl.includes('content.core.api.espn.com/v1/video/clips/')) continue;

    const cats: any[] = Array.isArray(a.categories) ? a.categories : [];
    const hasExactEvent =
      Boolean(espnEventId) &&
      cats.some((c) => c?.type === 'event' && String(c?.eventId || '') === String(espnEventId));
    const catTeamIds = new Set(
      cats
        .filter((c) => c?.type === 'team' && c?.teamId !== undefined)
        .map((c) => String(c.teamId))
    );
    const hasBothTeams =
      Boolean(homeTeamId) &&
      Boolean(awayTeamId) &&
      catTeamIds.has(String(homeTeamId)) &&
      catTeamIds.has(String(awayTeamId));

    if (!hasExactEvent && !hasBothTeams) continue;

    const id = String(a.id || clipApiUrl);
    if (seen.has(id)) continue;
    seen.add(id);

    const isFullHighlight = cats.some(
      (c) =>
        c?.type === 'editorialindicator' &&
        /full highlight/i.test(String(c?.description || ''))
    );

    const thumb = sanitizeNewsImageUrl(a?.images?.[0]?.url) || undefined;
    out.push({
      id,
      headline: String(a.headline || 'Match Highlight').trim(),
      description: String(a.description || '').trim(),
      published: String(a.published || a.lastModified || ''),
      thumbnail: thumb,
      clipApiUrl,
      externalUrl: String(a?.links?.web?.href || '').trim() || undefined,
      categoryHint: isFullHighlight ? 'highlights' : undefined,
    });
  }
  return out;
}

export function normalizeEspnClipPayload(
  clipPayload: any,
  candidate: EspnMediaCandidate
): MatchVideoClip | null {
  const v = Array.isArray(clipPayload?.videos) ? clipPayload.videos[0] : clipPayload;
  if (!v || typeof v !== 'object') return null;
  const src = v?.links?.source || {};
  const hlsCandidate =
    src?.HLS?.cmaf?.href ||
    src?.HLS?.HD?.href ||
    src?.HLS?.href ||
    '';
  const mp4Candidate =
    src?.HD?.href ||
    src?.full?.href ||
    src?.href ||
    '';
  const hlsUrl = isAllowedHlsUpstreamUrl(hlsCandidate) ? hlsCandidate : '';
  const mp4Url = isAllowedHlsUpstreamUrl(mp4Candidate) ? mp4Candidate : '';
  if (!hlsUrl && !mp4Url) return null;

  const headline = String(v?.headline || candidate.headline || 'Match Highlight').trim();
  const description = String(v?.description || candidate.description || '').trim();
  const duration = Number(v?.duration || 0);
  return {
    id: `espn-clip-${String(v?.id || candidate.id)}`,
    headline,
    description,
    duration,
    category: candidate.categoryHint || classifyMatchVideoCategory(headline, description, duration),
    source: 'ESPN',
    thumbnail: sanitizeNewsImageUrl(v?.thumbnail) || candidate.thumbnail,
    hlsUrl: hlsUrl || undefined,
    mp4Url: mp4Url || undefined,
    externalUrl: candidate.externalUrl,
    published: String(v?.originalPublishDate || candidate.published || ''),
  };
}

export interface PlSdpMatchRef {
  matchId: string;
  homeTeamId: string;
  awayTeamId: string;
  kickoff: string;
}

export function findPlSdpMatch(
  sdpMatches: any[],
  homeName: string,
  homeShort: string,
  awayName: string,
  awayShort: string,
  matchDateIso: string
): PlSdpMatchRef | null {
  if (!Array.isArray(sdpMatches) || sdpMatches.length === 0) return null;
  const matchMs = Date.parse(matchDateIso);

  for (const m of sdpMatches) {
    if (!m?.matchId || !m?.homeTeam || !m?.awayTeam) continue;
    const hMatch =
      clubNamesMatch(homeName, m.homeTeam.name || '') ||
      clubNamesMatch(homeShort, m.homeTeam.shortName || '') ||
      clubNamesMatch(homeName, m.homeTeam.shortName || '');
    const aMatch =
      clubNamesMatch(awayName, m.awayTeam.name || '') ||
      clubNamesMatch(awayShort, m.awayTeam.shortName || '') ||
      clubNamesMatch(awayName, m.awayTeam.shortName || '');
    if (!hMatch || !aMatch) continue;

    const kickoffIso = String(m.kickoff || '').replace(' ', 'T') + (String(m.kickoff || '').includes('Z') ? '' : 'Z');
    const koMs = Date.parse(kickoffIso);
    if (Number.isFinite(matchMs) && Number.isFinite(koMs)) {
      if (Math.abs(koMs - matchMs) > 36 * 3_600_000) continue;
    }
    return {
      matchId: String(m.matchId),
      homeTeamId: String(m.homeTeam.id || ''),
      awayTeamId: String(m.awayTeam.id || ''),
      kickoff: kickoffIso,
    };
  }
  return null;
}

/**
 * Normalizes Official Premier League PulseLive video items using structured `references`
 * (`SDP_FOOTBALL_MATCH:{id}` or both `SDP_FOOTBALL_TEAM:{id}`), returning direct MediaKind `.m3u8` HLS URLs.
 */
export function normalizePlPulseLiveVideos(
  items: any[],
  sdpMatch: PlSdpMatchRef,
  matchDateIso: string
): MatchVideoClip[] {
  if (!Array.isArray(items)) return [];
  const matchMs = Date.parse(matchDateIso);
  const out: MatchVideoClip[] = [];

  for (const item of items) {
    if (!item || item.type !== 'video') continue;
    const hlsCandidate = String(item?.additionalInfo?.mediaKindStreamingUrl || '').trim();
    if (!isAllowedHlsUpstreamUrl(hlsCandidate)) continue;

    const refs: Array<{ type?: string; id?: string | number }> = Array.isArray(item.references)
      ? item.references
      : [];
    const hasMatchRef = refs.some(
      (r) => r?.type === 'SDP_FOOTBALL_MATCH' && String(r?.id || '') === sdpMatch.matchId
    );
    const teamRefIds = new Set(
      refs.filter((r) => r?.type === 'SDP_FOOTBALL_TEAM').map((r) => String(r?.id || ''))
    );
    const hasBothTeamsRef =
      Boolean(sdpMatch.homeTeamId) &&
      Boolean(sdpMatch.awayTeamId) &&
      teamRefIds.has(sdpMatch.homeTeamId) &&
      teamRefIds.has(sdpMatch.awayTeamId);
    // Avoid multi-match roundups linking 6+ matches unless this exact match is the primary pair
    const matchRefCount = refs.filter((r) => r?.type === 'SDP_FOOTBALL_MATCH').length;
    if (!hasMatchRef && !hasBothTeamsRef) continue;
    if (matchRefCount > 2) continue;

    const pubIso = String(item.date || '');
    const pubMs = Date.parse(pubIso);
    if (Number.isFinite(matchMs) && Number.isFinite(pubMs)) {
      const diffHours = (pubMs - matchMs) / 3_600_000;
      if (diffHours < -12 || diffHours > 120) continue;
    }

    const headline = String(item.title || 'Premier League Highlight').trim();
    const description = String(item.description || '').trim();
    const thumb =
      sanitizeNewsImageUrl(
        item?.leadMedia?.imageUrl || item?.imageUrl || item?.thumbnailUrl
      ) || undefined;

    out.push({
      id: `pl-${String(item.id)}`,
      headline,
      description,
      duration: Number(item.duration || 0),
      category: classifyMatchVideoCategory(headline, description, Number(item.duration || 0)),
      source: 'Premier League',
      thumbnail: thumb,
      hlsUrl: hlsCandidate,
      published: pubIso,
    });
  }
  return out;
}

export function extractDailymotionHlsClip(
  dmVideo: any,
  dmMeta: any,
  matchDateIso: string,
  homeAliases: string[],
  awayAliases: string[]
): MatchVideoClip | null {
  if (!dmVideo || !dmVideo.id || !dmMeta || dmMeta.error) return null;
  const hlsCandidate = String(dmMeta?.qualities?.auto?.[0]?.url || '').trim();
  if (!isAllowedHlsUpstreamUrl(hlsCandidate)) return null;

  const title = String(dmVideo.title || dmMeta.title || '').trim();
  const createdSec = Number(dmVideo.created_time || 0);
  const pubIso = createdSec > 0 ? new Date(createdSec * 1000).toISOString() : '';
  if (!matchVideoMatchesFixture(title, '', pubIso, matchDateIso, homeAliases, awayAliases)) {
    return null;
  }

  const duration = Number(dmVideo.duration || dmMeta.duration || 0);
  const ownerName = String(dmVideo['owner.username'] || dmVideo.owner || 'Broadcast').trim();
  return {
    id: `dm-${String(dmVideo.id)}`,
    headline: title,
    description: '',
    duration,
    category: classifyMatchVideoCategory(title, '', duration),
    source: ownerName,
    thumbnail: sanitizeNewsImageUrl(dmVideo.thumbnail_480_url || dmMeta?.posters?.['480']) || undefined,
    hlsUrl: hlsCandidate,
    externalUrl: `https://www.dailymotion.com/video/${String(dmVideo.id)}`,
    published: pubIso,
  };
}

export function classifyMatchVideoCategory(
  headline: string,
  description = '',
  durationSec = 0
): MatchVideoCategory {
  const text = `${headline} ${description}`.toLowerCase();
  if (
    /\b(extended|full\s*match|all\s*goals|mini[\s-]?match|comprehensive|90\s*min)\b/i.test(text)
  ) {
    return 'extended';
  }
  if (/\b(highlights?|recap|resumen|r[eé]sum[eé]|compacto|sintesi)\b/i.test(text)) {
    return 'highlights';
  }
  if (
    /\b(rueda de prensa|press\s*conference|post[\s-]?match|reacts?|reaction|interview|makes?\s+a\b.*\bstop|great\s+save|penalty\s+save|red\s+card|tactical)\b/i.test(
      text
    )
  ) {
    return 'analysis';
  }
  if (
    /\b(goal|goals|own\s*goal|penalty|equalis|equaliz|opener|winner|slots?\s*in|scoresheet|scores?|strikes?|drills?|curls?|heads?|header|volley|tap[\s-]?in|nets?|ahead|brings?\s+\w+\s+level|pulls?\s+one\s+back|doubles?\s+\w+['’]?s?\s+lead|gets?\s+on\s+the\s+scoresheet)\b/i.test(
      text
    ) ||
    (/\b\d+\s*-\s*\d+\b/.test(text) && (durationSec === 0 || durationSec <= 180))
  ) {
    return 'goal';
  }
  return 'analysis';
}

const TEAM_ALIAS_STOPWORDS = new Set([
  'fc',
  'cf',
  'sc',
  'ac',
  'as',
  'afc',
  'ssc',
  'rc',
  'cd',
  'ud',
  'sv',
  'tsg',
  'vfb',
  'vfl',
  'rb',
  'fsv',
  '1',
  'real',
  'club',
  'city',
  'united',
  'town',
  'athletic',
  'sporting',
  'olympique',
  'borussia',
  'eintracht',
]);

const EXPLICIT_CLUB_ALIASES: Record<string, string[]> = {
  'man utd': ['manchester united', 'man united', 'man utd'],
  'manchester united': ['manchester united', 'man united', 'man utd'],
  'man city': ['manchester city', 'man city'],
  'manchester city': ['manchester city', 'man city'],
  'nottm forest': ['nottingham forest', 'nottm forest'],
  'nottingham forest': ['nottingham forest', 'nottm forest'],
  'c palace': ['crystal palace', 'c palace'],
  'crystal palace': ['crystal palace', 'c palace'],
  wolves: ['wolverhampton wanderers', 'wolverhampton', 'wolves'],
  spurs: ['tottenham hotspur', 'tottenham', 'spurs'],
  tottenham: ['tottenham hotspur', 'tottenham', 'spurs'],
  brighton: ['brighton hove albion', 'brighton and hove albion', 'brighton'],
  ipswich: ['ipswich town', 'ipswich'],
  bournemouth: ['afc bournemouth', 'bournemouth', 'b mouth', 'bmouth'],
  'afc bournemouth': ['afc bournemouth', 'bournemouth', 'b mouth', 'bmouth'],
  newcastle: ['newcastle united', 'newcastle'],
  'west ham': ['west ham united', 'west ham'],
  'aston villa': ['aston villa'],
  atletico: ['atletico madrid', 'atletico de madrid', 'atletico'],
  'atletico madrid': ['atletico madrid', 'atletico de madrid', 'atletico'],
  'real madrid': ['real madrid'],
  barcelona: ['fc barcelona', 'barcelona', 'barca'],
  'inter milan': ['inter milan', 'internazionale', 'inter'],
  internazionale: ['inter milan', 'internazionale', 'inter'],
  'ac milan': ['ac milan', 'milan'],
  psg: ['paris saint germain', 'paris saint-germain', 'psg'],
  'paris saint germain': ['paris saint germain', 'paris saint-germain', 'psg'],
  bayern: ['bayern munich', 'bayern munchen', 'bayern'],
  'bayern munich': ['bayern munich', 'bayern munchen', 'bayern'],
  dortmund: ['borussia dortmund', 'dortmund', 'bvb'],
  leipzig: ['rb leipzig', 'leipzig'],
  stuttgart: ['vfb stuttgart', 'stuttgart'],
  freiburg: ['sc freiburg', 'sport club freiburg', 'freiburg'],
  hoffenheim: ['tsg hoffenheim', 'hoffenheim'],
  'union berlin': ['union berlin', '1 fc union berlin'],
};

export function buildTeamMatchAliases(
  name: string,
  shortName = '',
  abbreviation = ''
): string[] {
  const out = new Set<string>();
  const addCandidate = (raw: string) => {
    const clean = normalizePlayerLookupKey(raw);
    if (!clean || clean.length < 3 || TEAM_ALIAS_STOPWORDS.has(clean)) return;
    out.add(clean);
    const extras = EXPLICIT_CLUB_ALIASES[clean];
    if (extras) {
      for (const e of extras) out.add(normalizePlayerLookupKey(e));
    }
  };

  addCandidate(name);
  addCandidate(shortName);

  // Also add stripped versions (removing common prefixes/suffixes like FC, United, Town, City, CF)
  for (const raw of [name, shortName]) {
    const clean = normalizePlayerLookupKey(raw);
    if (!clean) continue;
    const extras = EXPLICIT_CLUB_ALIASES[clean];
    if (extras) {
      for (const e of extras) out.add(normalizePlayerLookupKey(e));
    }
    const stripped = clean
      .replace(/^(fc|cf|sc|ac|as|afc|ssc|rc|cd|ud|sv|tsg|vfb|vfl|rb|fsv|sport club)\s+/g, '')
      .replace(/\s+(fc|cf|sc|ac|hotspur|albion|wanderers|town|rovers)$/g, '')
      .trim();
    if (stripped && stripped.length >= 4 && !TEAM_ALIAS_STOPWORDS.has(stripped)) {
      out.add(stripped);
    }
  }

  // Only include 3-char abbreviation if it's unambiguous >= 4 chars (avoid matching 'ARS' inside unrelated words, though word boundaries protect)
  const cleanAbbr = normalizePlayerLookupKey(abbreviation);
  if (cleanAbbr.length >= 4 && !TEAM_ALIAS_STOPWORDS.has(cleanAbbr)) {
    out.add(cleanAbbr);
  }

  return Array.from(out).filter(Boolean);
}

export function matchVideoMatchesFixture(
  title: string,
  description: string,
  publishedIso: string,
  matchDateIso: string,
  homeAliases: string[],
  awayAliases: string[]
): boolean {
  if (homeAliases.length === 0 || awayAliases.length === 0) return false;
  const pubMs = Date.parse(publishedIso);
  const matchMs = Date.parse(matchDateIso);
  if (Number.isFinite(pubMs) && Number.isFinite(matchMs)) {
    const diffHours = (pubMs - matchMs) / 3_600_000;
    if (diffHours < -12 || diffHours > 120) return false;
  }

  const hay = normalizePlayerLookupKey(`${title} ${description}`);
  if (!hay) return false;

  const hasMatch = (aliases: string[]) =>
    aliases.some((alias) => {
      if (!alias) return false;
      const re = new RegExp(`(?:^|\\s)${escapeRegexLiteral(alias)}(?:$|\\s)`);
      return re.test(hay);
    });

  return hasMatch(homeAliases) && hasMatch(awayAliases);
}

export function mergeAndSortMatchVideos(
  clips: MatchVideoClip[],
  matchState: MatchState
): MatchVideoClip[] {
  const seenKey = new Set<string>();
  const deduped: MatchVideoClip[] = [];

  for (const clip of clips) {
    if (!clip.hlsUrl && !clip.mp4Url) continue;
    const key = `${clip.source.toLowerCase()}:${normalizePlayerLookupKey(clip.headline).slice(0, 64)}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    deduped.push(clip);
  }

  const categoryRankLive: Record<MatchVideoCategory, number> = {
    goal: 0,
    highlights: 1,
    extended: 2,
    analysis: 3,
  };
  const categoryRankPost: Record<MatchVideoCategory, number> = {
    highlights: 0,
    extended: 1,
    goal: 2,
    analysis: 3,
  };
  const rankMap = matchState === 'post' ? categoryRankPost : categoryRankLive;

  return deduped.sort((a, b) => {
    const r = rankMap[a.category] - rankMap[b.category];
    if (r !== 0) return r;
    const aHls = a.hlsUrl ? 0 : 1;
    const bHls = b.hlsUrl ? 0 : 1;
    if (aHls !== bHls) return aHls - bHls;
    const ta = Date.parse(a.published || '') || 0;
    const tb = Date.parse(b.published || '') || 0;
    return tb - ta;
  });
}

export function resolveManualQualityLevel(
  levels: Array<{ height?: number; width?: number; bitrate?: number }>,
  targetHeight: number | null
): number {
  if (targetHeight === null || !Number.isFinite(targetHeight) || levels.length === 0) {
    return -1;
  }
  let exactIdx = -1;
  let exactBitrate = -1;
  let closestIdx = -1;
  let closestDiff = Number.POSITIVE_INFINITY;

  for (let i = 0; i < levels.length; i++) {
    const lvl = levels[i];
    const h = lvl.height || Math.round((lvl.width || 0) * 0.5625);
    if (!h) continue;
    const br = lvl.bitrate || 0;
    if (h === targetHeight && br >= exactBitrate) {
      exactIdx = i;
      exactBitrate = br;
    }
    const diff = Math.abs(h - targetHeight);
    if (diff < closestDiff) {
      closestDiff = diff;
      closestIdx = i;
    }
  }

  return exactIdx >= 0 ? exactIdx : closestIdx;
}

function parseMinuteNumeric(minuteStr: string): number {
  const m = (minuteStr || '').match(/(\d+)(?:\+(\d+))?/);
  if (!m) return 0;
  return Number(m[1] || 0) + Number(m[2] || 0);
}

/**
 * Multi-signal goal extraction modeled on GoalHighlighter.AI:
 * combines scoreboard score-delta progression, shot/save/commentary density fusion,
 * temporal alignment, and direct clip matching into 18s goal highlight windows.
 */
export function extractGoalHighlighterMoments(
  detail: MatchDetailPayload,
  clips: MatchVideoClip[] = []
): GoalHighlightMoment[] {
  const scoringEvents = [...(detail.keyEvents || [])]
    .filter((k) => k.kind === 'goal' || k.kind === 'penalty' || k.kind === 'own-goal')
    .sort((a, b) => parseMinuteNumeric(a.minute) - parseMinuteNumeric(b.minute));

  if (scoringEvents.length === 0) return [];

  const maxMinute = Math.max(
    90,
    ...scoringEvents.map((e) => parseMinuteNumeric(e.minute)),
    ...(detail.commentary || []).map((c) => parseMinuteNumeric(c.minute))
  );

  let homeScore = 0;
  let awayScore = 0;

  return scoringEvents.map((ev, idx) => {
    const scoreBefore = `${homeScore}-${awayScore}`;
    const isHome =
      ev.isHomeTeam !== undefined
        ? Boolean(ev.isHomeTeam)
        : ev.teamName
          ? ev.teamName === detail.home.shortName || ev.teamName === detail.home.name
          : true;
    const teamSide: 'home' | 'away' = isHome ? 'home' : 'away';
    if (isHome) homeScore += 1;
    else awayScore += 1;
    const scoreAfter = `${homeScore}-${awayScore}`;

    const minNum = parseMinuteNumeric(ev.minute);
    const scorer = ev.playerName || (isHome ? detail.home.shortName : detail.away.shortName);
    const scorerParts = normalizePlayerLookupKey(scorer).split(' ').filter((w) => w.length >= 3);
    const assistMatch = ev.text.match(/Assisted by ([^.,]+)/i);
    const assist = assistMatch ? assistMatch[1].trim() : undefined;

    const nearbyPlays = (detail.commentary || []).filter((c) => {
      const cm = parseMinuteNumeric(c.minute);
      return Math.abs(cm - minNum) <= 2;
    });
    const hasIntensitySpike = nearbyPlays.some(
      (c) =>
        c.kind === 'shot-on' ||
        c.kind === 'shot-off' ||
        c.kind === 'save' ||
        c.kind === 'goal' ||
        c.kind === 'penalty' ||
        c.kind === 'var'
    );

    const matchedClip = clips.find((clip) => {
      if (clip.category !== 'goal') return false;
      const hay = normalizePlayerLookupKey(`${clip.headline} ${clip.description}`);
      if (scorerParts.length > 0 && scorerParts.some((part) => hay.includes(part))) return true;
      return ev.minute ? clip.headline.includes(ev.minute) : false;
    });

    const signals = ['Score Delta'];
    if (ev.kind === 'penalty') signals.push('Penalty');
    else if (ev.kind === 'own-goal') signals.push('Own Goal');
    else signals.push('Scoring Play');
    if (hasIntensitySpike) signals.push('Event Fusion');
    if (matchedClip) signals.push('Direct Clip');

    const confidence = Math.min(
      99,
      86 + (hasIntensitySpike ? 6 : 0) + (ev.playerName ? 3 : 0) + (matchedClip ? 4 : 0)
    );

    return {
      id: ev.id || `gh-${idx}-${minNum}`,
      minute: ev.minute || `${minNum}'`,
      minuteNum: minNum,
      scoreBefore,
      scoreAfter,
      scorer,
      assist,
      teamSide,
      teamName: isHome ? detail.home.shortName : detail.away.shortName,
      confidence,
      signals,
      windowDurationSec: 18,
      timelineProgress: Number(Math.min(0.96, Math.max(0.04, minNum / maxMinute)).toFixed(3)),
      wallclock: ev.wallclock,
      matchedClipId: matchedClip?.id,
    };
  });
}


