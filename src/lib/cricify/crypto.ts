import crypto from 'node:crypto';

export const CRICIFY_PLAYLIST_PREFIX = 'CFP1.';
export const CRICIFY_PLAYLIST_AAD = 'CFP1';
export const CRICIFY_PLAYLIST_KDF_INFO = 'cricfy-playlist-v1';
export const CRICIFY_ACCESS_HEADER = 'x-test';

// Assembled from libnative-lib.so .rodata fragments (non-secret client obfuscation key)
const DEFAULT_PLAYLIST_MASTER_FRAGMENTS = [
  'N9xUSHvs/GJ',
  '8wR8Jewp3sh',
  'BOqKoSiRlhfn',
  'N4WZkYo10=',
];

const BAKER_STATIC_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['3hHzxYAgSGI8/ham', 'UqCvkvjecEIz842V'],
  ['MqeYGCT4AYKoHKrT', 'oHKrTQuPx8zl8oJ+'],
];

function getPlaylistMasterKey(masterKeyB64?: string): Buffer {
  const b64 =
    masterKeyB64 ||
    process.env.CRICIFY_PLAYLIST_MASTER_KEY ||
    DEFAULT_PLAYLIST_MASTER_FRAGMENTS.join('');
  const key = Buffer.from(b64, 'base64');
  if (key.length !== 32) {
    throw new Error('Invalid Cricify playlist master key length.');
  }
  return key;
}

function derivePlaylistEncKey(salt16: Buffer, master32: Buffer): Buffer {
  const k1 = crypto.createHmac('sha256', salt16).update(master32).digest();
  return crypto
    .createHmac('sha256', k1)
    .update(Buffer.from(CRICIFY_PLAYLIST_KDF_INFO, 'utf8'))
    .digest();
}

function encodeBase64UrlNoPad(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function decodeBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

export function playlistCipherSeal(
  plaintext: string,
  masterKeyB64?: string,
  randomOverride?: { salt?: Buffer; nonce?: Buffer }
): string {
  const master32 = getPlaylistMasterKey(masterKeyB64);
  const salt = randomOverride?.salt ?? crypto.randomBytes(16);
  const nonce = randomOverride?.nonce ?? crypto.randomBytes(12);
  if (salt.length !== 16 || nonce.length !== 12) {
    throw new Error('Invalid salt or nonce size for PlaylistCipher.');
  }

  const encKey = derivePlaylistEncKey(salt, master32);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey, nonce);
  cipher.setAAD(Buffer.from(CRICIFY_PLAYLIST_AAD, 'utf8'));
  const ct = Buffer.concat([
    cipher.update(Buffer.from(plaintext, 'utf8')),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  const payload = Buffer.concat([salt, nonce, ct, tag]);
  return `${CRICIFY_PLAYLIST_PREFIX}${encodeBase64UrlNoPad(payload)}`;
}

export function playlistCipherOpen(
  token: string,
  masterKeyB64?: string
): string {
  const trimmed = token.trim();
  if (!trimmed.startsWith(CRICIFY_PLAYLIST_PREFIX)) {
    throw new Error('Invalid CFP1 playlist token prefix.');
  }

  const payload = decodeBase64Url(
    trimmed.slice(CRICIFY_PLAYLIST_PREFIX.length)
  );
  if (payload.length < 44) {
    throw new Error('Truncated CFP1 playlist token.');
  }

  const master32 = getPlaylistMasterKey(masterKeyB64);
  const salt = payload.subarray(0, 16);
  const nonce = payload.subarray(16, 28);
  const tag = payload.subarray(payload.length - 16);
  const ct = payload.subarray(28, payload.length - 16);

  const encKey = derivePlaylistEncKey(salt, master32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', encKey, nonce);
  decipher.setAAD(Buffer.from(CRICIFY_PLAYLIST_AAD, 'utf8'));
  decipher.setAuthTag(tag);
  const pt = Buffer.concat([decipher.update(ct), decipher.final()]);
  return pt.toString('utf8');
}

export function utcAccessToken(
  date: Date = new Date(),
  masterKeyB64?: string
): string {
  return playlistCipherSeal(date.toISOString(), masterKeyB64);
}

function isPlausibleJsonText(text: string): boolean {
  const t = text.trimStart();
  return t.startsWith('{') || t.startsWith('[');
}

function tryAes128CbcDecrypt(
  ciphertext: Buffer,
  key: Buffer,
  iv: Buffer
): string | null {
  if (ciphertext.length === 0 || ciphertext.length % 16 !== 0) {
    return null;
  }
  try {
    const decipher = crypto.createDecipheriv('aes-128-cbc', key, iv);
    const out = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const text = out.toString('utf8');
    return isPlausibleJsonText(text) ? text : null;
  } catch {
    return null;
  }
}

export function bakerMerge(input: string): string {
  if (typeof input !== 'string') return '';
  const trimmed = input.trim();
  if (!trimmed) return input;
  if (isPlausibleJsonText(trimmed)) return input;

  let raw: Buffer;
  try {
    raw = Buffer.from(trimmed, 'base64');
  } catch {
    return input;
  }
  if (raw.length === 0) return input;

  // Attempt 1: iv1 (16B) + stream-XOR'd AES-128-CBC ciphertext
  if (raw.length > 16) {
    const iv1 = raw.subarray(0, 16);
    const ct = Buffer.from(raw.subarray(16));
    let counter = 0;
    for (let pos = 0; pos < ct.length; pos += 32) {
      const ctr = Buffer.allocUnsafe(4);
      ctr.writeUInt32BE(counter++, 0);
      const pad = crypto
        .createHash('sha256')
        .update(iv1)
        .update(ctr)
        .digest();
      const end = Math.min(pos + 32, ct.length);
      for (let i = pos; i < end; i++) {
        ct[i] ^= pad[i - pos];
      }
    }
    const derived = crypto.createHash('sha256').update(iv1).digest();
    const decrypted1 = tryAes128CbcDecrypt(
      ct,
      derived.subarray(0, 16),
      derived.subarray(16, 32)
    );
    if (decrypted1 !== null) {
      return decrypted1;
    }
  }

  // Attempt 2: static AES-128-CBC key/iv pairs directly over Base64 payload
  for (const [keyStr, ivStr] of BAKER_STATIC_PAIRS) {
    const decrypted2 = tryAes128CbcDecrypt(
      raw,
      Buffer.from(keyStr, 'utf8'),
      Buffer.from(ivStr, 'utf8')
    );
    if (decrypted2 !== null) {
      return decrypted2;
    }
  }

  // Fail-open identity matching native Baker.merge
  return input;
}

export function unwrapDrakeResponse<T = unknown>(rawBody: string): T {
  const trimmed = rawBody.trim();
  if (trimmed.startsWith('{')) {
    let parsedRaw: Record<string, unknown> | null = null;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsedRaw = obj as Record<string, unknown>;
      }
    } catch {
      parsedRaw = null;
    }

    if (parsedRaw && Object.prototype.hasOwnProperty.call(parsedRaw, 'code')) {
      const codeStr = String(parsedRaw.code ?? '');
      if (codeStr !== '200') {
        const msg =
          typeof parsedRaw.msg === 'string' && parsedRaw.msg
            ? parsedRaw.msg
            : `Upstream returned error code ${codeStr}`;
        throw new Error(msg);
      }
      const merged = bakerMerge(rawBody);
      return JSON.parse(merged) as T;
    }
  }

  const merged = bakerMerge(rawBody);
  return JSON.parse(merged) as T;
}

export function decryptLegacyPlaylistBlob(blob: string): string | null {
  const trimmed = blob.trim();
  if (trimmed.length <= 78) return null;

  try {
    const ctB64 =
      trimmed.slice(0, 10) +
      trimmed.slice(34, trimmed.length - 54) +
      trimmed.slice(trimmed.length - 10);
    const ivB64 = trimmed.slice(10, 34);
    const keyB64 = trimmed.slice(trimmed.length - 54, trimmed.length - 10);

    const key = Buffer.from(keyB64, 'base64');
    const iv = Buffer.from(ivB64, 'base64');
    const ct = Buffer.from(ctB64, 'base64');

    if (key.length !== 32 || iv.length !== 16 || ct.length === 0) {
      return null;
    }

    const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
    const out = Buffer.concat([decipher.update(ct), decipher.final()]);
    return out.toString('utf8');
  } catch {
    return null;
  }
}
