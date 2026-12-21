export type CricifyMediaKind =
  | 'hls'
  | 'dash'
  | 'progressive'
  | 'rtmp'
  | 'rtsp'
  | 'embed'
  | 'unknown';

export type CricifyResolutionMethod =
  | 'direct'
  | 'tokenized_api'
  | 'edge_player'
  | 'iframe_bfs'
  | 'html_sniffer'
  | 'youtube_hls'
  | 'dokoplay'
  | 'newembedplay'
  | 'webview_required';

export interface CricifyRemoteConfig {
  cricApi2: string;
  cricApi1: string | null;
  userAgent: string;
  r2ConfigUrls: string[];
  countryCode: string;
  source: 'firebase_rc' | 'r2_config' | 'env' | 'fallback';
  fetchedAt: string;
}

export interface CricifyBootstrapData {
  apiBase: string;
  secondaryApiBase: string | null;
  userAgent: string;
  countryCode: string;
  source: CricifyRemoteConfig['source'];
  r2ConfigUrls: string[];
  fetchedAt: string;
}

export interface CricifySponsor {
  id?: string | number;
  title?: string;
  image?: string;
  link?: string;
  status?: boolean;
  [key: string]: unknown;
}

export interface CricifyAlert {
  title?: string;
  message?: string;
  link?: string;
  buttonText?: string;
  show?: boolean;
  [key: string]: unknown;
}

export interface CricifyAppConfig {
  version?: number;
  cu?: string;
  fu?: string;
  watermark?: string;
  website?: string;
  telegram?: string;
  alert?: CricifyAlert | null;
  sponsor?: CricifySponsor | null;
  raw: Record<string, unknown>;
}

export interface CricifyCategory {
  id: string;
  title: string;
  slug: string;
  image: string;
  catLink: string | null;
  catLinkHeaders: string | null;
  hasPlaylist: boolean;
  isEncrypted: boolean;
  playlistPath: string | null;
  playlistFallbackPath: string | null;
  channelEndpoint: string;
}

export interface CricifyEventCategory {
  id: string;
  title: string;
  slug: string;
  image?: string;
}

export interface CricifyStreamItem {
  title: string;
  link: string;
  api: string | null;
  type: number;
  headers: Record<string, string>;
  drmType: string | null;
  drmLicense: string | null;
  geo: string | null;
}

export interface CricifyEventFormat {
  title: string;
  webLink?: string;
  geo?: string | null;
}

export interface CricifyEvent {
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
  priority: number;
  geo?: string | null;
  formats?: CricifyEventFormat[];
  links: CricifyStreamItem[];
}

export interface CricifyChannelSummary {
  id: string;
  title: string;
  slug: string;
  channelLogo: string;
  category: string;
}

export interface CricifyChannelDetail {
  id: string;
  title: string;
  slug: string;
  channelLogo: string;
  category: string;
  streamUrls: CricifyStreamItem[];
}

export interface CricifyPlaylistItem {
  id: string;
  name: string;
  link: string;
  groupTitle: string;
  logo: string;
  userAgent: string | null;
  referrer: string | null;
  origin: string | null;
  cookie: string | null;
  drmLicense: string | null;
  drmScheme: string | null;
}

export interface CricifyPlaylistResult {
  format: 'cfp1' | 'json_array' | 'json_object' | 'legacy_aes' | 'm3u';
  groups: string[];
  items: CricifyPlaylistItem[];
  sourceUrl?: string;
}

export interface CricifyClearKeyEntry {
  kid: string;
  k: string;
  kidHex?: string;
  kHex?: string;
}

export interface CricifyDrmConfig {
  scheme: 'widevine' | 'playready' | 'clearkey';
  license: string;
  licenseDataUri?: string;
  keys?: CricifyClearKeyEntry[];
}

export interface CricifyResolveInput {
  link: string;
  api?: string | null;
  type?: number | string | null;
  title?: string | null;
  headers?: Record<string, string> | null;
  drmType?: string | null;
  drmLicense?: string | null;
  geo?: string | null;
}

export interface CricifyResolvedStream {
  url: string;
  rawLink: string;
  mediaKind: CricifyMediaKind;
  method: CricifyResolutionMethod;
  title?: string;
  tokenApi?: string;
  initialToken?: string;
  tokenExpiresAt?: number;
  headers: Record<string, string>;
  drm: CricifyDrmConfig | null;
  proxyUrl: string;
  candidates?: string[];
}

export interface CricifyChannelMatch extends CricifyChannelSummary {
  matchReason: string;
  score: number;
}

export interface CricifyMatchedEvent extends CricifyEvent {
  matchScore: number;
  matchReason: string;
}

export interface CricifyVodCategorySummary {
  id: string;
  title: string;
  slug: string;
}

export interface CricifyMatchIntegrationResponse {
  matchedEvents: CricifyMatchedEvent[];
  footballEvents: CricifyEvent[];
  matchedChannels: CricifyChannelMatch[];
  tvChannels: CricifyChannelSummary[];
  vodCategories: CricifyVodCategorySummary[];
  updatedAt: string;
}

