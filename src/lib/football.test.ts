import test from 'node:test';
import assert from 'node:assert/strict';
import {
  americanOddsToProbability,
  articleMatchesClub,
  assignTacticalPositions,
  buildDateStrip,
  buildHlsProxyUrl,
  buildTeamMatchAliases,
  calculateThreeWayProbabilities,
  classifyCommentaryEvent,
  classifyMatchVideoCategory,
  clubNamesMatch,
  computeMatchDetailSignature,
  extractDailymotionHlsClip,
  extractEspnMediaArticlesForMatch,
  extractGoalHighlighterMoments,
  filterCommentary,
  findMatchingBbcEventUrn,
  findPlSdpMatch,
  formatCountdown,
  formatRelativeTime,
  getAdaptiveMatchTtlMs,
  getAvailableMatchTabs,
  getDefaultMatchTab,
  getNewsCacheKey,
  isAllowedHlsUpstreamUrl,
  isEspnSummaryVideoForMatch,
  isInLineupWindow,
  isValidDateKey,
  isValidEventId,
  isValidLeagueSlug,
  LEAGUE_MAP,
  LIVE_FOOTBALL_CHANNELS,
  matchVideoMatchesFixture,
  mergeAndDedupeNews,
  mergeAndSortMatchVideos,
  NEWS_MORE_CLUBS,
  NEWS_TOP6_CLUBS,
  normalizeBbcLineups,
  normalizeEspnClipPayload,
  normalizeEspnNews,
  normalizePlPulseLiveVideos,
  normalizeScoreboard,
  normalizeStandings,
  normalizeSummary,
  normalizeTeamProfile,
  parseBbcRssNews,
  parseEspnAthleteCareerSeasons,
  parseEspnAthleteGameLog,
  parseEspnAthleteSplits,
  parseFormationLines,
  parseWikidataCareerClubs,
  pickChannelForMatch,
  playerMatchesName,
  resolveManualQualityLevel,
  rewriteHlsManifest,
  sanitizeImageUrl,
  sanitizeNewsImageUrl,
  sanitizeNewsUrl,
  sanitizePortraitUrl,
} from './football';
import type { CommentaryItem, MatchDetailPayload, MatchPlayer } from './types';

test('validation helpers strictly allow valid league slugs, event ids, and dates', () => {
  assert.equal(isValidLeagueSlug('eng.1'), true);
  assert.equal(isValidLeagueSlug('uefa.champions'), true);
  assert.equal(isValidLeagueSlug('../../../etc/passwd'), false);
  assert.equal(isValidEventId('401878739'), true);
  assert.equal(isValidEventId('401878739?foo=bar'), false);
  assert.equal(isValidDateKey('20261220'), true);
  assert.equal(isValidDateKey('2026-12-20'), false);
});

test('sanitizeImageUrl blocks javascript and data URLs', () => {
  assert.equal(sanitizeImageUrl('https://a.espncdn.com/i/teamlogos/soccer/500/359.png'), 'https://a.espncdn.com/i/teamlogos/soccer/500/359.png');
  assert.equal(sanitizeImageUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeImageUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(sanitizeImageUrl(''), '');
});

test('classifyCommentaryEvent maps key soccer play types accurately', () => {
  assert.equal(classifyCommentaryEvent('goal', 'Goal! Brighton 1, Ipswich 0.'), 'goal');
  assert.equal(classifyCommentaryEvent('own-goal', 'Own Goal by John.'), 'own-goal');
  assert.equal(classifyCommentaryEvent('yellow-card', 'Shown the yellow card.'), 'yellow');
  assert.equal(classifyCommentaryEvent('red-card', 'Sent off!'), 'red');
  assert.equal(classifyCommentaryEvent('substitution', 'Substitution, Brighton.'), 'sub');
  assert.equal(classifyCommentaryEvent('shot-on-target', 'Attempt saved.'), 'shot-on');
  assert.equal(classifyCommentaryEvent('shot-off-target', 'Attempt missed.'), 'shot-off');
  assert.equal(classifyCommentaryEvent('corner-awarded', 'Corner, Arsenal.'), 'corner');
});

test('filterCommentary filters by goals, cards, shots, subs, and key events', () => {
  const sample: CommentaryItem[] = [
    { id: '1', sequence: 1, minute: "10'", clockValue: 600, text: 'Goal!', kind: 'goal', isKey: true },
    { id: '2', sequence: 2, minute: "14'", clockValue: 840, text: 'Yellow card', kind: 'yellow', isKey: true },
    { id: '3', sequence: 3, minute: "18'", clockValue: 1080, text: 'Attempt saved', kind: 'shot-on', isKey: false },
    { id: '4', sequence: 4, minute: "25'", clockValue: 1500, text: 'Corner awarded', kind: 'corner', isKey: false },
    { id: '5', sequence: 5, minute: "60'", clockValue: 3600, text: 'Sub on', kind: 'sub', isKey: true },
  ];

  assert.equal(filterCommentary(sample, 'all').length, 5);
  assert.equal(filterCommentary(sample, 'goals').length, 1);
  assert.equal(filterCommentary(sample, 'cards').length, 1);
  assert.equal(filterCommentary(sample, 'shots').length, 2); // shot-on + goal
  assert.equal(filterCommentary(sample, 'subs').length, 1);
  assert.equal(filterCommentary(sample, 'key').length, 3);
});

test('parseFormationLines handles standard and fallback formations', () => {
  assert.deepEqual(parseFormationLines('4-2-3-1', 10), [4, 2, 3, 1]);
  assert.deepEqual(parseFormationLines('3-4-2-1', 10), [3, 4, 2, 1]);
  assert.deepEqual(parseFormationLines('4-3-3', 10), [4, 3, 3]);
  assert.deepEqual(parseFormationLines('invalid', 10), [4, 4, 2]);
});

test('assignTacticalPositions assigns unique in-bounds coordinates for full XI', () => {
  const makePlayer = (id: string, pos: string, place: number): MatchPlayer => ({
    id,
    name: `Player ${id}`,
    shortName: `P.${id}`,
    jersey: id,
    position: pos,
    positionFull: pos,
    formationPlace: place,
    starter: true,
    subbedIn: false,
    subbedOut: false,
    stats: {
      goals: 0,
      assists: 0,
      shots: 0,
      shotsOnTarget: 0,
      yellowCards: 0,
      redCards: 0,
      foulsCommitted: 0,
      foulsSuffered: 0,
      offsides: 0,
      ownGoals: 0,
    },
  });

  const starters = [
    makePlayer('1', 'G', 1),
    makePlayer('2', 'RB', 2),
    makePlayer('3', 'LB', 3),
    makePlayer('4', 'CD-L', 6),
    makePlayer('5', 'CD-R', 5),
    makePlayer('6', 'DM', 4),
    makePlayer('8', 'DM', 8),
    makePlayer('7', 'AM-R', 7),
    makePlayer('10', 'AM', 10),
    makePlayer('11', 'AM-L', 11),
    makePlayer('9', 'F', 9),
  ];

  const placed = assignTacticalPositions(starters, '4-2-3-1');
  assert.equal(placed.length, 11);
  const gk = placed.find((p) => p.position === 'G')!;
  assert.equal(gk.pitchX, 50);
  assert.equal(gk.pitchY, 89);

  for (const p of placed) {
    assert.ok(typeof p.pitchX === 'number' && p.pitchX >= 5 && p.pitchX <= 95);
    assert.ok(typeof p.pitchY === 'number' && p.pitchY >= 10 && p.pitchY <= 95);
  }
  const striker = placed.find((p) => p.position === 'F')!;
  assert.ok((striker.pitchY ?? 100) < (gk.pitchY ?? 0), 'Striker should be ahead of goalkeeper');
});

test('buildDateStrip produces 7 days centered on target date', () => {
  const tabs = buildDateStrip('20261220', 3);
  assert.equal(tabs.length, 7);
  assert.equal(tabs[3].key, '20261220');
  assert.equal(tabs[3].label, 'Today');
  assert.equal(tabs[2].label, 'Yest');
  assert.equal(tabs[4].label, 'Tom');
});

test('normalizeScoreboard and normalizeStandings map ESPN schema safely', () => {
  const rawSb = {
    events: [
      {
        id: '401878739',
        date: '2026-12-20T14:00Z',
        competitions: [
          {
            status: { displayClock: "45'+4'", period: 1, type: { state: 'in', shortDetail: 'HT', description: 'Halftime' } },
            venue: { fullName: 'Amex Stadium' },
            competitors: [
              { homeAway: 'home', score: '1', winner: false, team: { id: '331', displayName: 'Brighton', abbreviation: 'BHA', logo: 'https://a.espncdn.com/331.png' } },
              { homeAway: 'away', score: '0', winner: false, team: { id: '373', displayName: 'Ipswich', abbreviation: 'IPS', logo: 'https://a.espncdn.com/373.png' } },
            ],
            details: [
              { clock: { displayValue: "36'" }, scoringPlay: true, team: { id: '331' }, athletesInvolved: [{ shortName: 'D. Gómez' }] },
            ],
          },
        ],
      },
    ],
  };

  const matches = normalizeScoreboard(rawSb, LEAGUE_MAP['eng.1']);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].home.abbreviation, 'BHA');
  assert.equal(matches[0].home.score, '1');
  assert.equal(matches[0].keyGoals[0].player, 'D. Gómez');

  const rawStandings = {
    children: [
      {
        name: '2026-27 Premier League',
        standings: {
          seasonDisplayName: '2026-27 English Premier League',
          entries: [
            {
              team: { id: '359', displayName: 'Arsenal', abbreviation: 'ARS' },
              note: { description: 'Champions League', color: '#81D6AC' },
              stats: [
                { name: 'rank', value: 1 },
                { name: 'gamesPlayed', value: 15 },
                { name: 'wins', value: 10 },
                { name: 'ties', value: 4 },
                { name: 'losses', value: 1 },
                { name: 'pointsFor', value: 25 },
                { name: 'pointsAgainst', value: 12 },
                { name: 'pointDifferential', value: 13 },
                { name: 'points', value: 34 },
              ],
            },
          ],
        },
      },
    ],
  };

  const table = normalizeStandings(rawStandings, LEAGUE_MAP['eng.1']);
  assert.equal(table.groups[0].entries[0].points, 34);
  assert.equal(table.groups[0].entries[0].abbreviation, 'ARS');
});

test('odds probability conversion normalizes 3-way probabilities to 100%', () => {
  assert.ok(americanOddsToProbability(-200) > 0.66 && americanOddsToProbability(-200) < 0.67);
  assert.ok(americanOddsToProbability(200) > 0.33 && americanOddsToProbability(200) < 0.34);

  const probs = calculateThreeWayProbabilities(-255, 425, 600);
  assert.ok(probs);
  assert.equal(probs.homeProb + probs.drawProb + probs.awayProb, 100);
  assert.ok(probs.homeProb > probs.drawProb && probs.homeProb > probs.awayProb);
  assert.equal(calculateThreeWayProbabilities(-200, undefined, 400), null);
});

test('formatCountdown returns crisp countdowns for future and imminent kickoffs', () => {
  const base = Date.parse('2026-12-20T15:00:00Z');
  assert.equal(formatCountdown('2026-12-20T16:30:15Z', base), '01:30:15');
  assert.equal(formatCountdown('2026-12-22T17:05:00Z', base), '2d 02h 05m');
  assert.equal(formatCountdown('2026-12-20T14:55:00Z', base), 'Kickoff soon');
});

test('getAvailableMatchTabs includes Live tab for live matches and swaps preview tabs on pre-match', () => {
  assert.deepEqual(getAvailableMatchTabs('pre', false), ['preview', 'videos', 'squads', 'table', 'h2h']);
  assert.deepEqual(getAvailableMatchTabs('pre', true), ['preview', 'videos', 'lineups', 'table', 'h2h']);
  assert.deepEqual(getAvailableMatchTabs('in', true), ['feed', 'live', 'videos', 'lineups', 'stats', 'table', 'form']);
  assert.deepEqual(getAvailableMatchTabs('in', false), ['feed', 'live', 'videos', 'lineups', 'stats', 'table', 'form']);
  assert.deepEqual(getAvailableMatchTabs('post', true), ['feed', 'videos', 'lineups', 'stats', 'table', 'form']);
  assert.equal(getDefaultMatchTab('pre'), 'preview');
  assert.equal(getDefaultMatchTab('in'), 'feed');
});

test('normalizeTeamProfile groups squad by position and extracts fixtures safely', () => {
  const profile = normalizeTeamProfile(
    {
      team: { id: '359', displayName: 'Arsenal', abbreviation: 'ARS' },
      athletes: [
        { id: '1', displayName: 'Bukayo Saka', shortName: 'B. Saka', jersey: '7', position: { abbreviation: 'F', displayName: 'Forward' } },
        { id: '2', displayName: 'David Raya', shortName: 'D. Raya', jersey: '1', position: { abbreviation: 'G', displayName: 'Goalkeeper' } },
        { id: '3', displayName: 'William Saliba', shortName: 'W. Saliba', jersey: '2', position: { abbreviation: 'D', displayName: 'Defender' } },
      ],
    },
    {
      team: { id: '359', displayName: 'Arsenal', abbreviation: 'ARS', recordSummary: '10-4-1', standingSummary: '1st in Premier League' },
      events: [
        {
          id: '401878746',
          date: '2026-12-13T14:00Z',
          competitions: [
            {
              status: { type: { state: 'post', shortDetail: 'FT' } },
              competitors: [
                { homeAway: 'home', score: { value: 4, displayValue: '4' }, team: { id: '359', displayName: 'Arsenal', abbreviation: 'ARS' } },
                { homeAway: 'away', score: { value: 1, displayValue: '1' }, team: { id: '349', displayName: 'Bournemouth', abbreviation: 'BOU' } },
              ],
            },
          ],
        },
      ],
    },
    LEAGUE_MAP['eng.1'],
    '359'
  );
  assert.equal(profile.squad[0].positionGroup, 'GK');
  assert.equal(profile.squad[1].positionGroup, 'DEF');
  assert.equal(profile.squad[2].positionGroup, 'FWD');
  assert.equal(profile.fixtures[0].result, 'W');
  assert.equal(profile.recordSummary, '10-4-1');
});

test('clubNamesMatch and findMatchingBbcEventUrn match ESPN fixtures to BBC URNs safely', () => {
  assert.equal(clubNamesMatch('Manchester United', 'Man Utd'), true);
  assert.equal(clubNamesMatch('Brighton & Hove Albion', 'Brighton'), true);
  assert.equal(clubNamesMatch('Borussia Mönchengladbach', "M'gladbach"), true);
  assert.equal(clubNamesMatch('Arsenal', 'Chelsea'), false);

  const mockFixtures = {
    eventGroups: [
      {
        secondaryGroups: [
          {
            events: [
              {
                urn: 'urn:bbc:sportsdata:football:event:s-5c8vms7il1p110lfq50eqts7o',
                startDateTime: '2026-12-20T16:30:00Z',
                home: { fullName: 'Arsenal', shortName: 'Arsenal' },
                away: { fullName: 'Manchester United', shortName: 'Man Utd' },
              },
              {
                urn: 'javascript:bad',
                startDateTime: '2026-12-20T16:30:00Z',
                home: { fullName: 'Fake FC', shortName: 'Fake' },
                away: { fullName: 'Bad FC', shortName: 'Bad' },
              },
            ],
          },
        ],
      },
    ],
  };

  assert.equal(
    findMatchingBbcEventUrn(mockFixtures, ['Arsenal'], ['Man Utd', 'Manchester United'], '2026-12-20T16:30Z'),
    'urn:bbc:sportsdata:football:event:s-5c8vms7il1p110lfq50eqts7o'
  );
  assert.equal(
    findMatchingBbcEventUrn(mockFixtures, ['Fake FC'], ['Bad FC'], '2026-12-20T16:30Z'),
    null
  );
});

test('normalizeBbcLineups parses formation, manager, captain, and reversed pitchLayout order', () => {
  const mkBbcPlayer = (urn: string, name: string, num: number, pos: string, isCaptain = false) => ({
    urn,
    displayName: name,
    name: { short: name, shirt: name },
    shirtNumber: num,
    position: pos,
    isCaptain,
    cards: [],
    substitutes: [],
  });

  const homeTeam = {
    formation: { layout: '4231', value: '4 - 2 - 3 - 1' },
    manager: { name: { full: 'Mikel Arteta' } },
    players: {
      starters: [
        mkBbcPlayer('u1', 'Raya', 1, 'Goalkeeper'),
        mkBbcPlayer('u2', 'White', 4, 'Defender'),
        mkBbcPlayer('u3', 'Konsa', 15, 'Defender'),
        mkBbcPlayer('u4', 'Gabriel', 6, 'Defender'),
        mkBbcPlayer('u5', 'Hincapié', 5, 'Defender'),
        mkBbcPlayer('u6', 'Rice', 41, 'Midfielder'),
        mkBbcPlayer('u7', 'Ødegaard', 8, 'Midfielder', true),
      ],
      substitutes: [mkBbcPlayer('u8', 'Kepa', 13, 'Substitute')],
    },
    pitchLayout: [
      [{ urn: 'u1' }],
      [{ urn: 'u2' }, { urn: 'u3' }, { urn: 'u4' }, { urn: 'u5' }],
      [{ urn: 'u6' }, { urn: 'u7' }],
    ],
  };

  const homeRef = { id: '359', name: 'Arsenal', shortName: 'Arsenal', abbreviation: 'ARS', logo: '', score: '0', isHome: true, winner: false };
  const awayRef = { id: '360', name: 'Manchester United', shortName: 'Man Utd', abbreviation: 'MAN', logo: '', score: '0', isHome: false, winner: false };

  const out = normalizeBbcLineups({ homeTeam, awayTeam: null }, homeRef, awayRef);
  assert.ok(out.home);
  assert.equal(out.home.formation, '4-2-3-1');
  assert.equal(out.home.manager, 'Mikel Arteta');
  assert.equal(out.home.bench.length, 1);
  assert.equal(out.home.starters.find((p) => p.id === 'u7')?.isCaptain, true);

  // Outfield rows are reversed so left-back (u5) sits on left side (low x) and right-back (u2) on right side (high x)
  const lb = out.home.starters.find((p) => p.id === 'u5')!;
  const rb = out.home.starters.find((p) => p.id === 'u2')!;
  assert.ok((lb.pitchX ?? 100) < (rb.pitchX ?? 0));
  assert.equal(out.away, null);
});

test('isInLineupWindow and getAdaptiveMatchTtlMs tighten polling around lineup drops and live games', () => {
  const now = Date.parse('2026-12-20T15:25:00Z');
  assert.equal(isInLineupWindow('2026-12-20T16:30:00Z', now), true); // 65m before kickoff
  assert.equal(isInLineupWindow('2026-12-20T20:00:00Z', now), false); // 4h35m away

  assert.equal(
    getAdaptiveMatchTtlMs({ state: 'in', date: '2026-12-20T14:00:00Z', rosters: { home: null, away: null } }, now),
    900
  );
  assert.equal(
    getAdaptiveMatchTtlMs({ state: 'pre', date: '2026-12-20T16:30:00Z', rosters: { home: null, away: null } }, now),
    1_000
  );
  assert.equal(
    getAdaptiveMatchTtlMs({ state: 'pre', date: '2026-12-20T20:00:00Z', rosters: { home: null, away: null } }, now),
    5_000
  );
  assert.equal(
    getAdaptiveMatchTtlMs({ state: 'post', date: '2026-12-20T12:00:00Z', rosters: { home: null, away: null } }, now),
    120_000
  );
});

test('computeMatchDetailSignature detects confirmed lineup arrival and live stat ticks', () => {
  const base: MatchDetailPayload = {
    id: '401879204',
    league: 'eng.1',
    leagueName: 'Premier League',
    leagueShort: 'Premier League',
    date: '2026-12-20T16:30:00Z',
    state: 'pre',
    statusDetail: 'Scheduled',
    statusShort: '16:30',
    clock: '',
    period: 0,
    venue: 'Emirates Stadium',
    city: 'London',
    country: 'England',
    broadcasts: [],
    home: { id: '359', name: 'Arsenal', shortName: 'Arsenal', abbreviation: 'ARS', logo: '', score: '0', isHome: true, winner: false },
    away: { id: '360', name: 'Man Utd', shortName: 'Man Utd', abbreviation: 'MAN', logo: '', score: '0', isHome: false, winner: false },
    commentary: [],
    keyEvents: [],
    rosters: { home: null, away: null },
    stats: [],
    form: { home: null, away: null },
    headToHead: [],
    leaders: { home: [], away: [] },
    news: [],
    seasonStats: [],
    records: {},
    updatedAt: '2026-12-20T15:25:00Z',
  };

  const sigBefore = computeMatchDetailSignature(base);
  const withLineup: MatchDetailPayload = {
    ...base,
    rosters: {
      home: { teamId: '359', name: 'Arsenal', abbreviation: 'ARS', logo: '', formation: '4-2-3-1', starters: [], bench: [] },
      away: null,
    },
  };
  assert.notEqual(sigBefore, computeMatchDetailSignature(withLineup));

  const withStat: MatchDetailPayload = {
    ...base,
    stats: [{ key: 'totalShots', label: 'Shots', homeValue: '1', awayValue: '0', homeNum: 1, awayNum: 0 }],
  };
  assert.notEqual(sigBefore, computeMatchDetailSignature(withStat));
});

test('sanitizePortraitUrl strictly allows HTTPS Wikimedia and ESPN hosts', () => {
  assert.equal(
    sanitizePortraitUrl('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Rice.jpg/250px-Rice.jpg'),
    'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Rice.jpg/250px-Rice.jpg'
  );
  assert.equal(sanitizePortraitUrl('https://a.espncdn.com/i/headshots/soccer/players/full/123.png'), 'https://a.espncdn.com/i/headshots/soccer/players/full/123.png');
  assert.equal(sanitizePortraitUrl('http://upload.wikimedia.org/a.jpg'), '');
  assert.equal(sanitizePortraitUrl('https://evil.example.com/p.jpg'), '');
  assert.equal(sanitizePortraitUrl('javascript:alert(1)'), '');
});

test('parseEspnAthleteSplits, CareerSeasons, and GameLog parse player stats cleanly', () => {
  const splits = parseEspnAthleteSplits({
    statistics: {
      names: ['starts', 'totalGoals', 'goalAssists', 'totalShots', 'shotsOnTarget', 'yellowCards', 'redCards', 'foulsCommitted', 'foulsSuffered', 'offsides'],
      splits: [
        { displayName: 'Premier League', stats: ['15', '3', '4', '22', '9', '2', '0', '11', '8', '0'] },
        { displayName: 'Unused Cup', stats: ['0', '0', '0', '0', '0', '0', '0', '0', '0', '0'] },
      ],
    },
  });
  assert.equal(splits.length, 1);
  assert.equal(splits[0].competition, 'Premier League');
  assert.equal(splits[0].goals, 3);
  assert.equal(splits[0].assists, 4);

  const seasons = parseEspnAthleteCareerSeasons({
    teams: { '359': { displayName: 'Arsenal' } },
    categories: [
      {
        names: ['STRT', 'G', 'A', 'SHOT', 'SOG', 'YC', 'RC'],
        statistics: [
          { season: { abbreviation: '2025-26', displayName: '2025-26 English Premier League' }, teamId: '359', stats: ['34', '7', '8', '55', '20', '4', '0'] },
        ],
      },
    ],
  });
  assert.equal(seasons.length, 1);
  assert.equal(seasons[0].season, '2025-26');
  assert.equal(seasons[0].teamName, 'Arsenal');
  assert.equal(seasons[0].goals, 7);

  const log = parseEspnAthleteGameLog({
    labels: ['G', 'A', 'SHOT', 'SOG', 'YC', 'RC'],
    events: {
      '101': { gameDate: '2026-12-13T14:00Z', gameResult: 'W', score: '4-1', atVs: 'vs', leagueShortName: 'EPL', opponent: { displayName: 'Bournemouth', abbreviation: 'BOU' } },
      '102': { gameDate: '2026-12-16T20:00Z', gameResult: 'D', score: '1-1', atVs: '@', leagueShortName: 'UCL', opponent: { displayName: 'Inter', abbreviation: 'INT' } },
    },
    seasonTypes: [
      {
        categories: [
          {
            events: [
              { eventId: '101', stats: ['1', '0', '3', '2', '0', '0'] },
              { eventId: '102', stats: ['0', '1', '1', '0', '1', '0'] },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(log.length, 2);
  assert.equal(log[0].id, '102'); // newest first
  assert.equal(log[0].isHome, false);
  assert.equal(log[1].goals, 1);
});

test('parseWikidataCareerClubs and playerMatchesName classify clubs and match diacritics', () => {
  const clubs = parseWikidataCareerClubs(
    [
      {
        mainsnak: { datavalue: { value: { id: 'Q9617' } } },
        qualifiers: {
          P580: [{ datavalue: { value: { time: '+2023-07-15T00:00:00Z' } } }],
          P1350: [{ datavalue: { value: { amount: '+85' } } }],
          P1351: [{ datavalue: { value: { amount: '+12' } } }],
        },
      },
      {
        mainsnak: { datavalue: { value: { id: 'Q47762' } } },
        qualifiers: {
          P580: [{ datavalue: { value: { time: '+2019-03-01T00:00:00Z' } } }],
          P1350: [{ datavalue: { value: { amount: '+62' } } }],
          P1351: [{ datavalue: { value: { amount: '+5' } } }],
        },
      },
      {
        mainsnak: { datavalue: { value: { id: 'Q18747' } } },
        qualifiers: {
          P580: [{ datavalue: { value: { time: '+2017-01-01T00:00:00Z' } } }],
          P582: [{ datavalue: { value: { time: '+2023-07-01T00:00:00Z' } } }],
          P1350: [{ datavalue: { value: { amount: '+204' } } }],
          P1351: [{ datavalue: { value: { amount: '+10' } } }],
        },
      },
    ],
    {
      Q9617: 'Arsenal F.C.',
      Q47762: "England men's national association football team",
      Q18747: 'West Ham United F.C.',
    }
  );
  assert.equal(clubs.length, 3);
  assert.equal(clubs.find((c) => c.name === 'Arsenal F.C.')?.to, 'Present');
  assert.equal(clubs.find((c) => c.name === 'England')?.isNationalTeam, true);
  assert.equal(clubs[2].name, 'West Ham United F.C.');

  assert.equal(playerMatchesName('Martin Ødegaard', 'M. Odegaard'), true);
  assert.equal(playerMatchesName('Declan Rice', 'Declan Rice'), true);
  assert.equal(playerMatchesName('Bukayo Saka', 'Declan Rice'), false);
});

test('normalizeSummary unwraps ESPN subbedIn/subbedOut { didSub } objects accurately', () => {
  const detail = normalizeSummary(
    {
      header: {
        competitions: [
          {
            date: '2026-12-20T16:30Z',
            status: { type: { state: 'pre', shortDetail: '16:30', description: 'Scheduled' } },
            competitors: [
              { homeAway: 'home', score: '0', team: { id: '359', displayName: 'Arsenal', abbreviation: 'ARS' } },
              { homeAway: 'away', score: '0', team: { id: '360', displayName: 'Manchester United', abbreviation: 'MAN' } },
            ],
          },
        ],
      },
      rosters: [
        {
          homeAway: 'home',
          team: { id: '359', displayName: 'Arsenal', abbreviation: 'ARS' },
          formation: '4-2-3-1',
          roster: [
            {
              athlete: { id: '196176', displayName: 'David Raya', shortName: 'D. Raya' },
              jersey: '1',
              starter: true,
              subbedIn: { didSub: false },
              subbedOut: { didSub: false },
              position: { abbreviation: 'G' },
            },
            {
              athlete: { id: '999', displayName: 'Sub Player', shortName: 'Sub' },
              jersey: '19',
              starter: false,
              subbedIn: { didSub: true },
              subbedOut: { didSub: false },
              position: { abbreviation: 'F' },
            },
          ],
        },
      ],
    },
    LEAGUE_MAP['eng.1'],
    '401879204'
  );
  assert.equal(detail.rosters.home?.starters[0].subbedOut, false);
  assert.equal(detail.rosters.home?.starters[0].subbedIn, false);
  assert.equal(detail.rosters.home?.bench[0].subbedIn, true);
});

test('news sanitizers, BBC RSS parser, ESPN normalizer, dedupe, and relative time work safely', () => {
  assert.equal(
    sanitizeNewsUrl('https://www.espn.com/soccer/story/_/id/50801001/test'),
    'https://www.espn.com/soccer/story/_/id/50801001/test'
  );
  assert.equal(sanitizeNewsUrl('https://evil.example.com/news'), '');
  assert.equal(sanitizeNewsUrl('javascript:alert(1)'), '');

  assert.equal(
    sanitizeNewsImageUrl('https://ichef.bbci.co.uk/ace/standard/240/cpsprodpb/abc/live/test.jpg'),
    'https://ichef.bbci.co.uk/ace/standard/800/cpsprodpb/abc/live/test.jpg'
  );
  assert.equal(sanitizeNewsImageUrl('https://evil.example.com/img.jpg'), '');

  const bbcXml = `<rss><channel>
    <item>
      <title><![CDATA[Arsenal vs Man Utd &amp; key battles]]></title>
      <description><![CDATA[Preview of today&#39;s clash.]]></description>
      <link>https://www.bbc.co.uk/sport/football/articles/abc123?at_medium=RSS&amp;at_campaign=rss</link>
      <guid>abc123</guid>
      <pubDate>Sun, 20 Dec 2026 15:40:00 GMT</pubDate>
      <media:thumbnail width="240" height="134" url="https://ichef.bbci.co.uk/ace/standard/240/cpsprodpb/x/y.jpg"/>
    </item>
    <item>
      <title><![CDATA[Blocked untrusted host]]></title>
      <link>https://evil.example.com/bad</link>
    </item>
  </channel></rss>`;

  const bbcItems = parseBbcRssNews(bbcXml);
  assert.equal(bbcItems.length, 1);
  assert.equal(bbcItems[0].headline, 'Arsenal vs Man Utd & key battles');
  assert.equal(bbcItems[0].description, "Preview of today's clash.");
  assert.ok(bbcItems[0].image?.includes('/800/'));

  const espnItems = normalizeEspnNews(
    {
      articles: [
        {
          id: '50801001',
          headline: 'Arsenal vs Man Utd & key battles',
          description: 'Duplicate headline test',
          published: '2026-12-20T15:50:00Z',
          type: 'Story',
          images: [{ url: 'https://a.espncdn.com/photo/1.jpg', type: 'header' }],
          links: { web: { href: 'https://www.espn.com/soccer/story/_/id/50801001/dup' } },
          categories: [{ description: 'Soccer' }, { description: 'Arsenal' }],
        },
        {
          id: '50801002',
          headline: 'Rayo Vallecano highlights',
          description: 'Full highlights clip',
          published: '2026-12-20T15:55:00Z',
          type: 'Media',
          images: [{ url: 'https://espnmedia-cdn.akamaized.net/espn/clip.jpg' }],
          links: { web: { href: 'https://www.espn.com/video/clip/_/id/50801002/hl' } },
        },
      ],
    },
    LEAGUE_MAP['eng.1']
  );

  assert.equal(espnItems.length, 2);
  assert.equal(espnItems[1].isVideo, true);
  assert.deepEqual(espnItems[0].categories, ['Arsenal']);

  const merged = mergeAndDedupeNews([bbcItems, espnItems], 10);
  assert.equal(merged.length, 2); // duplicate headline collapsed
  assert.equal(merged[0].id, 'espn-eng.1-50801002'); // newest first

  const now = Date.parse('2026-12-20T16:00:00Z');
  assert.equal(formatRelativeTime('2026-12-20T15:59:30Z', now), 'Just now');
  assert.equal(formatRelativeTime('2026-12-20T15:42:00Z', now), '18m ago');
  assert.equal(formatRelativeTime('2026-12-20T13:00:00Z', now), '3h ago');
  assert.equal(formatRelativeTime('2026-12-18T16:00:00Z', now), '2d ago');
});

test('Top 6 and More club registries, articleMatchesClub, and getNewsCacheKey behave strictly', () => {
  assert.equal(NEWS_TOP6_CLUBS.length, 6);
  assert.ok(NEWS_MORE_CLUBS.length >= 6);

  const arsenal = NEWS_TOP6_CLUBS.find((c) => c.id === '359')!;
  const manCity = NEWS_TOP6_CLUBS.find((c) => c.id === '382')!;
  const manUtd = NEWS_TOP6_CLUBS.find((c) => c.id === '360')!;
  const spurs = NEWS_TOP6_CLUBS.find((c) => c.id === '367')!;

  assert.equal(
    articleMatchesClub({ headline: 'Arsenal welcome Man United to the Emirates', description: '' }, arsenal),
    true
  );
  assert.equal(
    articleMatchesClub({ headline: 'Arsenal welcome Man United to the Emirates', description: '' }, manUtd),
    true
  );
  assert.equal(
    articleMatchesClub({ headline: 'What now for Bristol City after defeat?', description: '' }, manCity),
    false
  );
  assert.equal(
    articleMatchesClub({ headline: 'Leeds United climb to fifth in table', description: '' }, manUtd),
    false
  );
  assert.equal(
    articleMatchesClub({ headline: 'Spurs denied penalty in Liverpool defeat', description: '' }, spurs),
    true
  );

  assert.equal(getNewsCacheKey(null), 'all');
  assert.equal(getNewsCacheKey({ kind: 'bbc' }), 'bbc');
  assert.equal(getNewsCacheKey({ kind: 'league', league: 'esp.1' }), 'league:esp.1');
  assert.equal(getNewsCacheKey({ kind: 'team', league: 'eng.1', id: '359' }), 'team:eng.1:359');
});

test('HLS upstream allowlist blocks SSRF hosts and rewrites manifests cleanly', () => {
  assert.ok(LIVE_FOOTBALL_CHANNELS.length >= 6);
  assert.equal(
    isAllowedHlsUpstreamUrl('https://95cedebd.wurl.com/master/abc/playlist.m3u8'),
    true
  );
  assert.equal(
    isAllowedHlsUpstreamUrl('https://rmtv.akamaized.net/hls/live/2043154/rmtv-en-web/master.m3u8'),
    true
  );
  assert.equal(isAllowedHlsUpstreamUrl('http://127.0.0.1:8080/internal.m3u8'), false);
  assert.equal(isAllowedHlsUpstreamUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isAllowedHlsUpstreamUrl('https://evil.example.com/stream.m3u8'), false);
  assert.equal(isAllowedHlsUpstreamUrl('http://rmtv.akamaized.net/master.m3u8'), false);

  const sampleManifest = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,URI="subs/en.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=3046884,RESOLUTION=1280x720',
    'chunklist_720p.m3u8',
    'https://evil.example.com/rogue.ts',
  ].join('\n');

  const rewritten = rewriteHlsManifest(
    sampleManifest,
    'https://rmtv.akamaized.net/hls/live/2043154/rmtv-en-web/master.m3u8',
    '/api/hls?url='
  );
  assert.ok(
    rewritten.includes(
      'URI="/api/hls?url=' +
        encodeURIComponent('https://rmtv.akamaized.net/hls/live/2043154/rmtv-en-web/subs/en.m3u8') +
        '"'
    )
  );
  assert.ok(
    rewritten.includes(
      '/api/hls?url=' +
        encodeURIComponent('https://rmtv.akamaized.net/hls/live/2043154/rmtv-en-web/chunklist_720p.m3u8')
    )
  );
  assert.ok(!rewritten.includes('/api/hls?url=https%3A%2F%2Fevil.example.com'));

  assert.equal(pickChannelForMatch('Real Madrid', 'Sevilla', 'esp.1').id, 'real-madrid-tv');
  assert.equal(pickChannelForMatch('Inter Milan', 'Bologna', 'ita.1').id, 'inter-tv');
});

test('non-YouTube structured video API filters, HLS allowlist, GoalHighlighter engine, and quality lock work cleanly', () => {
  // 1. HLS CDN allowlist supports PL MediaKind + Dailymotion CDN while still blocking SSRF
  assert.equal(
    isAllowedHlsUpstreamUrl('https://uksouth-2.av.mk.io/epl-vod-a/hls-itc/test/index.m3u8'),
    true
  );
  assert.equal(
    isAllowedHlsUpstreamUrl('https://cdndirector.dailymotion.com/cdn/manifest/video/xc6za0m.m3u8'),
    true
  );

  // 2. ESPN Summary stale date filter blocks previous-season / unrelated videos
  assert.equal(
    isEspnSummaryVideoForMatch(
      { timeRestrictions: { embargoDate: '2026-05-10T16:20:08Z' } },
      '2026-12-20T13:00Z'
    ),
    false
  );
  assert.equal(
    isEspnSummaryVideoForMatch(
      { originalPublishDate: '2026-12-20T16:09:33Z' },
      '2026-12-20T15:15Z'
    ),
    true
  );

  // 3. ESPN Team Media API `categories` filter keeps only fixture-tagged clips
  const espnArticles = [
    {
      id: '50818665',
      type: 'Media',
      headline: "Arteta: Manchester United won't be relegated from the Premier League",
      published: '2026-12-18T12:00:00Z',
      categories: [
        { type: 'team', teamId: '359' },
        { type: 'team', teamId: '360' },
        { type: 'event', eventId: '401879204' },
      ],
      links: { api: { self: { href: 'https://content.core.api.espn.com/v1/video/clips/50818665' } } },
    },
    {
      id: '50787634',
      type: 'Media',
      headline: 'Different Arsenal match vs Bournemouth',
      categories: [
        { type: 'team', teamId: '349' },
        { type: 'team', teamId: '359' },
        { type: 'event', eventId: '401878746' },
      ],
      links: { api: { self: { href: 'https://content.core.api.espn.com/v1/video/clips/50787634' } } },
    },
  ];
  const matchedCandidates = extractEspnMediaArticlesForMatch(espnArticles, '401879204', '359', '360');
  assert.equal(matchedCandidates.length, 1);
  assert.equal(matchedCandidates[0].id, '50818665');

  const espnClip = normalizeEspnClipPayload(
    {
      videos: [
        {
          id: 50818665,
          headline: "Arteta: Manchester United won't be relegated",
          duration: 94,
          links: {
            source: {
              HLS: { href: 'https://cmp-espn.media.dssott.com/test.m3u8' },
              HD: { href: 'https://espnmedia-cdn.akamaized.net/test.mp4' },
            },
          },
        },
      ],
    },
    matchedCandidates[0]
  );
  assert.ok(espnClip);
  assert.equal(espnClip.hlsUrl, 'https://cmp-espn.media.dssott.com/test.m3u8');

  // 4. Official Premier League SDP/PulseLive reference filter
  const sdpRef = findPlSdpMatch(
    [
      {
        matchId: '2645348',
        kickoff: '2026-12-20 14:00:00',
        homeTeam: { id: '36', name: 'Brighton & Hove Albion', shortName: 'Brighton' },
        awayTeam: { id: '40', name: 'Ipswich Town', shortName: 'Ipswich' },
      },
    ],
    'Brighton & Hove Albion',
    'Brighton',
    'Ipswich Town',
    'Ipswich',
    '2026-12-20T14:00Z'
  );
  assert.ok(sdpRef);
  assert.equal(sdpRef.matchId, '2645348');

  const plClips = normalizePlPulseLiveVideos(
    [
      {
        id: 4800001,
        type: 'video',
        title: 'Brighton 4-0 Ipswich Highlights',
        date: '2026-12-20T16:30:00Z',
        duration: 130,
        additionalInfo: {
          mediaKindStreamingUrl: 'https://uksouth-2.av.mk.io/epl-vod-a/hls-itc/brighton/index.m3u8',
        },
        references: [{ type: 'SDP_FOOTBALL_MATCH', id: '2645348' }],
      },
      {
        id: 4800002,
        type: 'video',
        title: 'Unrelated Best Goals of Matchweek 16',
        date: '2026-12-20T16:30:00Z',
        additionalInfo: {
          mediaKindStreamingUrl: 'https://uksouth-2.av.mk.io/epl-vod-a/hls-itc/mw16/index.m3u8',
        },
        references: [
          { type: 'SDP_FOOTBALL_MATCH', id: '2645348' },
          { type: 'SDP_FOOTBALL_MATCH', id: '2645346' },
          { type: 'SDP_FOOTBALL_MATCH', id: '2645353' },
        ],
      },
    ],
    sdpRef,
    '2026-12-20T14:00Z'
  );
  assert.equal(plClips.length, 1);
  assert.equal(plClips[0].source, 'Premier League');

  // 5. Dailymotion HLS metadata filter blocks DM016 errors and accepts verified HLS
  const homeAliases = buildTeamMatchAliases('Rayo Vallecano', 'Rayo', 'RAY');
  const awayAliases = buildTeamMatchAliases('Málaga', 'Málaga', 'MAL');
  assert.equal(
    extractDailymotionHlsClip(
      { id: 'xc6ze5y', title: 'Brighton v Ipswich', created_time: 1797783162 },
      { error: { code: 'DM016' } },
      '2026-12-20T14:00Z',
      homeAliases,
      awayAliases
    ),
    null
  );
  const dmOk = extractDailymotionHlsClip(
    { id: 'xc6za0m', title: 'Rayo Vallecano vs Málaga highlights', created_time: 1797783162, duration: 90 },
    { qualities: { auto: [{ url: 'https://cdndirector.dailymotion.com/cdn/manifest/video/xc6za0m.m3u8' }] } },
    '2026-12-20T13:00Z',
    homeAliases,
    awayAliases
  );
  assert.ok(dmOk);
  assert.equal(dmOk.hlsUrl, 'https://cdndirector.dailymotion.com/cdn/manifest/video/xc6za0m.m3u8');

  // 6. Merge/Sort prioritizes category + direct HLS streams
  const sortedPost = mergeAndSortMatchVideos(
    [
      {
        id: 'g1',
        headline: 'Adrián Niño goal',
        description: '',
        duration: 45,
        category: 'goal',
        source: 'ESPN',
        hlsUrl: 'https://cmp-espn.media.dssott.com/g1.m3u8',
      },
      {
        id: 'h1',
        headline: 'Rayo Vallecano vs. Málaga - Game Highlights',
        description: '',
        duration: 75,
        category: 'highlights',
        source: 'ESPN',
        hlsUrl: 'https://cmp-espn.media.dssott.com/h1.m3u8',
      },
    ],
    'post'
  );
  assert.deepEqual(
    sortedPost.map((v) => v.category),
    ['highlights', 'goal']
  );

  // 7. GoalHighlighter.AI multi-signal goal timeline + direct clip linking
  const mockDetail: MatchDetailPayload = {
    id: '401882759',
    league: 'esp.1',
    leagueName: 'LaLiga',
    leagueShort: 'LaLiga',
    date: '2026-12-20T13:00Z',
    state: 'post',
    statusDetail: 'Full Time',
    statusShort: 'FT',
    clock: "90'",
    period: 2,
    venue: 'Estadio de Vallecas',
    city: 'Madrid',
    country: 'Spain',
    broadcasts: [],
    home: { id: '101', name: 'Rayo Vallecano', shortName: 'Rayo', abbreviation: 'RAY', logo: '', score: '3', isHome: true, winner: true },
    away: { id: '99', name: 'Málaga', shortName: 'Málaga', abbreviation: 'MAL', logo: '', score: '2', isHome: false, winner: false },
    keyEvents: [
      { id: 'k1', sequence: 1, minute: "3'", clockValue: 180, isKey: true, kind: 'goal', text: 'Goal Adrián Niño', isHomeTeam: false, playerName: 'Adrián Niño' },
      { id: 'k2', sequence: 2, minute: "23'", clockValue: 1380, isKey: true, kind: 'goal', text: 'Goal Alfonso Herrero', isHomeTeam: true, playerName: 'Alfonso Herrero' },
    ],
    commentary: [
      { id: 'c1', sequence: 1, minute: "3'", clockValue: 180, isKey: true, kind: 'goal', text: 'Goal Adrián Niño' },
      { id: 'c2', sequence: 2, minute: "22'", clockValue: 1320, isKey: false, kind: 'shot-on', text: 'Shot saved' },
      { id: 'c3', sequence: 3, minute: "23'", clockValue: 1380, isKey: true, kind: 'goal', text: 'Goal Alfonso Herrero' },
    ],
    rosters: { home: null, away: null },
    stats: [],
    form: { home: null, away: null },
    headToHead: [],
    leaders: { home: [], away: [] },
    news: [],
    seasonStats: [],
    records: {},
    updatedAt: '2026-12-20T15:00Z',
  };
  const ghMoments = extractGoalHighlighterMoments(mockDetail, sortedPost);
  assert.equal(ghMoments.length, 2);
  assert.equal(ghMoments[0].scoreBefore, '0-0');
  assert.equal(ghMoments[0].scoreAfter, '0-1');
  assert.equal(ghMoments[0].matchedClipId, 'g1');
  assert.equal(ghMoments[1].scoreBefore, '0-1');
  assert.equal(ghMoments[1].scoreAfter, '1-1');
  assert.equal(ghMoments[1].windowDurationSec, 18);
  assert.ok(ghMoments[1].confidence >= 90);

  // 8. Sticky manual quality selection
  const levels = [
    { height: 360, bitrate: 800_000 },
    { height: 720, bitrate: 2_500_000 },
    { height: 720, bitrate: 3_200_000 },
    { height: 1080, bitrate: 5_000_000 },
  ];
  assert.equal(resolveManualQualityLevel(levels, 720), 2);
  assert.equal(resolveManualQualityLevel(levels, null), -1);

  // 9. buildHlsProxyUrl avoids double-wrapping already-proxied Cricify / internal /api/* paths
  assert.equal(
    buildHlsProxyUrl('/api/cricify/hls?url=https%3A%2F%2Fcdn.example.com%2Fmaster.m3u8'),
    '/api/cricify/hls?url=https%3A%2F%2Fcdn.example.com%2Fmaster.m3u8'
  );
  assert.equal(
    buildHlsProxyUrl('https://cmp-espn.media.dssott.com/g1.m3u8'),
    '/api/hls?url=https%3A%2F%2Fcmp-espn.media.dssott.com%2Fg1.m3u8'
  );
});
