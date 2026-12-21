import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getScoresCacheTtlMs,
  getScoresPollIntervalMs,
  hasUpcomingKickoffSoon,
  isCompressibleContentType,
  isTotalScoresFailure,
  selectCompressionEncoding,
  shouldAcceptScoresPayload,
} from './perf';
import type { MatchListItem, ScoresResponse } from './types';

function makeMatch(state: MatchListItem['state'], date: string): MatchListItem {
  return {
    id: `m-${state}-${date}`,
    league: 'eng.1',
    leagueName: 'Premier League',
    leagueShort: 'Premier League',
    leagueCode: 'EPL',
    date,
    state,
    statusDetail: '',
    statusShort: '',
    clock: '',
    period: 0,
    venue: '',
    keyGoals: [],
    redCards: [],
    home: { id: '1', name: 'A', shortName: 'A', abbreviation: 'A', logo: '', score: '0', isHome: true, winner: false },
    away: { id: '2', name: 'B', shortName: 'B', abbreviation: 'B', logo: '', score: '0', isHome: false, winner: false },
  };
}

test('hasUpcomingKickoffSoon detects kickoffs inside 20m window', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  assert.equal(hasUpcomingKickoffSoon([makeMatch('pre', '2026-12-21T12:15:00Z')], now), true);
  assert.equal(hasUpcomingKickoffSoon([makeMatch('pre', '2026-12-21T14:00:00Z')], now), false);
  assert.equal(hasUpcomingKickoffSoon([makeMatch('post', '2026-12-21T12:05:00Z')], now), false);
});

test('getScoresPollIntervalMs scales polling to match activity and disables for past dates', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  assert.equal(getScoresPollIntervalMs([makeMatch('in', '2026-12-21T11:30:00Z')], false, now), null);
  assert.equal(getScoresPollIntervalMs([makeMatch('in', '2026-12-21T11:30:00Z')], true, now), 10_000);
  assert.equal(getScoresPollIntervalMs([makeMatch('pre', '2026-12-21T12:10:00Z')], true, now), 20_000);
  assert.equal(getScoresPollIntervalMs([makeMatch('pre', '2026-12-21T19:00:00Z')], true, now), 60_000);
  assert.equal(getScoresPollIntervalMs([], true, now), 60_000);
});

test('getScoresCacheTtlMs keeps live data fresh while protecting upstream APIs', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  assert.equal(getScoresCacheTtlMs([], true, true, now), 3_000);
  assert.equal(getScoresCacheTtlMs([makeMatch('in', '2026-12-21T11:30:00Z')], false, false, now), 120_000);
  assert.equal(getScoresCacheTtlMs([makeMatch('in', '2026-12-21T11:30:00Z')], true, false, now), 8_000);
  assert.equal(getScoresCacheTtlMs([makeMatch('pre', '2026-12-21T12:10:00Z')], true, false, now), 15_000);
  assert.equal(getScoresCacheTtlMs([makeMatch('pre', '2026-12-21T19:00:00Z')], true, false, now), 45_000);
});

test('shouldAcceptScoresPayload prevents transient outages from wiping loaded fixtures', () => {
  const existing = [makeMatch('pre', '2026-12-21T19:00:00Z')];
  const totalFail: ScoresResponse = {
    date: '20261221',
    league: 'all',
    matches: [],
    liveCount: 0,
    updatedAt: '',
    leaguesWithErrors: ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1', 'uefa.champions', 'uefa.europa', 'usa.1'],
  };
  const partialFail: ScoresResponse = {
    date: '20261221',
    league: 'all',
    matches: [],
    liveCount: 0,
    updatedAt: '',
    leaguesWithErrors: ['eng.1'],
  };
  const cleanEmpty: ScoresResponse = {
    date: '20261221',
    league: 'all',
    matches: [],
    liveCount: 0,
    updatedAt: '',
  };
  const healthy: ScoresResponse = {
    date: '20261221',
    league: 'all',
    matches: existing,
    liveCount: 0,
    updatedAt: '',
  };

  assert.equal(isTotalScoresFailure(totalFail, 8), true);
  assert.equal(isTotalScoresFailure(partialFail, 8), false);
  assert.equal(shouldAcceptScoresPayload(existing, totalFail, 8), false);
  assert.equal(shouldAcceptScoresPayload([], totalFail, 8), false);
  assert.equal(shouldAcceptScoresPayload(existing, partialFail, 8), false);
  assert.equal(shouldAcceptScoresPayload(existing, cleanEmpty, 8), true);
  assert.equal(shouldAcceptScoresPayload([], healthy, 8), true);
});

test('compression helpers negotiate br/gzip and skip SSE/binary types', () => {
  assert.equal(selectCompressionEncoding('gzip, deflate, br'), 'br');
  assert.equal(selectCompressionEncoding('gzip, deflate'), 'gzip');
  assert.equal(selectCompressionEncoding('identity'), null);
  assert.equal(selectCompressionEncoding(undefined), null);

  assert.equal(isCompressibleContentType('application/json; charset=utf-8'), true);
  assert.equal(isCompressibleContentType('application/javascript'), true);
  assert.equal(isCompressibleContentType('text/css; charset=utf-8'), true);
  assert.equal(isCompressibleContentType('text/event-stream; charset=utf-8'), false);
  assert.equal(isCompressibleContentType('video/mp2t'), false);
  assert.equal(isCompressibleContentType('application/vnd.apple.mpegurl'), false);
});
