export type LeagueSlug =
  | 'eng.1'
  | 'esp.1'
  | 'ita.1'
  | 'ger.1'
  | 'fra.1'
  | 'uefa.champions'
  | 'uefa.europa'
  | 'usa.1';

export interface LeagueConfig {
  slug: LeagueSlug;
  name: string;
  shortName: string;
  country: string;
  code: string;
  logoUrl: string;
}

export type MatchState = 'pre' | 'in' | 'post';

export interface TeamRef {
  id: string;
  name: string;
  shortName: string;
  abbreviation: string;
  logo: string;
  score: string;
  isHome: boolean;
  winner: boolean;
  form?: string;
  redCards?: number;
}

export interface MatchListItem {
  id: string;
  league: LeagueSlug;
  leagueName: string;
  leagueShort: string;
  leagueCode: string;
  date: string;
  state: MatchState;
  statusDetail: string;
  statusShort: string;
  clock: string;
  period: number;
  venue: string;
  home: TeamRef;
  away: TeamRef;
  keyGoals: Array<{
    minute: string;
    player: string;
    teamId: string;
    isPenalty: boolean;
    isOwnGoal: boolean;
  }>;
  redCards: Array<{
    minute: string;
    player: string;
    teamId: string;
  }>;
}

export type CommentaryKind =
  | 'goal'
  | 'own-goal'
  | 'penalty'
  | 'yellow'
  | 'red'
  | 'sub'
  | 'shot-on'
  | 'shot-off'
  | 'save'
  | 'corner'
  | 'foul'
  | 'offside'
  | 'var'
  | 'whistle'
  | 'delay'
  | 'info';

export type CommentaryFilter = 'all' | 'key' | 'goals' | 'cards' | 'shots' | 'subs';

export interface CommentaryItem {
  id: string;
  sequence: number;
  minute: string;
  clockValue: number;
  text: string;
  shortText?: string;
  kind: CommentaryKind;
  isKey: boolean;
  teamName?: string;
  isHomeTeam?: boolean;
  playerName?: string;
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  wallclock?: string;
}

export interface PlayerStatMap {
  goals: number;
  assists: number;
  shots: number;
  shotsOnTarget: number;
  yellowCards: number;
  redCards: number;
  foulsCommitted: number;
  foulsSuffered: number;
  offsides: number;
  ownGoals: number;
  saves?: number;
  goalsConceded?: number;
}

export interface MatchPlayer {
  id: string;
  name: string;
  shortName: string;
  jersey: string;
  position: string;
  positionFull: string;
  formationPlace: number;
  starter: boolean;
  subbedIn: boolean;
  subbedOut: boolean;
  isCaptain?: boolean;
  headshot?: string;
  stats: PlayerStatMap;
  pitchX?: number;
  pitchY?: number;
}

export interface MatchTeamRoster {
  teamId: string;
  name: string;
  abbreviation: string;
  logo: string;
  formation: string;
  manager?: string;
  starters: MatchPlayer[];
  bench: MatchPlayer[];
}

export interface MatchStatRow {
  key: string;
  label: string;
  homeValue: string;
  awayValue: string;
  homeNum: number;
  awayNum: number;
  isPercent?: boolean;
}

export interface RecentFormGame {
  id: string;
  date: string;
  opponentName: string;
  opponentAbbr: string;
  opponentLogo: string;
  score: string;
  isHome: boolean;
  result: 'W' | 'D' | 'L';
  competition: string;
}

export interface TeamFormGroup {
  teamId: string;
  teamAbbr: string;
  teamName: string;
  teamLogo: string;
  games: RecentFormGame[];
}

export type MatchTab = 'feed' | 'live' | 'videos' | 'preview' | 'lineups' | 'squads' | 'stats' | 'table' | 'form' | 'h2h';

export interface MatchOdds {
  provider: string;
  details: string;
  overUnder?: number;
  homeMoneyLine?: number;
  drawMoneyLine?: number;
  awayMoneyLine?: number;
  homeProb: number; // 0..100 normalized
  drawProb: number; // 0..100 normalized
  awayProb: number; // 0..100 normalized
}

export interface TeamLeader {
  category: string;
  playerId: string;
  name: string;
  shortName: string;
  jersey: string;
  position: string;
  displayValue: string;
  shortValue: string;
}

export interface MatchNewsItem {
  id: string;
  headline: string;
  description: string;
  published: string;
  url: string;
}

export interface H2HSummary {
  summary: string;
  seriesScore: string;
  homeWins: number;
  draws: number;
  awayWins: number;
  total: number;
}

export interface SquadPlayer {
  id: string;
  name: string;
  shortName: string;
  jersey: string;
  position: string;
  positionGroup: 'GK' | 'DEF' | 'MID' | 'FWD';
  age?: number;
  nationality?: string;
  height?: string;
  headshot?: string;
}

export interface PlayerSeasonSplit {
  competition: string;
  starts: number;
  goals: number;
  assists: number;
  shots: number;
  shotsOnTarget: number;
  yellowCards: number;
  redCards: number;
  foulsCommitted: number;
  foulsSuffered: number;
  offsides: number;
}

export interface PlayerCareerSeason {
  season: string;
  teamId?: string;
  teamName?: string;
  competition: string;
  starts: number;
  goals: number;
  assists: number;
  shots: number;
  shotsOnTarget: number;
  yellowCards: number;
  redCards: number;
}

export interface PlayerCareerClub {
  name: string;
  from: string;
  to: string;
  appearances?: string;
  goals?: string;
  isNationalTeam: boolean;
}

export interface PlayerRecentGame {
  id: string;
  date: string;
  opponentName: string;
  opponentAbbr: string;
  opponentLogo: string;
  score: string;
  isHome: boolean;
  result: 'W' | 'D' | 'L';
  competition: string;
  goals: number;
  assists: number;
  shots: number;
  shotsOnTarget: number;
  yellowCards: number;
  redCards: number;
}

export interface PlayerProfilePayload {
  id: string;
  league: LeagueSlug;
  name: string;
  shortName: string;
  jersey: string;
  position: string;
  teamId?: string;
  teamName?: string;
  teamLogo?: string;
  headshot?: string;
  description?: string;
  bio?: string;
  age?: number;
  dob?: string;
  height?: string;
  weight?: string;
  nationality?: string;
  seasonSplits: PlayerSeasonSplit[];
  careerSeasons: PlayerCareerSeason[];
  careerClubs: PlayerCareerClub[];
  recentGames: PlayerRecentGame[];
  available: boolean;
  updatedAt: string;
}

export interface TeamFixtureItem {
  id: string;
  date: string;
  opponentName: string;
  opponentAbbr: string;
  opponentLogo: string;
  isHome: boolean;
  state: MatchState;
  statusShort: string;
  homeScore: string;
  awayScore: string;
  result?: 'W' | 'D' | 'L';
  competition: string;
}

export interface TeamProfilePayload {
  id: string;
  league: LeagueSlug;
  leagueName: string;
  name: string;
  shortName: string;
  abbreviation: string;
  logo: string;
  nickname?: string;
  venue?: string;
  city?: string;
  founded?: string;
  manager?: string;
  summary?: string;
  recordSummary: string;
  standingSummary: string;
  squad: SquadPlayer[];
  fixtures: TeamFixtureItem[];
  available?: boolean;
  updatedAt: string;
}

export interface H2HMeeting {
  id: string;
  date: string;
  homeName: string;
  awayName: string;
  homeScore: string;
  awayScore: string;
  competition: string;
}

export interface StandingEntry {
  rank: number;
  teamId: string;
  name: string;
  shortName: string;
  abbreviation: string;
  logo: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
  zoneLabel?: string;
  zoneColor?: string;
  form?: string[];
}

export interface StandingsGroup {
  name: string;
  entries: StandingEntry[];
}

export interface MatchDetailPayload {
  id: string;
  league: LeagueSlug;
  leagueName: string;
  leagueShort: string;
  date: string;
  state: MatchState;
  statusDetail: string;
  statusShort: string;
  clock: string;
  period: number;
  venue: string;
  city: string;
  country: string;
  broadcasts: string[];
  home: TeamRef;
  away: TeamRef;
  commentary: CommentaryItem[];
  keyEvents: CommentaryItem[];
  rosters: {
    home: MatchTeamRoster | null;
    away: MatchTeamRoster | null;
  };
  stats: MatchStatRow[];
  form: {
    home: TeamFormGroup | null;
    away: TeamFormGroup | null;
  };
  headToHead: H2HMeeting[];
  h2hSummary?: H2HSummary | null;
  odds?: MatchOdds | null;
  leaders: {
    home: TeamLeader[];
    away: TeamLeader[];
  };
  news: MatchNewsItem[];
  videos?: MatchVideoClip[];
  seasonStats: MatchStatRow[];
  records: {
    home?: string;
    away?: string;
    homePoints?: string;
    awayPoints?: string;
  };
  updatedAt: string;
  stale?: boolean;
}

export interface ScoresResponse {
  date: string;
  league: string;
  matches: MatchListItem[];
  liveCount: number;
  updatedAt: string;
  stale?: boolean;
  leaguesWithErrors?: string[];
}

export interface StandingsResponse {
  league: LeagueSlug;
  leagueName: string;
  leagueShort: string;
  seasonName: string;
  groups: StandingsGroup[];
  updatedAt: string;
  stale?: boolean;
}

export interface DateTab {
  key: string; // YYYYMMDD
  label: string; // Today, Yesterday, Tomorrow, or weekday
  dayNum: string; // 20
  monthShort: string; // Dec
  isToday: boolean;
}

export type NewsSource = 'ESPN' | 'BBC Sport';

export interface NewsArticle {
  id: string;
  headline: string;
  description: string;
  published: string;
  url: string;
  image?: string;
  source: NewsSource;
  league?: LeagueSlug | 'all';
  leagueLabel?: string;
  isVideo?: boolean;
  categories?: string[];
}

export interface NewsClubCategory {
  id: string;
  name: string;
  shortName: string;
  league: LeagueSlug;
  logoUrl: string;
  group: 'top6' | 'more';
  aliases: string[];
}

export type NewsCategoryTarget =
  | { kind: 'team'; id: string; league: LeagueSlug }
  | { kind: 'league'; league: LeagueSlug }
  | { kind: 'bbc' };

export interface NewsCategoryHighlight {
  key: string;
  kind: 'team' | 'league' | 'bbc';
  id: string;
  name: string;
  shortName: string;
  league?: LeagueSlug;
  logoUrl?: string;
  group: 'top6' | 'competitions' | 'more';
  latest: NewsArticle | null;
  count: number;
}

export interface NewsCategoriesResponse {
  top6: NewsCategoryHighlight[];
  competitions: NewsCategoryHighlight[];
  more: NewsCategoryHighlight[];
  updatedAt: string;
  stale?: boolean;
}

export interface NewsResponse {
  league: 'all' | 'bbc' | LeagueSlug;
  teamId?: string;
  teamName?: string;
  articles: NewsArticle[];
  total: number;
  sources: NewsSource[];
  updatedAt: string;
  stale?: boolean;
}

export type MatchVideoCategory = 'goal' | 'highlights' | 'extended' | 'analysis';

export interface MatchVideoDrmConfig {
  scheme: 'widevine' | 'playready' | 'clearkey';
  license: string;
  licenseDataUri?: string;
  keys?: Array<{
    kid: string;
    k: string;
    kidHex?: string;
    kHex?: string;
  }>;
}

export interface MatchVideoClip {
  id: string;
  headline: string;
  description: string;
  duration: number;
  category: MatchVideoCategory;
  source: string;
  thumbnail?: string;
  hlsUrl?: string;
  mp4Url?: string;
  externalUrl?: string;
  published?: string;
  mediaKind?: 'hls' | 'dash' | 'progressive' | 'embed' | 'rtmp' | 'rtsp' | 'unknown';
  drm?: MatchVideoDrmConfig | null;
  cricifyMeta?: {
    slug?: string;
    eventType?: string;
    eventCat?: string;
    startTime?: string;
    endTime?: string;
    geo?: string | null;
    formats?: Array<{ title: string; geo?: string | null }>;
  };
}

export interface CricifyMatchContextChannel {
  id: string;
  title: string;
  slug: string;
  channelLogo: string;
  category: string;
  matchReason: string;
}

export interface CricifyMatchContextEvent {
  id: string;
  slug?: string;
  title: string;
  eventLogo: string;
  eventInfo: string;
  eventType: string;
  eventCat: string;
  teamAName: string;
  teamALogo: string;
  teamBName: string;
  teamBLogo: string;
  startTime: string;
  endTime: string;
  geo?: string | null;
  formats?: Array<{ title: string; geo?: string | null }>;
  matchReason: string;
}

export interface MatchVideosCricifyContext {
  matchedEvents: CricifyMatchContextEvent[];
  broadcasterChannels: CricifyMatchContextChannel[];
  playlistCategories: Array<{ id: string; title: string; slug: string }>;
  totalSportsChannels: number;
}

export interface GoalHighlightMoment {
  id: string;
  minute: string;
  minuteNum: number;
  scoreBefore: string;
  scoreAfter: string;
  scorer: string;
  assist?: string;
  teamSide: 'home' | 'away';
  teamName: string;
  confidence: number;
  signals: string[];
  windowDurationSec: number;
  timelineProgress: number;
  wallclock?: string;
  matchedClipId?: string;
}

export interface MatchVideosResponse {
  eventId: string;
  league: LeagueSlug;
  videos: MatchVideoClip[];
  goalHighlights?: GoalHighlightMoment[];
  cricify?: MatchVideosCricifyContext;
  updatedAt: string;
}

export interface LiveChannel {
  id: string;
  name: string;
  shortName: string;
  category: string;
  description: string;
  logoUrl?: string;
  streamUrl: string;
  directCors?: boolean;
  isLive24x7: boolean;
  keywords?: string[];
}

export interface LiveStreamsResponse {
  channels: LiveChannel[];
  updatedAt: string;
}

