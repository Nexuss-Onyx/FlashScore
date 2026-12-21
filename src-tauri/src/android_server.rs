use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{header, HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::engine::general_purpose::{STANDARD, URL_SAFE, URL_SAFE_NO_PAD};
use base64::Engine;
use flate2::read::{GzDecoder, ZlibDecoder};
use rand::RngCore;
use reqwest::redirect::Policy;
use serde::Deserialize;
use std::collections::HashMap;
use std::io::Read;
use std::net::{IpAddr, TcpListener};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tower_http::cors::CorsLayer;
use url::Url;

const MAX_REDIRECTS: usize = 8;
const MAX_DECOY_BYTES: usize = 8 * 1024 * 1024;
const HLS_CACHE_TTL: Duration = Duration::from_millis(1200);
const HLS_CACHE_MAX: usize = 32;

const ALLOWED_FORWARD_HEADERS: &[&str] = &[
    "user-agent",
    "referer",
    "origin",
    "accept",
    "accept-language",
    "cookie",
    "range",
    "content-type",
    "x-test",
    "x-requested-with",
    "x-goog-api-key",
    "x-goog-firebase-installations-auth",
    "x-android-package",
    "authorization",
    "sec-ch-ua",
    "sec-ch-ua-mobile",
    "sec-ch-ua-platform",
    "if-modified-since",
    "if-none-match",
];

struct CachedManifest {
    body: String,
    saved_at: Instant,
}

#[derive(Clone)]
struct CachedToken {
    token: String,
    soft_expires_at: Instant,
    hard_expires_at: Instant,
}

#[derive(Clone)]
pub struct AndroidState {
    app: AppHandle,
    client: reqwest::Client,
    pub bridge_token: String,
    pub base_url: String,
    started_at: Instant,
    hls_cache: Arc<Mutex<HashMap<String, CachedManifest>>>,
    token_cache: Arc<Mutex<HashMap<String, CachedToken>>>,
}

#[derive(Clone)]
pub struct StartedAndroidServer {
    pub url: String,
    pub port: u16,
    pub bridge_token: String,
    pub state: AndroidState,
}

impl AndroidState {
    pub fn clear_hls_cache(&self) {
        if let Ok(mut map) = self.hls_cache.lock() {
            map.clear();
        }
        if let Ok(mut tmap) = self.token_cache.lock() {
            tmap.clear();
        }
    }
}

fn cors_error(status: StatusCode, msg: &'static str) -> Response {
    Response::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "*")
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(Body::from(msg))
        .unwrap_or_else(|_| status.into_response())
}

fn make_token() -> String {
    let mut bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut bytes);
    let mut out = String::with_capacity(48);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn is_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || o[0] == 0
                || (o[0] == 100 && (64..=127).contains(&o[1]))
        }
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_blocked_ip(IpAddr::V4(mapped));
            }
            let seg0 = v6.segments()[0];
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (seg0 & 0xfe00) == 0xfc00
                || (seg0 & 0xffc0) == 0xfe80
        }
    }
}

async fn parse_and_verify_safe_url(raw: &str) -> Result<Url, (StatusCode, &'static str)> {
    let parsed = Url::parse(raw.trim()).map_err(|_| (StatusCode::BAD_REQUEST, "Invalid URL"))?;
    match parsed.scheme() {
        "http" | "https" => {}
        _ => return Err((StatusCode::BAD_REQUEST, "Unsupported URL scheme")),
    }
    let host = parsed
        .host_str()
        .ok_or((StatusCode::BAD_REQUEST, "Missing host"))?
        .trim_matches(['[', ']'])
        .to_lowercase();
    if host.is_empty()
        || host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
    {
        return Err((StatusCode::FORBIDDEN, "Blocked local host"));
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        if is_blocked_ip(ip) {
            return Err((StatusCode::FORBIDDEN, "Blocked private IP"));
        }
        return Ok(parsed);
    }
    let port = parsed.port_or_known_default().unwrap_or(80);
    let addrs = tokio::net::lookup_host((host.as_str(), port))
        .await
        .map_err(|_| (StatusCode::BAD_GATEWAY, "DNS resolution failed"))?;
    let mut seen_any = false;
    for addr in addrs {
        seen_any = true;
        if is_blocked_ip(addr.ip()) {
            return Err((StatusCode::FORBIDDEN, "Blocked private DNS address"));
        }
    }
    if !seen_any {
        return Err((StatusCode::BAD_GATEWAY, "Host did not resolve"));
    }
    Ok(parsed)
}

fn sanitize_headers(raw: &HashMap<String, String>) -> HeaderMap {
    let mut out = HeaderMap::new();
    for (k, v) in raw {
        let lower = k.to_ascii_lowercase();
        if !ALLOWED_FORWARD_HEADERS.contains(&lower.as_str()) {
            continue;
        }
        let clean = v.replace(['\r', '\n'], "");
        if clean.is_empty() || clean.len() > 2048 {
            continue;
        }
        if let (Ok(name), Ok(val)) = (
            HeaderName::from_bytes(lower.as_bytes()),
            HeaderValue::from_str(&clean),
        ) {
            out.insert(name, val);
        }
    }
    out
}

fn decode_header_blob(encoded: &str) -> HashMap<String, String> {
    if encoded.is_empty() || encoded.len() > 4096 {
        return HashMap::new();
    }
    let decoded = URL_SAFE_NO_PAD
        .decode(encoded)
        .or_else(|_| URL_SAFE.decode(encoded))
        .or_else(|_| STANDARD.decode(encoded));
    let Ok(bytes) = decoded else {
        return HashMap::new();
    };
    serde_json::from_slice::<HashMap<String, String>>(&bytes).unwrap_or_default()
}

fn encode_header_blob(headers: &HashMap<String, String>) -> String {
    if headers.is_empty() {
        return String::new();
    }
    let Ok(bytes) = serde_json::to_vec(headers) else {
        return String::new();
    };
    URL_SAFE_NO_PAD.encode(bytes)
}

async fn send_safe_request(
    client: &reqwest::Client,
    method: Method,
    initial_url: &str,
    mut headers: HeaderMap,
    body: Option<String>,
    timeout: Duration,
) -> Result<(reqwest::Response, Url), (StatusCode, &'static str)> {
    let mut current_url = parse_and_verify_safe_url(initial_url).await?;
    let mut current_method = method;
    let mut current_body = body;

    for _ in 0..=MAX_REDIRECTS {
        let req_method = reqwest::Method::from_bytes(current_method.as_str().as_bytes())
            .unwrap_or(reqwest::Method::GET);
        let mut req = client
            .request(req_method, current_url.clone())
            .headers(headers.clone())
            .timeout(timeout);
        if let Some(b) = current_body.clone() {
            req = req.body(b);
        }
        let resp = req
            .send()
            .await
            .map_err(|_| (StatusCode::BAD_GATEWAY, "Upstream request failed"))?;

        let status = resp.status();
        if status.is_redirection() {
            if let Some(loc) = resp.headers().get(reqwest::header::LOCATION) {
                if let Ok(loc_str) = loc.to_str() {
                    if let Ok(next) = current_url.join(loc_str) {
                        let prev_origin = current_url.origin();
                        let next_url = parse_and_verify_safe_url(next.as_str()).await?;
                        if next_url.origin() != prev_origin {
                            headers.remove(header::AUTHORIZATION);
                            headers.remove(header::COOKIE);
                            headers.remove(HeaderName::from_static("x-test"));
                        }
                        current_url = next_url;
                        if status == reqwest::StatusCode::SEE_OTHER
                            || ((status == reqwest::StatusCode::MOVED_PERMANENTLY
                                || status == reqwest::StatusCode::FOUND)
                                && current_method == Method::POST)
                        {
                            current_method = Method::GET;
                            current_body = None;
                        }
                        continue;
                    }
                }
            }
        }
        return Ok((resp, current_url));
    }
    Err((StatusCode::BAD_GATEWAY, "Too many redirects"))
}

fn rewrite_manifest(manifest: &str, base_url: &Url, proxy_fn: &dyn Fn(&str) -> String) -> String {
    let mut out = String::with_capacity(manifest.len() + 256);
    for line in manifest.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            out.push('\n');
            continue;
        }
        if trimmed.starts_with('#') {
            let mut rebuilt = String::with_capacity(line.len());
            let mut rest = line;
            while let Some(idx) = rest.find("URI=\"") {
                rebuilt.push_str(&rest[..idx + 5]);
                let after = &rest[idx + 5..];
                if let Some(end) = after.find('"') {
                    let uri = &after[..end];
                    if uri.starts_with("data:") || uri.starts_with("blob:") {
                        rebuilt.push_str(uri);
                    } else if let Ok(abs) = base_url.join(uri) {
                        if abs.scheme() == "http" || abs.scheme() == "https" {
                            rebuilt.push_str(&proxy_fn(abs.as_str()));
                        } else {
                            rebuilt.push_str(uri);
                        }
                    } else {
                        rebuilt.push_str(uri);
                    }
                    rebuilt.push('"');
                    rest = &after[end + 1..];
                } else {
                    rebuilt.push_str(after);
                    rest = "";
                    break;
                }
            }
            rebuilt.push_str(rest);
            out.push_str(&rebuilt);
            out.push('\n');
            continue;
        }
        if let Ok(abs) = base_url.join(trimmed) {
            if abs.scheme() == "http" || abs.scheme() == "https" {
                out.push_str(&proxy_fn(abs.as_str()));
                out.push('\n');
                continue;
            }
        }
        out.push_str(line);
        out.push('\n');
    }
    out
}

fn has_absolute_base_url(mpd: &str) -> bool {
    let mut rest = mpd;
    while let Some(pos) = rest.find("<BaseURL") {
        let after_tag = &rest[pos + 8..];
        let Some(gt) = after_tag.find('>') else {
            break;
        };
        let value = after_tag[gt + 1..].trim_start();
        if value.starts_with("http://") || value.starts_with("https://") {
            return true;
        }
        rest = &after_tag[gt + 1..];
    }
    false
}

fn rewrite_dash_manifest(mpd: &str, resolved_url: &Url) -> String {
    if has_absolute_base_url(mpd) {
        return mpd.to_string();
    }
    let Ok(dir) = resolved_url.join("./") else {
        return mpd.to_string();
    };
    let escaped = dir
        .as_str()
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;");
    if let Some(start) = mpd.find("<MPD") {
        if let Some(end_rel) = mpd[start..].find('>') {
            let insert_at = start + end_rel + 1;
            let mut out = String::with_capacity(mpd.len() + escaped.len() + 32);
            out.push_str(&mpd[..insert_at]);
            out.push_str(&format!("<BaseURL>{escaped}</BaseURL>"));
            out.push_str(&mpd[insert_at..]);
            return out;
        }
    }
    mpd.to_string()
}

fn is_valid_ts_at(buf: &[u8], off: usize) -> bool {
    if off + 188 > buf.len() {
        return false;
    }
    if buf[off] != 0x47 {
        return false;
    }
    if off + 188 < buf.len() && buf[off + 188] != 0x47 {
        return false;
    }
    true
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn paeth(a: u8, b: u8, c: u8) -> u8 {
    let (a_i, b_i, c_i) = (a as i32, b as i32, c as i32);
    let p = a_i + b_i - c_i;
    let pa = (p - a_i).abs();
    let pb = (p - b_i).abs();
    let pc = (p - c_i).abs();
    if pa <= pb && pa <= pc {
        a
    } else if pb <= pc {
        b
    } else {
        c
    }
}

fn extract_png_tiktik_raw(buf: &[u8]) -> Option<Vec<u8>> {
    let (mut width, mut height, mut bit_depth, mut color_type) = (0usize, 0usize, 0u8, 0u8);
    let mut idat = Vec::new();
    let mut pos = 8usize;
    while pos + 12 <= buf.len() {
        let len = u32::from_be_bytes([buf[pos], buf[pos + 1], buf[pos + 2], buf[pos + 3]]) as usize;
        let kind = &buf[pos + 4..pos + 8];
        let start = pos + 8;
        let end = start.checked_add(len)?;
        if end + 4 > buf.len() {
            break;
        }
        if kind == b"IHDR" && len >= 13 {
            width = u32::from_be_bytes([buf[start], buf[start + 1], buf[start + 2], buf[start + 3]])
                as usize;
            height = u32::from_be_bytes([
                buf[start + 4],
                buf[start + 5],
                buf[start + 6],
                buf[start + 7],
            ]) as usize;
            bit_depth = buf[start + 8];
            color_type = buf[start + 9];
        } else if kind == b"IDAT" {
            idat.extend_from_slice(&buf[start..end]);
        } else if kind == b"IEND" {
            break;
        }
        pos = end + 4;
    }
    if width == 0 || height == 0 || bit_depth != 8 || (color_type != 2 && color_type != 6) {
        return None;
    }
    let bpp = if color_type == 6 { 4usize } else { 3usize };
    let stride = width.checked_mul(bpp)?;
    let expected = (stride + 1).checked_mul(height)?;
    if expected > 24 * 1024 * 1024 || idat.is_empty() {
        return None;
    }
    let mut dec = ZlibDecoder::new(idat.as_slice());
    let mut raw = Vec::new();
    dec.by_ref()
        .take((expected + 1024) as u64)
        .read_to_end(&mut raw)
        .ok()?;
    if raw.len() < expected {
        return None;
    }
    let mut rgb = Vec::with_capacity(width * height * 3);
    let mut prev = vec![0u8; stride];
    for y in 0..height {
        let rs = y * (stride + 1);
        let filter = raw[rs];
        let mut row = vec![0u8; stride];
        for x in 0..stride {
            let v = raw[rs + 1 + x];
            let a = if x >= bpp { row[x - bpp] } else { 0 };
            let b = prev[x];
            let c = if x >= bpp { prev[x - bpp] } else { 0 };
            row[x] = match filter {
                1 => v.wrapping_add(a),
                2 => v.wrapping_add(b),
                3 => v.wrapping_add(((a as u16 + b as u16) >> 1) as u8),
                4 => v.wrapping_add(paeth(a, b, c)),
                _ => v,
            };
        }
        for px in 0..width {
            let base = px * bpp;
            rgb.extend_from_slice(&row[base..base + 3]);
        }
        prev = row;
    }
    let tag = b"TIKTIKRAW";
    if rgb.len() < tag.len() + 4 || &rgb[..tag.len()] != tag {
        return None;
    }
    let plen = u32::from_be_bytes([rgb[9], rgb[10], rgb[11], rgb[12]]) as usize;
    let pstart = tag.len() + 4;
    if plen == 0 || pstart + plen > rgb.len() {
        return None;
    }
    Some(rgb[pstart..pstart + plen].to_vec())
}

fn is_non_ts_media_or_text(buf: &[u8]) -> bool {
    if buf.len() >= 8 {
        let b = &buf[4..8];
        if b == b"ftyp"
            || b == b"styp"
            || b == b"moof"
            || b == b"sidx"
            || b == b"emsg"
            || b == b"free"
            || b == b"mdat"
        {
            return true;
        }
    }
    if buf.len() >= 4 && buf[0] == 0x1a && buf[1] == 0x45 && buf[2] == 0xdf && buf[3] == 0xa3 {
        return true;
    }
    let mut start = 0usize;
    let max_ws = buf.len().min(32);
    while start < max_ws && matches!(buf[start], b' ' | b'\t' | b'\r' | b'\n') {
        start += 1;
    }
    if start < buf.len() {
        if matches!(buf[start], b'{' | b'[') {
            return true;
        }
        let end = buf.len().min(start + 16);
        let head = String::from_utf8_lossy(&buf[start..end]).to_ascii_lowercase();
        if head.starts_with("#extm3u")
            || head.starts_with("<?xml")
            || head.starts_with("<mpd")
            || head.starts_with("<!doctype")
            || head.starts_with("<html")
            || head.starts_with("webvtt")
        {
            return true;
        }
    }
    false
}

fn strip_decoy_header(buf: Vec<u8>) -> (Vec<u8>, bool) {
    if buf.len() < 10 {
        return (buf, false);
    }
    let is_webp = buf.len() >= 12 && &buf[0..4] == b"RIFF" && &buf[8..12] == b"WEBP";
    let is_png = buf.len() >= 8 && &buf[0..8] == b"\x89PNG\r\n\x1a\n";
    let has_px = find_subslice(&buf[..buf.len().min(4096)], b"TIKTIKPX").is_some();

    if !is_webp && !is_png && !has_px && is_valid_ts_at(&buf, 0) {
        return (buf, false);
    }

    if is_webp {
        let mut pos = 12usize;
        while pos + 8 <= buf.len() {
            let tag = &buf[pos..pos + 4];
            let len =
                u32::from_le_bytes([buf[pos + 4], buf[pos + 5], buf[pos + 6], buf[pos + 7]])
                    as usize;
            let ds = pos + 8;
            if ds + len > buf.len() {
                break;
            }
            if tag == b"EXIF" && len > 188 && is_valid_ts_at(&buf, ds) {
                return (buf[ds..ds + len].to_vec(), true);
            }
            pos = ds + len + (len & 1);
        }
    }

    if is_png {
        if let Some(px_idx) = find_subslice(&buf, b"TIKTIKPX") {
            let after = px_idx + 8;
            if is_valid_ts_at(&buf, after) {
                return (buf[after..].to_vec(), true);
            }
        }
        if let Some(extracted) = extract_png_tiktik_raw(&buf) {
            if is_valid_ts_at(&extracted, 0) {
                return (extracted, true);
            }
        }
    }

    if let Some(idx) = find_subslice(&buf, b"TIKTIKTSGZ") {
        let after = idx + 10;
        if after < buf.len() && buf[after] == 0x47 {
            return (buf[after..].to_vec(), true);
        }
    }

    if let Some(idx) = find_subslice(&buf, b"TIKTIK") {
        let gz_start = idx + 6;
        if gz_start + 2 < buf.len() && buf[gz_start] == 0x1f && buf[gz_start + 1] == 0x8b {
            let mut dec = GzDecoder::new(&buf[gz_start..]);
            let mut out = Vec::new();
            if dec
                .by_ref()
                .take((24 * 1024 * 1024) as u64)
                .read_to_end(&mut out)
                .is_ok()
                && out.len() >= 188
            {
                return (out, true);
            }
        }
    }

    if !is_webp && !is_png && is_non_ts_media_or_text(&buf) {
        return (buf, false);
    }

    if buf.len() >= 188 {
        let require_three = buf.len() >= 377;
        for i in 0..=buf.len() - 188 {
            if buf[i] != 0x47 {
                continue;
            }
            if require_three {
                if i + 376 < buf.len() && buf[i + 188] == 0x47 && buf[i + 376] == 0x47 {
                    if i == 0 {
                        return (buf, false);
                    }
                    return (buf[i..].to_vec(), true);
                }
            } else if is_valid_ts_at(&buf, i) {
                if i == 0 {
                    return (buf, false);
                }
                return (buf[i..].to_vec(), true);
            }
        }
    }
    (buf, false)
}

async fn api_health(State(st): State<AndroidState>) -> impl IntoResponse {
    let cache_entries = st.hls_cache.lock().map(|m| m.len()).unwrap_or(0);
    Json(serde_json::json!({
        "ok": true,
        "android": true,
        "desktop": false,
        "engine": "tauri-rust-axum",
        "uptimeSec": st.started_at.elapsed().as_secs(),
        "hlsManifestCacheEntries": cache_entries
    }))
}

async fn api_clear_cache(State(st): State<AndroidState>) -> impl IntoResponse {
    st.clear_hls_cache();
    Json(serde_json::json!({ "ok": true }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NativeFetchReq {
    url: String,
    #[serde(default)]
    method: Option<String>,
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    timeout_ms: Option<u64>,
}

pub async fn execute_native_fetch(
    state: &AndroidState,
    raw_url: &str,
    method_str: Option<&str>,
    raw_headers: &HashMap<String, String>,
    body: Option<String>,
    timeout_ms: Option<u64>,
) -> Result<(StatusCode, String, String, Vec<u8>), (StatusCode, &'static str)> {
    let method = method_str
        .and_then(|m| Method::from_bytes(m.to_ascii_uppercase().as_bytes()).ok())
        .unwrap_or(Method::GET);
    let timeout = Duration::from_millis(timeout_ms.unwrap_or(10_000).clamp(500, 20_000));
    let mut headers = sanitize_headers(raw_headers);
    if !headers.contains_key(header::USER_AGENT) {
        headers.insert(
            header::USER_AGENT,
            HeaderValue::from_static("Mozilla/5.0 (compatible; FlashScore/1.0)"),
        );
    }

    let (resp, resolved) =
        send_safe_request(&state.client, method, raw_url, headers, body, timeout).await?;
    let status =
        StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    let final_url = resolved.to_string();
    let bytes = resp
        .bytes()
        .await
        .map_err(|_| (StatusCode::BAD_GATEWAY, "Failed reading upstream body"))?;
    Ok((status, ct, final_url, bytes.to_vec()))
}

async fn native_fetch(
    State(st): State<AndroidState>,
    req_headers: HeaderMap,
    Json(payload): Json<NativeFetchReq>,
) -> Response {
    let tok = req_headers
        .get("x-flashscore-bridge")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if tok != st.bridge_token {
        return (StatusCode::FORBIDDEN, "Unauthorized bridge request").into_response();
    }

    match execute_native_fetch(
        &st,
        &payload.url,
        payload.method.as_deref(),
        &payload.headers,
        payload.body,
        payload.timeout_ms,
    )
    .await
    {
        Ok((status, ct, final_url, bytes)) => {
            let mut builder = Response::builder()
                .status(status)
                .header(header::CONTENT_TYPE, ct);
            if let Ok(hv) = HeaderValue::from_str(&final_url) {
                builder = builder.header(HeaderName::from_static("x-flashscore-final-url"), hv);
            }
            builder
                .body(Body::from(bytes))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        Err((code, msg)) => (code, msg).into_response(),
    }
}

fn build_token_cache_key(token_api: &str, headers: &HashMap<String, String>) -> String {
    let mut pairs: Vec<String> = headers
        .iter()
        .map(|(k, v)| format!("{}={}", k.to_ascii_lowercase(), v))
        .collect();
    pairs.sort();
    format!("{token_api}|{}", pairs.join("&"))
}

fn apply_token_to_url(raw_url: &str, token: &str) -> String {
    let Ok(mut u) = Url::parse(raw_url) else {
        return raw_url.to_string();
    };
    let existing: Vec<(String, String)> = u
        .query_pairs()
        .filter(|(k, _)| k != "t" && k != "_")
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    {
        let mut qp = u.query_pairs_mut();
        qp.clear();
        for (k, v) in existing {
            qp.append_pair(&k, &v);
        }
        qp.append_pair("t", token);
        qp.append_pair("_", &now_ms.to_string());
    }
    u.to_string()
}

async fn fetch_cricify_token(
    st: &AndroidState,
    token_api: &str,
    raw_headers: &HashMap<String, String>,
    req_headers: &HeaderMap,
    force_refresh: bool,
) -> Result<String, (StatusCode, &'static str)> {
    let key = build_token_cache_key(token_api, raw_headers);
    let now = Instant::now();
    let existing = st.token_cache.lock().ok().and_then(|m| m.get(&key).cloned());

    if !force_refresh {
        if let Some(ref entry) = existing {
            if now < entry.soft_expires_at {
                return Ok(entry.token.clone());
            }
        }
    }

    let fetched = async {
        let (resp, _) = send_safe_request(
            &st.client,
            Method::GET,
            token_api,
            req_headers.clone(),
            None,
            Duration::from_secs(8),
        )
        .await?;
        if !resp.status().is_success() {
            return Err((StatusCode::BAD_GATEWAY, "Token API HTTP error"));
        }
        let text = resp
            .text()
            .await
            .map_err(|_| (StatusCode::BAD_GATEWAY, "Token API read error"))?;
        let val: serde_json::Value = serde_json::from_str(text.trim())
            .map_err(|_| (StatusCode::BAD_GATEWAY, "Token API non-JSON response"))?;
        let token = val
            .get("token")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or((StatusCode::BAD_GATEWAY, "Token API missing token field"))?
            .to_string();
        let ttl_sec = val
            .get("ttl")
            .and_then(|v| v.as_u64())
            .unwrap_or(120)
            .clamp(20, 86_400);
        let ts = Instant::now();
        let entry = CachedToken {
            token: token.clone(),
            soft_expires_at: ts + Duration::from_secs(ttl_sec / 2),
            hard_expires_at: ts + Duration::from_secs(ttl_sec.saturating_sub(2)),
        };
        if let Ok(mut map) = st.token_cache.lock() {
            if map.len() > 64 {
                map.clear();
            }
            map.insert(key.clone(), entry);
        }
        Ok(token)
    }
    .await;

    match fetched {
        Ok(tok) => Ok(tok),
        Err(err) => {
            if let Some(entry) = existing {
                if Instant::now() < entry.hard_expires_at {
                    return Ok(entry.token);
                }
            }
            Err(err)
        }
    }
}

fn build_cricify_child_proxy_url(
    base: &str,
    target: &str,
    encoded_blob: &str,
    token_api: Option<&str>,
) -> String {
    let encoded_url =
        url::form_urlencoded::byte_serialize(target.as_bytes()).collect::<String>();
    let mut out = format!("{base}/api/cricify/hls?url={encoded_url}");
    if !encoded_blob.is_empty() {
        out.push_str("&h=");
        out.push_str(encoded_blob);
    }
    if let Some(api) = token_api {
        let lower = target.to_ascii_lowercase();
        if !api.is_empty() && (lower.contains(".m3u8") || lower.contains(".php")) {
            let encoded_api =
                url::form_urlencoded::byte_serialize(api.as_bytes()).collect::<String>();
            out.push_str("&tokenApi=");
            out.push_str(&encoded_api);
        }
    }
    out
}

async fn proxy_hls_common(
    st: AndroidState,
    raw_url: String,
    custom_headers: HashMap<String, String>,
    incoming_headers: HeaderMap,
    is_cricify: bool,
    token_api: Option<String>,
) -> Response {
    if raw_url.is_empty() {
        return cors_error(StatusCode::BAD_REQUEST, "Missing stream url");
    }

    let has_range = incoming_headers.get(header::RANGE).is_some();
    let active_token_api = token_api.filter(|s| !s.trim().is_empty());

    if !is_cricify && !has_range {
        if let Ok(map) = st.hls_cache.lock() {
            if let Some(hit) = map.get(&raw_url) {
                if hit.saved_at.elapsed() < HLS_CACHE_TTL {
                    return Response::builder()
                        .status(StatusCode::OK)
                        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                        .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "*")
                        .header(header::CONTENT_TYPE, "application/vnd.apple.mpegurl; charset=utf-8")
                        .header(header::CACHE_CONTROL, "no-store, no-cache, must-revalidate")
                        .body(Body::from(hit.body.clone()))
                        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
                }
            }
        }
    }

    let mut headers = sanitize_headers(&custom_headers);
    if !headers.contains_key(header::USER_AGENT) {
        headers.insert(
            header::USER_AGENT,
            HeaderValue::from_static("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36"),
        );
    }
    if !headers.contains_key(header::ACCEPT) {
        headers.insert(header::ACCEPT, HeaderValue::from_static("*/*"));
    }
    if let Some(range) = incoming_headers.get(header::RANGE) {
        if !headers.contains_key(header::RANGE) {
            headers.insert(header::RANGE, range.clone());
        }
    }

    let mut fetch_url = raw_url.clone();
    if let Some(ref api) = active_token_api {
        match fetch_cricify_token(&st, api, &custom_headers, &headers, false).await {
            Ok(tok) => fetch_url = apply_token_to_url(&raw_url, &tok),
            Err((code, msg)) => return cors_error(code, msg),
        }
    }

    let mut upstream_res = send_safe_request(
        &st.client,
        Method::GET,
        &fetch_url,
        headers.clone(),
        None,
        Duration::from_secs(14),
    )
    .await;

    // One transient retry on network error or 502..=504
    let should_retry_transient = match &upstream_res {
        Err((code, _)) => *code == StatusCode::BAD_GATEWAY,
        Ok((r, _)) => matches!(r.status().as_u16(), 502..=504),
    };
    if should_retry_transient {
        tokio::time::sleep(Duration::from_millis(250)).await;
        upstream_res = send_safe_request(
            &st.client,
            Method::GET,
            &fetch_url,
            headers.clone(),
            None,
            Duration::from_secs(14),
        )
        .await;
    }

    let (mut resp, mut resolved) = match upstream_res {
        Ok(ok) => ok,
        Err((code, msg)) => return cors_error(code, msg),
    };

    // On 403 with tokenApi, invalidate token and retry once
    if resp.status() == reqwest::StatusCode::FORBIDDEN {
        if let Some(ref api) = active_token_api {
            let key = build_token_cache_key(api, &custom_headers);
            if let Ok(mut map) = st.token_cache.lock() {
                map.remove(&key);
            }
            if let Ok(tok) = fetch_cricify_token(&st, api, &custom_headers, &headers, true).await {
                let retry_url = apply_token_to_url(&raw_url, &tok);
                if let Ok(ok) = send_safe_request(
                    &st.client,
                    Method::GET,
                    &retry_url,
                    headers.clone(),
                    None,
                    Duration::from_secs(14),
                )
                .await
                {
                    resp = ok.0;
                    resolved = ok.1;
                }
            }
        }
    }

    let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    if !status.is_success() && status != StatusCode::PARTIAL_CONTENT {
        return cors_error(status, "Upstream returned error status");
    }

    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let path_lower = resolved.path().to_ascii_lowercase();
    let is_playlist = path_lower.ends_with(".m3u8") || ct.contains("mpegurl");
    let is_dash = path_lower.ends_with(".mpd") || ct.contains("dash+xml");

    let send_hls_text = |text: String| -> Response {
        let encoded_blob = if is_cricify {
            encode_header_blob(&custom_headers)
        } else {
            String::new()
        };
        let base = st.base_url.as_str();
        let token_ref = active_token_api.as_deref();
        let rewritten = rewrite_manifest(&text, &resolved, &|target| {
            if is_cricify {
                build_cricify_child_proxy_url(base, target, &encoded_blob, token_ref)
            } else {
                let encoded_url =
                    url::form_urlencoded::byte_serialize(target.as_bytes()).collect::<String>();
                format!("{base}/api/hls?url={encoded_url}")
            }
        });
        if !is_cricify {
            if let Ok(mut map) = st.hls_cache.lock() {
                if map.len() >= HLS_CACHE_MAX {
                    if let Some(oldest) = map
                        .iter()
                        .min_by_key(|(_, v)| v.saved_at)
                        .map(|(k, _)| k.clone())
                    {
                        map.remove(&oldest);
                    }
                }
                map.insert(
                    raw_url.clone(),
                    CachedManifest {
                        body: rewritten.clone(),
                        saved_at: Instant::now(),
                    },
                );
            }
        }
        Response::builder()
            .status(StatusCode::OK)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "*")
            .header(header::CONTENT_TYPE, "application/vnd.apple.mpegurl; charset=utf-8")
            .header(header::CACHE_CONTROL, "no-store, no-cache, must-revalidate")
            .body(Body::from(rewritten))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
    };

    if is_playlist {
        let Ok(text) = resp.text().await else {
            return cors_error(StatusCode::BAD_GATEWAY, "Manifest read error");
        };
        return send_hls_text(text);
    }

    if is_dash {
        let Ok(text) = resp.text().await else {
            return cors_error(StatusCode::BAD_GATEWAY, "DASH manifest read error");
        };
        let rewritten = rewrite_dash_manifest(&text, &resolved);
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "*")
            .header(header::CONTENT_TYPE, "application/dash+xml; charset=utf-8")
            .header(header::CACHE_CONTROL, "no-store, no-cache, must-revalidate")
            .body(Body::from(rewritten))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }

    let declared_len = resp.content_length();
    if is_cricify && declared_len.map(|n| n as usize <= MAX_DECOY_BYTES).unwrap_or(true) {
        let Ok(bytes) = resp.bytes().await else {
            return cors_error(StatusCode::BAD_GATEWAY, "Segment read error");
        };
        let raw_vec = bytes.to_vec();

        // Sniff extensionless / mis-typed #EXTM3U or <MPD manifests
        let sniff_len = raw_vec.len().min(512);
        let sniff_text = String::from_utf8_lossy(&raw_vec[..sniff_len]);
        let sniff_trimmed = sniff_text.trim_start();
        let sniff_lower = sniff_trimmed.to_ascii_lowercase();
        if sniff_trimmed.starts_with("#EXTM3U") {
            let full_text = String::from_utf8_lossy(&raw_vec).into_owned();
            return send_hls_text(full_text);
        }
        if sniff_lower.starts_with("<mpd")
            || (sniff_lower.starts_with("<?xml") && sniff_lower.contains("<mpd"))
        {
            let full_text = String::from_utf8_lossy(&raw_vec).into_owned();
            let rewritten = rewrite_dash_manifest(&full_text, &resolved);
            return Response::builder()
                .status(StatusCode::OK)
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "*")
                .header(header::CONTENT_TYPE, "application/dash+xml; charset=utf-8")
                .header(header::CACHE_CONTROL, "no-store, no-cache, must-revalidate")
                .body(Body::from(rewritten))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
        }

        let (cleaned, unpacked) = strip_decoy_header(raw_vec);
        let disguised_ts = unpacked
            || (path_lower.ends_with(".ts")
                && (ct.is_empty()
                    || ct.starts_with("image/")
                    || ct.contains("text/plain")
                    || ct.contains("octet-stream")));
        let final_ct = if disguised_ts {
            "video/mp2t".to_string()
        } else if !ct.is_empty() {
            ct
        } else {
            "application/octet-stream".to_string()
        };
        return Response::builder()
            .status(status)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "*")
            .header(header::CONTENT_TYPE, final_ct)
            .header(header::CONTENT_LENGTH, cleaned.len().to_string())
            .header(header::CACHE_CONTROL, "public, max-age=20")
            .body(Body::from(cleaned))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }

    let mut builder = Response::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "*")
        .header(header::CACHE_CONTROL, "public, max-age=20");
    if !ct.is_empty() {
        builder = builder.header(header::CONTENT_TYPE, ct);
    }
    if let Some(cl) = resp.headers().get(reqwest::header::CONTENT_LENGTH) {
        if let Ok(s) = cl.to_str() {
            builder = builder.header(header::CONTENT_LENGTH, s);
        }
    }
    if let Some(cr) = resp.headers().get(reqwest::header::CONTENT_RANGE) {
        if let Ok(s) = cr.to_str() {
            builder = builder.header(header::CONTENT_RANGE, s);
        }
    }
    if let Some(ar) = resp.headers().get(reqwest::header::ACCEPT_RANGES) {
        if let Ok(s) = ar.to_str() {
            builder = builder.header(header::ACCEPT_RANGES, s);
        }
    }
    let stream = resp.bytes_stream();
    builder
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn api_hls(
    State(st): State<AndroidState>,
    Query(q): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Response {
    let url = q.get("url").cloned().unwrap_or_default();
    proxy_hls_common(st, url, HashMap::new(), headers, false, None).await
}

async fn api_cricify_hls(
    State(st): State<AndroidState>,
    Query(q): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Response {
    let url = q.get("url").cloned().unwrap_or_default();
    let blob = q.get("h").map(|s| s.as_str()).unwrap_or("");
    let token_api = q.get("tokenApi").cloned();
    let custom = decode_header_blob(blob);
    proxy_hls_common(st, url, custom, headers, true, token_api).await
}

async fn serve_asset(State(st): State<AndroidState>, uri: axum::http::Uri) -> Response {
    let raw_path = uri.path();
    let trimmed = raw_path.trim_start_matches('/');
    let resolver = st.app.asset_resolver();

    let asset = if trimmed.is_empty() {
        resolver.get("/index.html".to_string())
    } else {
        resolver
            .get(format!("/{trimmed}"))
            .or_else(|| resolver.get(trimmed.to_string()))
            .or_else(|| {
                if !trimmed.starts_with("api/") && !trimmed.contains('.') {
                    resolver.get("/index.html".to_string())
                } else {
                    None
                }
            })
    };

    let Some(asset) = asset else {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    };

    let is_html = trimmed.is_empty()
        || trimmed == "index.html"
        || (!trimmed.starts_with("api/") && !trimmed.contains('.'));
    if is_html {
        let mut html = String::from_utf8_lossy(asset.bytes()).into_owned();
        let inject = format!(
            "<script>window.__FLASHSCORE_NATIVE_BRIDGE__={{\"token\":\"{}\",\"base\":\"\"}};</script>",
            st.bridge_token
        );
        if let Some(pos) = html.find("</head>") {
            html.insert_str(pos, &inject);
        } else {
            html = format!("{inject}{html}");
        }
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
            .header(header::CACHE_CONTROL, "no-cache")
            .body(Body::from(html))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }

    let mime = mime_guess::from_path(trimmed)
        .first_or_octet_stream()
        .to_string();
    let cache_ctrl = if trimmed.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "public, max-age=3600"
    };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, cache_ctrl)
        .body(Body::from(asset.bytes().to_vec()))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

pub fn start(app: AppHandle) -> Result<StartedAndroidServer, String> {
    let std_listener =
        TcpListener::bind(("127.0.0.1", 0)).map_err(|e| format!("bind failed: {e}"))?;
    std_listener
        .set_nonblocking(true)
        .map_err(|e| format!("set_nonblocking failed: {e}"))?;
    let port = std_listener
        .local_addr()
        .map_err(|e| format!("local_addr failed: {e}"))?
        .port();
    let url = format!("http://127.0.0.1:{port}");

    let client = reqwest::Client::builder()
        .redirect(Policy::none())
        .pool_max_idle_per_host(12)
        .connect_timeout(Duration::from_secs(8))
        .tcp_nodelay(true)
        .tcp_keepalive(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("reqwest client init failed: {e}"))?;

    let bridge_token = make_token();
    let state = AndroidState {
        app,
        client,
        bridge_token: bridge_token.clone(),
        base_url: url.clone(),
        started_at: Instant::now(),
        hls_cache: Arc::new(Mutex::new(HashMap::new())),
        token_cache: Arc::new(Mutex::new(HashMap::new())),
    };
    let server_state = state.clone();

    std::thread::spawn(move || {
        let rt = match tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
        {
            Ok(r) => r,
            Err(e) => {
                eprintln!("[android] tokio init failed: {e}");
                return;
            }
        };
        rt.block_on(async move {
            let Ok(listener) = tokio::net::TcpListener::from_std(std_listener) else {
                return;
            };
            async fn add_pna_header(
                req: axum::extract::Request,
                next: axum::middleware::Next,
            ) -> Response {
                let mut res = next.run(req).await;
                res.headers_mut().insert(
                    HeaderName::from_static("access-control-allow-private-network"),
                    HeaderValue::from_static("true"),
                );
                res
            }

            let router = Router::new()
                .route("/api/health", get(api_health))
                .route("/api/admin/cache/clear", post(api_clear_cache))
                .route("/api/hls", get(api_hls))
                .route("/api/cricify/hls", get(api_cricify_hls))
                .route("/__native/fetch", post(native_fetch))
                .fallback(serve_asset)
                .layer(CorsLayer::permissive())
                .layer(axum::middleware::from_fn(add_pna_header))
                .with_state(server_state);
            let _ = axum::serve(listener, router).await;
        });
    });

    Ok(StartedAndroidServer {
        url,
        port,
        bridge_token,
        state,
    })
}
