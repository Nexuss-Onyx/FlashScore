import {
  base64ToBytes,
  bytesToBase64UrlNoPad,
  randomBytes,
  readEnv,
  utf8Decode,
} from './bytes.ts';
import { bakerMerge } from './crypto.ts';
import { safeFetch, type LookupAllFn } from './ssrf.ts';
import type { CricifyBootstrapData, CricifyRemoteConfig } from './types.ts';

export const DEFAULT_CRICIFY_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
export const FALLBACK_CRICIFY_BASE_URL = 'https://cfyksbdkh144.top';
export const FALLBACK_CRICIFY_BASE_URLS: readonly string[] = [
  'https://cfyksbdkh144.top',
];

const FALLBACK_TTL_MS = 15_000;
const MAX_RC_PERSIST_AGE_MS = 7 * 24 * 60 * 60_000;

export interface CricifyConfigStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
}

const DEFAULT_CONFIG_STORAGE_KEY = 'flashscore_cricify_cfg_v1';

// Public Android Firebase client configuration extracted from APK resources.arsc
const FIREBASE_PROJECT_ID = 'cfynewtv';
const FIREBASE_APP_ID = '1:185914741153:android:49da167219b6ef69907be033';
const FIREBASE_PACKAGE_NAME = 'com.cricfytv.sports';
const FIREBASE_API_KEY_B64 = 'QUl6YVN5QTAwV2o0bUNPZXkxZEJydmRqWWZUUDVGRl9qOVY3OFBz';

const COUNTRY_EXPRESSION_RE = /device\.country\s+in\s+\[([^\]]*)\]/i;
const QUOTED_ISO_RE = /'([A-Za-z]{2})'/g;

export function stripTrailingSlashes(url: string): string {
  return (url || '').trim().replace(/\/+$/, '');
}

export function isValidHttpBaseUrl(url: string): boolean {
  const clean = stripTrailingSlashes(url);
  if (!clean || clean.length > 512) return false;
  try {
    const parsed = new URL(clean);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function getFirebaseApiKey(): string {
  return (
    readEnv('CRICIFY_FIREBASE_API_KEY') ||
    utf8Decode(base64ToBytes(FIREBASE_API_KEY_B64))
  );
}

function generateFirebaseFid(): string {
  const bytes = randomBytes(17);
  bytes[0] = (bytes[0] & 0x0f) | 0x70;
  return bytesToBase64UrlNoPad(bytes).slice(0, 22);
}

export function evaluateRemoteConfigParam(
  rcJson: Record<string, unknown> | null | undefined,
  key: string,
  countryCode: string
): string | null {
  if (!rcJson || typeof rcJson !== 'object') return null;
  const iso = (countryCode || 'US').trim().toUpperCase();

  // 1. Check Remote Config REST `parameters` + `conditions` schema (Lzy.c)
  const params = rcJson.parameters as Record<string, unknown> | undefined;
  if (params && typeof params === 'object') {
    const paramObj = params[key] as Record<string, unknown> | undefined;
    if (paramObj && typeof paramObj === 'object') {
      const conditionalValues = paramObj.conditionalValues as
        | Record<string, { value?: unknown }>
        | undefined;
      const conditions = Array.isArray(rcJson.conditions)
        ? (rcJson.conditions as Array<Record<string, unknown>>)
        : [];

      if (conditionalValues && iso) {
        for (const cond of conditions) {
          const condName = String(cond?.name ?? '');
          if (!condName || !(condName in conditionalValues)) continue;
          const expr = String(cond?.expression ?? '');
          const countryListMatch = COUNTRY_EXPRESSION_RE.exec(expr);
          if (!countryListMatch) continue;

          const matchedCountries: string[] = [];
          let isoMatch: RegExpExecArray | null;
          QUOTED_ISO_RE.lastIndex = 0;
          while ((isoMatch = QUOTED_ISO_RE.exec(countryListMatch[1])) !== null) {
            matchedCountries.push(isoMatch[1].toUpperCase());
          }
          if (matchedCountries.includes(iso)) {
            const val = conditionalValues[condName]?.value;
            if (typeof val === 'string' && val.trim()) {
              return val.trim();
            }
          }
        }
      }

      const defaultVal = (paramObj.defaultValue as { value?: unknown } | undefined)
        ?.value;
      if (typeof defaultVal === 'string' && defaultVal.trim()) {
        return defaultVal.trim();
      }
    }
  }

  // 2. Check Remote Config client fetch `entries` schema
  const entries = rcJson.entries as Record<string, unknown> | undefined;
  if (entries && typeof entries === 'object') {
    const val = entries[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }

  // 3. Check flat key lookup (for R2 JSON payloads)
  const direct = rcJson[key];
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }

  return null;
}

export function normalizeOutgoingUserAgent(
  currentUa: string | undefined | null,
  configuredUa: string = DEFAULT_CRICIFY_USER_AGENT
): string {
  const trimmed = (currentUa || '').trim();
  if (!trimmed || trimmed.toLowerCase().includes('okhttp')) {
    return configuredUa || DEFAULT_CRICIFY_USER_AGENT;
  }
  return trimmed;
}

export interface CricifyConfigManagerOptions {
  countryCode?: string;
  ttlMs?: number;
  fallbackTtlMs?: number;
  fetchFn?: typeof fetch;
  lookupFn?: LookupAllFn;
  storage?: CricifyConfigStorage;
  storageKey?: string;
  fallbackBaseUrls?: readonly string[];
}

export class CricifyConfigManager {
  private readonly countryCode: string;
  private readonly ttlMs: number;
  private readonly fallbackTtlMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly lookupFn?: LookupAllFn;
  private readonly storage?: CricifyConfigStorage;
  private readonly storageKey: string;
  private readonly fallbackBaseUrls: readonly string[];

  private cached: { config: CricifyRemoteConfig; expiresAt: number } | null = null;
  private persistedLastGood: CricifyRemoteConfig | null = null;
  private inflight: Promise<CricifyRemoteConfig> | null = null;

  constructor(options: CricifyConfigManagerOptions = {}) {
    this.countryCode = (
      options.countryCode ||
      readEnv('CRICIFY_COUNTRY') ||
      'US'
    )
      .trim()
      .toUpperCase();
    this.ttlMs = options.ttlMs ?? 15 * 60_000;
    this.fallbackTtlMs = options.fallbackTtlMs ?? FALLBACK_TTL_MS;
    this.fetchFn = options.fetchFn ?? fetch;
    this.lookupFn = options.lookupFn;
    this.storage = options.storage;
    this.storageKey = options.storageKey ?? DEFAULT_CONFIG_STORAGE_KEY;
    this.fallbackBaseUrls = options.fallbackBaseUrls ?? FALLBACK_CRICIFY_BASE_URLS;
    this.persistedLastGood = this.readPersistedConfig();
  }

  private readPersistedConfig(): CricifyRemoteConfig | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<CricifyRemoteConfig> & { savedAt?: number };
      if (!parsed || typeof parsed !== 'object') return null;
      if (typeof parsed.savedAt === 'number' && Date.now() - parsed.savedAt > MAX_RC_PERSIST_AGE_MS) {
        return null;
      }
      if (!parsed.cricApi2 || !isValidHttpBaseUrl(parsed.cricApi2)) return null;
      return {
        cricApi2: stripTrailingSlashes(parsed.cricApi2),
        cricApi1: parsed.cricApi1 && isValidHttpBaseUrl(parsed.cricApi1)
          ? stripTrailingSlashes(parsed.cricApi1)
          : null,
        userAgent: typeof parsed.userAgent === 'string' && parsed.userAgent.trim()
          ? parsed.userAgent.trim()
          : DEFAULT_CRICIFY_USER_AGENT,
        r2ConfigUrls: Array.isArray(parsed.r2ConfigUrls)
          ? parsed.r2ConfigUrls.filter((u): u is string => typeof u === 'string' && isValidHttpBaseUrl(u))
          : [],
        countryCode: typeof parsed.countryCode === 'string' ? parsed.countryCode : this.countryCode,
        source: parsed.source === 'r2_config' || parsed.source === 'firebase_rc' || parsed.source === 'env'
          ? parsed.source
          : 'fallback',
        fetchedAt: typeof parsed.fetchedAt === 'string' ? parsed.fetchedAt : new Date().toISOString(),
      };
    } catch {
      return null;
    }
  }

  private persistConfig(config: CricifyRemoteConfig): void {
    if (!this.storage || config.source === 'fallback') return;
    if (!isValidHttpBaseUrl(config.cricApi2)) return;
    this.persistedLastGood = config;
    try {
      this.storage.setItem(
        this.storageKey,
        JSON.stringify({ ...config, savedAt: Date.now() })
      );
    } catch {
      // ignore storage quota errors
    }
  }

  recordWorkingBase(baseUrl: string): void {
    const clean = stripTrailingSlashes(baseUrl);
    if (!isValidHttpBaseUrl(clean)) return;
    const baseCfg = this.cached?.config ?? this.persistedLastGood;
    const updated: CricifyRemoteConfig = {
      cricApi2: clean,
      cricApi1:
        baseCfg?.cricApi1 && stripTrailingSlashes(baseCfg.cricApi1) !== clean
          ? stripTrailingSlashes(baseCfg.cricApi1)
          : baseCfg?.cricApi2 && stripTrailingSlashes(baseCfg.cricApi2) !== clean
            ? stripTrailingSlashes(baseCfg.cricApi2)
            : null,
      userAgent: baseCfg?.userAgent || DEFAULT_CRICIFY_USER_AGENT,
      r2ConfigUrls: baseCfg?.r2ConfigUrls || [],
      countryCode: this.countryCode,
      source: baseCfg?.source === 'r2_config' || baseCfg?.source === 'env'
        ? baseCfg.source
        : 'firebase_rc',
      fetchedAt: new Date().toISOString(),
    };
    this.cached = { config: updated, expiresAt: Date.now() + this.ttlMs };
    this.persistConfig(updated);
  }

  getCandidateBases(config: CricifyRemoteConfig): string[] {
    const raw = [
      config.cricApi2,
      config.cricApi1,
      this.persistedLastGood?.cricApi2,
      this.persistedLastGood?.cricApi1,
      ...this.fallbackBaseUrls,
    ];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const candidate of raw) {
      if (!candidate) continue;
      const clean = stripTrailingSlashes(candidate);
      if (!isValidHttpBaseUrl(clean) || seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
    return out;
  }

  invalidate(): void {
    this.cached = null;
  }

  async getConfig(force = false): Promise<CricifyRemoteConfig> {
    const now = Date.now();
    if (!force && this.cached && now < this.cached.expiresAt) {
      return this.cached.config;
    }

    if (!force && this.inflight) {
      return this.inflight;
    }

    const promise = this.loadConfig()
      .then((config) => {
        const effectiveTtl = config.source === 'fallback' ? this.fallbackTtlMs : this.ttlMs;
        this.cached = { config, expiresAt: Date.now() + effectiveTtl };
        this.persistConfig(config);
        return config;
      })
      .finally(() => {
        this.inflight = null;
      });

    this.inflight = promise;
    return promise;
  }

  async getBootstrapData(force = false): Promise<CricifyBootstrapData> {
    const cfg = await this.getConfig(force);
    return {
      apiBase: cfg.cricApi2,
      secondaryApiBase: cfg.cricApi1,
      userAgent: cfg.userAgent,
      countryCode: cfg.countryCode,
      source: cfg.source,
      r2ConfigUrls: cfg.r2ConfigUrls,
      fetchedAt: cfg.fetchedAt,
    };
  }

  private async loadConfig(): Promise<CricifyRemoteConfig> {
    const fetchedAt = new Date().toISOString();
    const envBase = stripTrailingSlashes(readEnv('CRICIFY_API_BASE') || '');
    const envUa = (readEnv('CRICIFY_USER_AGENT') || '').trim();

    if (envBase && isValidHttpBaseUrl(envBase)) {
      const envSecondary = stripTrailingSlashes(readEnv('CRICIFY_API_SECONDARY') || '');
      return {
        cricApi2: envBase,
        cricApi1: envSecondary && isValidHttpBaseUrl(envSecondary) ? envSecondary : null,
        userAgent: envUa || DEFAULT_CRICIFY_USER_AGENT,
        r2ConfigUrls: [],
        countryCode: this.countryCode,
        source: 'env',
        fetchedAt,
      };
    }

    let rcPayload: Record<string, unknown> | null = null;
    try {
      rcPayload = await this.fetchFirebaseRemoteConfig();
    } catch {
      rcPayload = null;
    }

    const rcCricApi2 = stripTrailingSlashes(
      evaluateRemoteConfigParam(rcPayload, 'cric_api2', this.countryCode) || ''
    );
    const rcCricApi1 = stripTrailingSlashes(
      evaluateRemoteConfigParam(rcPayload, 'cric_api1', this.countryCode) || ''
    );
    const rcUserAgent =
      evaluateRemoteConfigParam(rcPayload, 'userAgent', this.countryCode) || '';
    const r2Raw =
      evaluateRemoteConfigParam(rcPayload, 'r2_config_urls', this.countryCode) || '';
    const r2ConfigUrls = r2Raw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => isValidHttpBaseUrl(s));

    // Lzy.b/a: attempt r2_config_urls fallback/override blob with Baker.merge
    if (r2ConfigUrls.length > 0) {
      const r2Json = await this.fetchR2Config(r2ConfigUrls);
      if (r2Json) {
        const r2Api2 = stripTrailingSlashes(
          evaluateRemoteConfigParam(r2Json, 'cric_api2', this.countryCode) || ''
        );
        const r2Api1 = stripTrailingSlashes(
          evaluateRemoteConfigParam(r2Json, 'cric_api1', this.countryCode) || ''
        );
        const r2Ua =
          evaluateRemoteConfigParam(r2Json, 'userAgent', this.countryCode) || '';

        if (r2Api2 && isValidHttpBaseUrl(r2Api2)) {
          return {
            cricApi2: r2Api2,
            cricApi1: (r2Api1 && isValidHttpBaseUrl(r2Api1) ? r2Api1 : null)
              || (rcCricApi1 && isValidHttpBaseUrl(rcCricApi1) ? rcCricApi1 : null),
            userAgent: envUa || r2Ua || rcUserAgent || DEFAULT_CRICIFY_USER_AGENT,
            r2ConfigUrls,
            countryCode: this.countryCode,
            source: 'r2_config',
            fetchedAt,
          };
        }
      }
    }

    if (rcCricApi2 && isValidHttpBaseUrl(rcCricApi2)) {
      return {
        cricApi2: rcCricApi2,
        cricApi1: rcCricApi1 && isValidHttpBaseUrl(rcCricApi1) ? rcCricApi1 : null,
        userAgent: envUa || rcUserAgent || DEFAULT_CRICIFY_USER_AGENT,
        r2ConfigUrls,
        countryCode: this.countryCode,
        source: 'firebase_rc',
        fetchedAt,
      };
    }

    if (this.cached?.config?.cricApi2 && isValidHttpBaseUrl(this.cached.config.cricApi2)) {
      return {
        ...this.cached.config,
        source: 'fallback',
        fetchedAt,
      };
    }

    if (this.persistedLastGood?.cricApi2 && isValidHttpBaseUrl(this.persistedLastGood.cricApi2)) {
      return {
        ...this.persistedLastGood,
        source: 'fallback',
        fetchedAt,
      };
    }

    return {
      cricApi2: this.fallbackBaseUrls[0] || FALLBACK_CRICIFY_BASE_URL,
      cricApi1: this.fallbackBaseUrls[1] || null,
      userAgent: envUa || DEFAULT_CRICIFY_USER_AGENT,
      r2ConfigUrls,
      countryCode: this.countryCode,
      source: 'fallback',
      fetchedAt,
    };
  }

  private async fetchWithRetry(
    url: string,
    init: RequestInit & { timeoutMs: number },
    retries = 1
  ): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await safeFetch(url, {
          ...init,
          fetchFn: this.fetchFn,
          lookupFn: this.lookupFn,
        });
        if (res.ok || (res.status < 500 && res.status !== 429) || attempt === retries) {
          return res;
        }
        lastError = new Error(`HTTP ${res.status}`);
      } catch (err) {
        lastError = err;
        if (attempt === retries) throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
    }
    throw lastError instanceof Error ? lastError : new Error('Request failed');
  }

  private async fetchFirebaseRemoteConfig(): Promise<Record<string, unknown>> {
    const apiKey = getFirebaseApiKey();
    const fid = generateFirebaseFid();

    const installUrl = `https://firebaseinstallations.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/installations`;
    const installRes = await this.fetchWithRetry(installUrl, {
      method: 'POST',
      timeoutMs: 7_500,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'x-android-package': FIREBASE_PACKAGE_NAME,
      },
      body: JSON.stringify({
        appId: FIREBASE_APP_ID,
        authVersion: 'FIS_v2',
        fid,
        sdkVersion: 'a:18.0.0',
      }),
    });

    if (!installRes.ok) {
      throw new Error(`Firebase Installations failed (${installRes.status})`);
    }
    const installJson = (await installRes.json()) as {
      authToken?: { token?: string };
    };
    const authToken = installJson?.authToken?.token;
    if (!authToken) {
      throw new Error('Firebase Installations returned empty auth token');
    }

    const rcUrl = `https://firebaseremoteconfig.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/namespaces/firebase:fetch`;
    const rcRes = await this.fetchWithRetry(rcUrl, {
      method: 'POST',
      timeoutMs: 7_500,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'x-goog-firebase-installations-auth': authToken,
        'x-android-package': FIREBASE_PACKAGE_NAME,
      },
      body: JSON.stringify({
        appId: FIREBASE_APP_ID,
        appInstanceId: fid,
        countryCode: this.countryCode,
        languageCode: 'en-US',
        packageName: FIREBASE_PACKAGE_NAME,
        platformVersion: '34',
        sdkVersion: '22.0.0',
        timeZone: 'UTC',
      }),
    });

    if (!rcRes.ok) {
      throw new Error(`Firebase Remote Config fetch failed (${rcRes.status})`);
    }
    return (await rcRes.json()) as Record<string, unknown>;
  }

  private async fetchSingleR2Config(
    candidateUrl: string
  ): Promise<Record<string, unknown>> {
    const res = await safeFetch(candidateUrl, {
      timeoutMs: 6_000,
      fetchFn: this.fetchFn,
      lookupFn: this.lookupFn,
      headers: {
        'User-Agent': DEFAULT_CRICIFY_USER_AGENT,
        Accept: 'application/json, text/plain, */*',
      },
    });
    if (!res.ok) {
      throw new Error(`R2 HTTP ${res.status}`);
    }
    const body = await res.text();
    if (!body.trim()) {
      throw new Error('Empty R2 payload');
    }
    const merged = bakerMerge(body);
    const parsed = JSON.parse(merged);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Invalid R2 config object');
    }
    return parsed as Record<string, unknown>;
  }

  private async fetchR2Config(
    urls: string[]
  ): Promise<Record<string, unknown> | null> {
    if (urls.length === 0) return null;
    if (urls.length === 1) {
      try {
        return await this.fetchSingleR2Config(urls[0]);
      } catch {
        return null;
      }
    }
    try {
      return await Promise.any(urls.map((u) => this.fetchSingleR2Config(u)));
    } catch {
      return null;
    }
  }
}
