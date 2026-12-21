import {
  buildTeamMatchAliases,
  classifyMatchVideoCategory,
  clubNamesMatch,
  normalizePlayerLookupKey,
} from '../football.ts';
import type {
  LeagueSlug,
  MatchState,
  MatchVideoClip,
} from '../types.ts';
import type {
  CricifyCategory,
  CricifyChannelMatch,
  CricifyChannelSummary,
  CricifyEvent,
  CricifyMatchedEvent,
  CricifyPlaylistItem,
  CricifyStreamItem,
  CricifyVodCategorySummary,
} from './types.ts';

export interface FixtureMatchQuery {
  homeName: string;
  homeShort?: string;
  homeAbbr?: string;
  awayName: string;
  awayShort?: string;
  awayAbbr?: string;
  league?: LeagueSlug | string;
  leagueName?: string;
  broadcasts?: string[];
  date?: string;
  state?: MatchState;
}

const BROADCASTER_RULES: Array<{
  pattern: RegExp;
  slugs: string[];
  label: string;
}> = [
  {
    pattern: /\btnt\b|discovery\+/i,
    slugs: ['tntsports1'],
    label: 'TNT Sports broadcast',
  },
  {
    pattern: /\bsky\s*sports?\b|\bsky\s*calcio\b|\bsky\s*bundesliga\b|\bnow\b/i,
    slugs: ['skysports'],
    label: 'Sky Sports broadcast',
  },
  {
    pattern: /\bbein\b/i,
    slugs: ['bein-sports'],
    label: 'beIN Sports broadcast',
  },
  {
    pattern: /\blaliga|movistar|hypermotion/i,
    slugs: ['laliga-sports', 'bein-sports', 'tudn'],
    label: 'LaLiga broadcast',
  },
  {
    pattern: /\busa\s*network\b|\bnbc\b|\bpeacock\b/i,
    slugs: ['nbcsports', 'telemundo'],
    label: 'NBC Sports broadcast',
  },
  {
    pattern: /\bcbs\b|\bparamount\+|\bgolazo\b/i,
    slugs: ['cbssports'],
    label: 'CBS Sports broadcast',
  },
  {
    pattern: /\bfubo\b/i,
    slugs: ['fubosports'],
    label: 'Fubo Sports broadcast',
  },
  {
    pattern: /\bfox\b|\bfs1\b|\bfs2\b|\bfox\s*deportes\b/i,
    slugs: ['foxsports', 'tudn'],
    label: 'FOX Sports broadcast',
  },
  {
    pattern: /\btudn\b|\bunivision\b|\bunim[aá]s\b/i,
    slugs: ['tudn', 'telemundo'],
    label: 'TUDN broadcast',
  },
  {
    pattern: /\btelemundo\b|\buniverso\b/i,
    slugs: ['telemundo'],
    label: 'Telemundo broadcast',
  },
  {
    pattern: /\bpremier\s*sports?\b/i,
    slugs: ['premiersports'],
    label: 'Premier Sports broadcast',
  },
  {
    pattern: /\bsony\b/i,
    slugs: ['sonysports'],
    label: 'Sony Sports broadcast',
  },
  {
    pattern: /\bstar\s*sports\b|\bhotstar\b|\bjio\b/i,
    slugs: ['star-sports-', 'starzplay'],
    label: 'Star Sports broadcast',
  },
  {
    pattern: /\bfancode\b/i,
    slugs: ['fancode-'],
    label: 'FanCode broadcast',
  },
  {
    pattern: /\beurosport\b/i,
    slugs: ['euro-sports'],
    label: 'Eurosport broadcast',
  },
  {
    pattern: /\bsportdigital\b|\bdazn\b/i,
    slugs: ['sportdigital', 'laliga-sports', 'tntsports1'],
    label: 'European Sports feed',
  },
  {
    pattern: /\bsport\s*tv\b|\bsportv\b/i,
    slugs: ['sportv', 'sporttvnew'],
    label: 'SportTV broadcast',
  },
  {
    pattern: /\btyc\b/i,
    slugs: ['tyc-sports'],
    label: 'TyC Sports broadcast',
  },
  {
    pattern: /\btsn\b/i,
    slugs: ['tsn-sports'],
    label: 'TSN broadcast',
  },
  {
    pattern: /\bcosmote\b/i,
    slugs: ['cosmotesport'],
    label: 'Cosmote Sport broadcast',
  },
  {
    pattern: /\bnova\b/i,
    slugs: ['novasports'],
    label: 'Novasports broadcast',
  },
  {
    pattern: /\bad\s*sports\b|\babu\s*dhabi\b/i,
    slugs: ['adsports'],
    label: 'AD Sports broadcast',
  },
  {
    pattern: /\bespn\b/i,
    slugs: ['dsports', 'bein-sports', 'laliga-sports'],
    label: 'ESPN / Partner network',
  },
  {
    pattern: /\bcaze\b/i,
    slugs: ['cazetv'],
    label: 'CazéTV broadcast',
  },
];

const LEAGUE_DEFAULT_CHANNELS: Record<string, Array<{ slug: string; reason: string }>> = {
  'eng.1': [
    { slug: 'skysports', reason: 'Premier League UK' },
    { slug: 'tntsports1', reason: 'Premier League UK' },
    { slug: 'nbcsports', reason: 'Premier League US' },
    { slug: 'bein-sports', reason: 'Premier League Global' },
    { slug: 'fubosports', reason: 'Premier League CA' },
    { slug: 'star-sports-', reason: 'Premier League IN' },
  ],
  'esp.1': [
    { slug: 'laliga-sports', reason: 'LaLiga Official Feed' },
    { slug: 'bein-sports', reason: 'LaLiga Global' },
    { slug: 'premiersports', reason: 'LaLiga UK' },
    { slug: 'fancode-', reason: 'LaLiga IN' },
    { slug: 'dsports', reason: 'LaLiga Americas' },
  ],
  'ita.1': [
    { slug: 'tntsports1', reason: 'Serie A UK' },
    { slug: 'cbssports', reason: 'Serie A Golazo' },
    { slug: 'sportitalia', reason: 'Serie A Studio' },
    { slug: 'adsports', reason: 'Serie A MENA' },
    { slug: 'bein-sports', reason: 'Serie A Global' },
  ],
  'ger.1': [
    { slug: 'skysports', reason: 'Bundesliga Feed' },
    { slug: 'sonysports', reason: 'Bundesliga IN' },
    { slug: 'bein-sports', reason: 'Bundesliga Global' },
    { slug: 'sportdigital', reason: 'German Football' },
  ],
  'fra.1': [
    { slug: 'bein-sports', reason: 'Ligue 1 Broadcaster' },
    { slug: 'cazetv', reason: 'Ligue 1 Live' },
    { slug: 'tntsports1', reason: 'European Football' },
    { slug: 'fubosports', reason: 'Ligue 1 US/CA' },
  ],
  'uefa.champions': [
    { slug: 'tntsports1', reason: 'UCL UK Broadcaster' },
    { slug: 'cbssports', reason: 'UCL US Golazo' },
    { slug: 'bein-sports', reason: 'UCL Global' },
    { slug: 'sonysports', reason: 'UCL India' },
    { slug: 'laliga-sports', reason: 'UEFA TV Feed' },
  ],
  'uefa.europa': [
    { slug: 'tntsports1', reason: 'UEL UK Broadcaster' },
    { slug: 'cbssports', reason: 'UEL US Golazo' },
    { slug: 'bein-sports', reason: 'UEL Global' },
    { slug: 'sonysports', reason: 'UEL India' },
  ],
  'usa.1': [
    { slug: 'foxsports', reason: 'MLS US Broadcaster' },
    { slug: 'tudn', reason: 'MLS Spanish Feed' },
    { slug: 'tsn-sports', reason: 'MLS Canada' },
    { slug: 'fubosports', reason: 'US Sports Live' },
  ],
};

const FOOTBALL_PRIORITY_SLUGS = new Set([
  'tntsports1',
  'skysports',
  'bein-sports',
  'laliga-sports',
  'nbcsports',
  'cbssports',
  'fubosports',
  'premiersports',
  'dsports',
  'sonysports',
  'foxsports',
  'sportdigital',
  'cazetv',
  'tudn',
  'telemundo',
  'sportitalia',
  'adsports',
  'dubaisports',
  'cosmotesport',
  'novasports',
  'euro-sports',
  'tsn-sports',
  'sportv',
  'sporttvnew',
  'tyc-sports',
  'star-sports-',
  'fancode-',
  'starzplay',
  'channel4',
]);

function normalizeTextTokens(value: string): string {
  return normalizePlayerLookupKey(value);
}

function teamMatchesText(aliases: string[], text: string): boolean {
  const cleanText = normalizeTextTokens(text);
  if (!cleanText || aliases.length === 0) return false;
  return aliases.some((alias) => {
    if (!alias) return false;
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`).test(cleanText);
  });
}

export function matchCricifyEvents(
  events: CricifyEvent[],
  query: FixtureMatchQuery
): CricifyMatchedEvent[] {
  const homeAliases = buildTeamMatchAliases(
    query.homeName,
    query.homeShort || '',
    query.homeAbbr || ''
  );
  const awayAliases = buildTeamMatchAliases(
    query.awayName,
    query.awayShort || '',
    query.awayAbbr || ''
  );

  const matched: CricifyMatchedEvent[] = [];

  for (const ev of events) {
    const teamA = ev.teamAName || '';
    const teamB = ev.teamBName || '';
    const title = ev.title || '';

    const homeInA =
      (teamA && (clubNamesMatch(query.homeName, teamA) || clubNamesMatch(query.homeShort || '', teamA))) ||
      teamMatchesText(homeAliases, title);
    const awayInB =
      (teamB && (clubNamesMatch(query.awayName, teamB) || clubNamesMatch(query.awayShort || '', teamB))) ||
      teamMatchesText(awayAliases, title);

    const homeInB =
      teamB && (clubNamesMatch(query.homeName, teamB) || clubNamesMatch(query.homeShort || '', teamB));
    const awayInA =
      teamA && (clubNamesMatch(query.awayName, teamA) || clubNamesMatch(query.awayShort || '', teamA));

    let score = 0;
    let reason = '';

    if ((homeInA && awayInB) || (homeInB && awayInA)) {
      score = 100;
      reason = 'Exact fixture match';
    } else if (
      teamMatchesText(homeAliases, title) &&
      teamMatchesText(awayAliases, title)
    ) {
      score = 95;
      reason = 'Fixture title match';
    } else if (
      ev.eventCat.toLowerCase() === 'football' &&
      (homeInA || awayInB || homeInB || awayInA)
    ) {
      score = 45;
      reason = 'Club event feed';
    }

    if (score > 0) {
      matched.push({
        ...ev,
        matchScore: score,
        matchReason: reason,
      });
    }
  }

  return matched.sort((a, b) => b.matchScore - a.matchScore || b.priority - a.priority);
}

export function matchCricifyChannels(
  channels: CricifyChannelSummary[],
  query: FixtureMatchQuery
): { matchedChannels: CricifyChannelMatch[]; orderedChannels: CricifyChannelSummary[] } {
  const bySlug = new Map<string, CricifyChannelSummary>();
  for (const ch of channels) {
    bySlug.set(ch.slug.toLowerCase(), ch);
  }

  const matchedMap = new Map<string, CricifyChannelMatch>();
  const broadcasts = (query.broadcasts || []).filter(Boolean);

  for (const br of broadcasts) {
    for (const rule of BROADCASTER_RULES) {
      if (!rule.pattern.test(br)) continue;
      rule.slugs.forEach((slug, idx) => {
        const ch = bySlug.get(slug.toLowerCase());
        if (!ch) return;
        const score = 100 - idx * 5;
        const existing = matchedMap.get(ch.slug);
        if (!existing || score > existing.score) {
          matchedMap.set(ch.slug, {
            ...ch,
            matchReason: `${br.trim()} · ${rule.label}`,
            score,
          });
        }
      });
    }
  }

  const leagueDefaults = LEAGUE_DEFAULT_CHANNELS[String(query.league || '')] || [];
  leagueDefaults.forEach((entry, idx) => {
    const ch = bySlug.get(entry.slug.toLowerCase());
    if (!ch) return;
    const score = 60 - idx * 4;
    if (!matchedMap.has(ch.slug)) {
      matchedMap.set(ch.slug, {
        ...ch,
        matchReason: entry.reason,
        score,
      });
    }
  });

  const matchedChannels = Array.from(matchedMap.values()).sort(
    (a, b) => b.score - a.score || a.title.localeCompare(b.title)
  );

  const orderedChannels = [...channels].sort((a, b) => {
    const aMatched = matchedMap.get(a.slug)?.score || 0;
    const bMatched = matchedMap.get(b.slug)?.score || 0;
    if (aMatched !== bMatched) return bMatched - aMatched;
    const aFoot = FOOTBALL_PRIORITY_SLUGS.has(a.slug.toLowerCase()) ? 1 : 0;
    const bFoot = FOOTBALL_PRIORITY_SLUGS.has(b.slug.toLowerCase()) ? 1 : 0;
    if (aFoot !== bFoot) return bFoot - aFoot;
    return a.title.localeCompare(b.title);
  });

  return { matchedChannels, orderedChannels };
}

export function selectCricifyVodCategories(
  categories: CricifyCategory[]
): CricifyVodCategorySummary[] {
  const preferredOrder = ['205', '190', '166', '18', '173', '126', '203'];
  const byId = new Map<string, CricifyCategory>();
  for (const c of categories) {
    if (c.hasPlaylist) byId.set(c.id, c);
  }
  const out: CricifyVodCategorySummary[] = [];
  for (const id of preferredOrder) {
    const hit = byId.get(id);
    if (hit) {
      out.push({ id: hit.id, title: hit.title, slug: hit.slug });
    }
  }
  return out;
}

export function matchCricifyPlaylistVideos(
  items: CricifyPlaylistItem[],
  query: FixtureMatchQuery,
  proxyBuilder: (item: CricifyPlaylistItem) => string
): MatchVideoClip[] {
  const homeAliases = buildTeamMatchAliases(
    query.homeName,
    query.homeShort || '',
    query.homeAbbr || ''
  );
  const awayAliases = buildTeamMatchAliases(
    query.awayName,
    query.awayShort || '',
    query.awayAbbr || ''
  );
  if (homeAliases.length === 0 || awayAliases.length === 0) return [];

  const clips: MatchVideoClip[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    if (!item.link || !item.name) continue;
    const hay = `${item.name} ${item.groupTitle}`;
    const hasHome = teamMatchesText(homeAliases, hay);
    const hasAway = teamMatchesText(awayAliases, hay);
    if (!hasHome || !hasAway) continue;

    const cleanUrl = item.link.split('|')[0].trim();
    if (!cleanUrl || seen.has(cleanUrl)) continue;
    seen.add(cleanUrl);

    clips.push({
      id: `cricify-pl-${item.id}`,
      headline: item.name,
      description: item.groupTitle ? `Cricify · ${item.groupTitle}` : 'Cricify Match Replay',
      duration: 0,
      category: classifyMatchVideoCategory(item.name, item.groupTitle, 0),
      source: 'Cricify',
      thumbnail: item.logo || undefined,
      hlsUrl: proxyBuilder(item),
      published: query.date,
    });
  }

  return clips;
}

export function buildCricifyEventSummaryText(ev: CricifyEvent): string {
  const parts: string[] = [];
  if (ev.eventCat) parts.push(ev.eventCat);
  if (ev.eventType && ev.eventType !== ev.eventCat) parts.push(ev.eventType);
  if (ev.formats && ev.formats.length > 0) {
    parts.push(`${ev.formats.length} ${ev.formats.length === 1 ? 'feed' : 'feeds'}`);
  }
  return parts.join(' · ') || 'Cricify Event';
}

export function scoreCricifyStreamCandidate(item: CricifyStreamItem): number {
  const link = (item.link || '').toLowerCase();
  const title = (item.title || '').toLowerCase();
  const drm = `${item.drmType || ''} ${item.api || ''}`.toLowerCase();
  let score = 0;

  if (link.includes('.m3u8') || item.type === 4) {
    score += 45;
  } else if (link.includes('.mpd') || item.type === 7) {
    score += 22;
  } else if (/\.(mp4|ts|flv)(?:[?#]|$)/i.test(link)) {
    score += 30;
  }

  if (/widevine|playready/i.test(drm)) {
    score -= 60;
  } else if (drm.includes('clearkey') || item.type === 7) {
    score += 5;
  }

  if (/\b(hd1|hd2|xtra|fhd|1080|english|direct)\b/i.test(title)) {
    score += 8;
  }

  return score;
}

export function sortCricifyStreamCandidates(
  items: CricifyStreamItem[]
): CricifyStreamItem[] {
  return [...items]
    .map((item, idx) => ({ item, idx, score: scoreCricifyStreamCandidate(item) }))
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .map((entry) => entry.item);
}

const KNOWN_SHORT_PREFIXES = new Set([
  'TNT',
  'SKY',
  'PTV',
  'FOX',
  'CBS',
  'NBC',
  'TSN',
  'ESPN',
  'DAZN',
  'BEIN',
  'SONY',
  'HBO',
  'BBC',
  'CNN',
  'TNT1',
]);

export function getCricifyChannelMonogram(title: string): string {
  const cleaned = (title || '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim();
  if (!cleaned) return 'TV';

  const words = cleaned.split(/\s+/).filter(Boolean);
  const first = words[0].toUpperCase();
  if (KNOWN_SHORT_PREFIXES.has(first)) {
    return first.slice(0, 4);
  }
  if (words.length === 1) {
    return first.slice(0, 3);
  }
  if (/^\d+$/.test(words[words.length - 1]) && words.length >= 2) {
    const initials = words
      .slice(0, -1)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('')
      .slice(0, 2);
    return `${initials}${words[words.length - 1]}`.slice(0, 3);
  }
  const initials = words
    .map((w) => w[0]?.toUpperCase() || '')
    .join('')
    .slice(0, 3);
  return initials.length >= 2 ? initials : first.slice(0, 3);
}

export function selectCricifyChannelCategories(
  categories: CricifyCategory[]
): CricifyVodCategorySummary[] {
  const excluded = new Set(['live-events', 'events', 'channels']);
  const eligible = categories
    .filter((c) => !c.hasPlaylist && c.slug && !excluded.has(c.slug.toLowerCase()))
    .map((c) => ({ id: c.id, title: c.title, slug: c.slug }));

  return eligible.sort((a, b) => {
    const aSports = a.slug.toLowerCase() === 'sports' ? 0 : 1;
    const bSports = b.slug.toLowerCase() === 'sports' ? 0 : 1;
    if (aSports !== bSports) return aSports - bSports;
    return 0;
  });
}
