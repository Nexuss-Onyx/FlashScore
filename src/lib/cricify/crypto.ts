import { cbc, gcm } from '@noble/ciphers/aes.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  base64ToBytes,
  base64UrlToBytes,
  bytesToBase64UrlNoPad,
  concatBytes,
  randomBytes,
  readEnv,
  utf8Decode,
  utf8Encode,
  writeUint32BE,
} from './bytes.ts';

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

function getPlaylistMasterKey(masterKeyB64?: string): Uint8Array {
  const b64 =
    masterKeyB64 ||
    readEnv('CRICIFY_PLAYLIST_MASTER_KEY') ||
    DEFAULT_PLAYLIST_MASTER_FRAGMENTS.join('');
  const key = base64ToBytes(b64);
  if (key.length !== 32) {
    throw new Error('Invalid Cricify playlist master key length.');
  }
  return key;
}

function derivePlaylistEncKey(salt16: Uint8Array, master32: Uint8Array): Uint8Array {
  const k1 = hmac(sha256, salt16, master32);
  return hmac(sha256, k1, utf8Encode(CRICIFY_PLAYLIST_KDF_INFO));
}

export function playlistCipherSeal(
  plaintext: string,
  masterKeyB64?: string,
  randomOverride?: { salt?: Uint8Array; nonce?: Uint8Array }
): string {
  const master32 = getPlaylistMasterKey(masterKeyB64);
  const salt = randomOverride?.salt ?? randomBytes(16);
  const nonce = randomOverride?.nonce ?? randomBytes(12);
  if (salt.length !== 16 || nonce.length !== 12) {
    throw new Error('Invalid salt or nonce size for PlaylistCipher.');
  }

  const encKey = derivePlaylistEncKey(salt, master32);
  const aad = utf8Encode(CRICIFY_PLAYLIST_AAD);
  // @noble/ciphers gcm().encrypt returns ciphertext || 16-byte auth tag
  const ctAndTag = gcm(encKey, nonce, aad).encrypt(utf8Encode(plaintext));
  const payload = concatBytes(salt, nonce, ctAndTag);
  return `${CRICIFY_PLAYLIST_PREFIX}${bytesToBase64UrlNoPad(payload)}`;
}

export function playlistCipherOpen(
  token: string,
  masterKeyB64?: string
): string {
  const trimmed = token.trim();
  if (!trimmed.startsWith(CRICIFY_PLAYLIST_PREFIX)) {
    throw new Error('Invalid CFP1 playlist token prefix.');
  }

  const payload = base64UrlToBytes(
    trimmed.slice(CRICIFY_PLAYLIST_PREFIX.length)
  );
  if (payload.length < 44) {
    throw new Error('Truncated CFP1 playlist token.');
  }

  const master32 = getPlaylistMasterKey(masterKeyB64);
  const salt = payload.subarray(0, 16);
  const nonce = payload.subarray(16, 28);
  const ctAndTag = payload.subarray(28);

  const encKey = derivePlaylistEncKey(salt, master32);
  const aad = utf8Encode(CRICIFY_PLAYLIST_AAD);
  const pt = gcm(encKey, nonce, aad).decrypt(ctAndTag);
  return utf8Decode(pt);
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
  ciphertext: Uint8Array,
  key: Uint8Array,
  iv: Uint8Array
): string | null {
  if (ciphertext.length === 0 || ciphertext.length % 16 !== 0) {
    return null;
  }
  try {
    const out = cbc(key, iv).decrypt(ciphertext);
    const text = utf8Decode(out);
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

  let raw: Uint8Array;
  try {
    raw = base64ToBytes(trimmed);
  } catch {
    return input;
  }
  if (raw.length === 0) return input;

  // Attempt 1: iv1 (16B) + stream-XOR'd AES-128-CBC ciphertext
  if (raw.length > 16) {
    const iv1 = raw.subarray(0, 16);
    const ct = new Uint8Array(raw.subarray(16));
    let counter = 0;
    const ctr = new Uint8Array(4);
    for (let pos = 0; pos < ct.length; pos += 32) {
      writeUint32BE(ctr, 0, counter++);
      const pad = sha256(concatBytes(iv1, ctr));
      const end = Math.min(pos + 32, ct.length);
      for (let i = pos; i < end; i++) {
        ct[i] ^= pad[i - pos];
      }
    }
    const derived = sha256(iv1);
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
      utf8Encode(keyStr),
      utf8Encode(ivStr)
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

    const key = base64ToBytes(keyB64);
    const iv = base64ToBytes(ivB64);
    const ct = base64ToBytes(ctB64);

    if (key.length !== 32 || iv.length !== 16 || ct.length === 0) {
      return null;
    }

    const out = cbc(key, iv).decrypt(ct);
    return utf8Decode(out);
  } catch {
    return null;
  }
}
