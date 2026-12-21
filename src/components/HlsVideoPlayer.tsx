import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type HlsType from 'hls.js';
import {
  ExternalLink,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Settings,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ensureAndroidEngineReady } from '../lib/androidEngine';
import {
  isAndroidApp,
  isDesktopTauri,
  openStreamInExternalPlayer,
  qualifyMediaUrl,
} from '../lib/desktop';
import { resolveManualQualityLevel } from '../lib/football';
import type { MatchVideoDrmConfig } from '../lib/types';
import { LoadingSpinner } from './LoadingSpinner';

const MANUAL_QUALITY_STORAGE_KEY = 'flashscore_manual_stream_quality_v1';

function loadSavedManualHeight(): number | null {
  try {
    const raw = localStorage.getItem(MANUAL_QUALITY_STORAGE_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 144 ? n : null;
  } catch {
    return null;
  }
}

function saveManualHeight(height: number | null) {
  try {
    if (height === null) localStorage.removeItem(MANUAL_QUALITY_STORAGE_KEY);
    else localStorage.setItem(MANUAL_QUALITY_STORAGE_KEY, String(height));
  } catch {
    // Ignore storage quota errors
  }
}

export interface QualityOption {
  index: number;
  height: number;
  bitrateKbps: number;
  label: string;
}

export interface SeekRequest {
  progress?: number;
  secondsFromLive?: number;
  nonce: number;
}

interface HlsVideoPlayerProps {
  src: string;
  fallbackMp4?: string;
  poster?: string;
  title: string;
  subtitle?: string;
  isLive?: boolean;
  autoPlay?: boolean;
  compact?: boolean;
  seekRequest?: SeekRequest | null;
  mediaKind?: 'hls' | 'dash' | 'progressive' | 'embed' | 'rtmp' | 'rtsp' | 'unknown';
  drm?: MatchVideoDrmConfig | null;
  onPlaybackError?: (message: string) => void;
  onTryAlternateStream?: () => void;
  hasAlternateStream?: boolean;
}

function formatVideoTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function extractClearKeyMap(drm?: MatchVideoDrmConfig | null): Record<string, string> {
  if (!drm || drm.scheme !== 'clearkey') return {};
  const map: Record<string, string> = {};
  if (Array.isArray(drm.keys)) {
    for (const entry of drm.keys) {
      if (entry.kidHex && entry.kHex) {
        map[entry.kidHex.toLowerCase()] = entry.kHex.toLowerCase();
      }
    }
  }
  if (Object.keys(map).length === 0 && drm.license && !drm.license.startsWith('http')) {
    const entries = drm.license.split(/[,;|\s]+/).filter((s) => s.includes(':'));
    for (const entry of entries) {
      const colon = entry.indexOf(':');
      const kid = entry.slice(0, colon).trim().toLowerCase();
      const key = entry.slice(colon + 1).trim().toLowerCase();
      if (/^[0-9a-f]{16,64}$/.test(kid) && /^[0-9a-f]{16,64}$/.test(key)) {
        map[kid] = key;
      }
    }
  }
  return map;
}

function extractCricifyProxyHeaderParam(srcUrl: string): string {
  try {
    const u = new URL(srcUrl, window.location.origin);
    if (u.pathname.includes('/api/cricify/hls')) {
      return u.searchParams.get('h') || '';
    }
  } catch {
    // ignore invalid URL
  }
  return '';
}

function isLikelyDashSource(
  src: string,
  mediaKind?: HlsVideoPlayerProps['mediaKind']
): boolean {
  if (mediaKind === 'dash') return true;
  if (mediaKind === 'hls' || mediaKind === 'progressive') return false;
  return src.toLowerCase().includes('.mpd');
}

function isLikelyHlsSource(
  src: string,
  mediaKind?: HlsVideoPlayerProps['mediaKind']
): boolean {
  if (mediaKind === 'hls') return true;
  if (mediaKind === 'dash' || mediaKind === 'progressive') return false;
  const lower = src.toLowerCase();
  return lower.includes('.m3u8') || lower.includes('/api/hls') || lower.includes('/api/cricify/hls');
}

export function HlsVideoPlayer({
  src,
  fallbackMp4,
  poster,
  title,
  subtitle,
  isLive = true,
  autoPlay = true,
  compact = false,
  seekRequest = null,
  mediaKind,
  drm = null,
  onPlaybackError,
  onTryAlternateStream,
  hasAlternateStream = false,
}: HlsVideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<HlsType | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const shakaRef = useRef<any>(null);
  const hideTimerRef = useRef<number | null>(null);
  const onPlaybackErrorRef = useRef(onPlaybackError);
  onPlaybackErrorRef.current = onPlaybackError;

  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [muted, setMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const [qualities, setQualities] = useState<QualityOption[]>([]);
  const [manualHeight, setManualHeight] = useState<number | null>(() => loadSavedManualHeight());
  const manualHeightRef = useRef<number | null>(manualHeight);
  manualHeightRef.current = manualHeight;
  const [selectedLevel, setSelectedLevel] = useState<number>(-1); // -1 = Auto ABR
  const [activeAutoHeight, setActiveAutoHeight] = useState<number>(0);
  const [latencySec, setLatencySec] = useState<number | null>(null);
  const [bufferAheadSec, setBufferAheadSec] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const bumpControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 3500);
  }, []);

  const isEcoMode =
    typeof document !== 'undefined' &&
    document.documentElement.getAttribute('data-perf') === 'low';
  const showExternalPlayer = isDesktopTauri();

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  const attemptPlay = useCallback(
    async (video: HTMLVideoElement) => {
      if (!autoPlay) return;
      try {
        await video.play();
      } catch {
        try {
          video.muted = true;
          setMuted(true);
          await video.play();
        } catch {
          // User will tap play
        }
      }
    },
    [autoPlay]
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    let cancelled = false;
    setErrorMsg(null);
    setBuffering(true);
    setQualities([]);
    setSelectedLevel(-1);
    setActiveAutoHeight(0);
    setLatencySec(null);
    setBufferAheadSec(0);
    setQualityMenuOpen(false);
    setCurrentTime(0);
    setDuration(0);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (shakaRef.current) {
      void shakaRef.current.destroy().catch(() => {});
      shakaRef.current = null;
    }

    const reportPlaybackError = (msg: string) => {
      if (cancelled) return;
      setErrorMsg(msg);
      setBuffering(false);
      onPlaybackErrorRef.current?.(msg);
    };

    let fatalRecoveryCount = 0;

    void (async () => {
      let mediaOrigin = '';
      if (isAndroidApp() && (src.startsWith('/api/') || fallbackMp4?.startsWith('/api/'))) {
        try {
          const cfg = await ensureAndroidEngineReady();
          mediaOrigin = cfg.base;
        } catch {
          // Proceed with current src if bridge not ready
        }
      }
      if (cancelled) return;

      const resolvedSrc = qualifyMediaUrl(src, mediaOrigin);
      const resolvedFallbackMp4 = fallbackMp4 ? qualifyMediaUrl(fallbackMp4, mediaOrigin) : undefined;
      const proxyOrigin = /^https?:\/\//i.test(resolvedSrc)
        ? new URL(resolvedSrc).origin
        : mediaOrigin || window.location.origin;

      const useDash = isLikelyDashSource(resolvedSrc, mediaKind);
      const useHls = !useDash && isLikelyHlsSource(resolvedSrc, mediaKind);

      if (useDash) {
        const clearKeys = extractClearKeyMap(drm);
        const headerParam = extractCricifyProxyHeaderParam(resolvedSrc);

        if (drm && drm.scheme !== 'clearkey') {
          reportPlaybackError(
            `This ${drm.scheme.toUpperCase()} protected stream requires native hardware DRM. Switch to another feed.`
          );
          return;
        }

        try {
          const shakaModule = await import('shaka-player');
          if (cancelled) return;
          const shaka = shakaModule.default;
          shaka.polyfill.installAll();

          if (!shaka.Player.isBrowserSupported()) {
            reportPlaybackError('MPEG-DASH playback is not supported in this browser.');
            return;
          }

          const player = new shaka.Player();
          shakaRef.current = player;

          const netEngine = player.getNetworkingEngine();
          if (netEngine) {
            netEngine.registerRequestFilter((_type: unknown, request: { uris: string[] }) => {
              if (!Array.isArray(request.uris)) return;
              request.uris = request.uris.map((uri) => {
                if (
                  /^https?:\/\//i.test(uri) &&
                  !uri.startsWith(`${proxyOrigin}/api/`) &&
                  !uri.startsWith(`${window.location.origin}/api/`)
                ) {
                  return `${proxyOrigin}/api/cricify/hls?url=${encodeURIComponent(uri)}${
                    headerParam ? `&h=${encodeURIComponent(headerParam)}` : ''
                  }`;
                }
                return uri;
              });
            });
          }

          player.configure({
            drm: {
              ...(Object.keys(clearKeys).length > 0 ? { clearKeys } : {}),
            },
            streaming: {
              bufferingGoal: 24,
              rebufferingGoal: 3,
              retryParameters: {
                maxAttempts: 2,
                baseDelay: 700,
                backoffFactor: 1.5,
                fuzzFactor: 0.2,
                timeout: 10000,
              },
            },
            abr: {
              enabled: true,
              defaultBandwidthEstimate: 2_800_000,
            },
          });

          player.addEventListener('error', (ev: unknown) => {
            const detailErr = (ev as { detail?: { code?: number; message?: string } })?.detail;
            const code = detailErr?.code;
            const msg =
              code === 1001 || code === 1002
                ? 'Upstream stream blocked or unavailable from this region. Try another server.'
                : 'DASH stream interrupted. Tap retry or switch server.';
            reportPlaybackError(msg);
          });

          player.addEventListener('adaptation', () => {
            if (cancelled) return;
            const activeTrack = player.getVariantTracks().find((t: { active?: boolean }) => t.active);
            if (activeTrack?.height) {
              setActiveAutoHeight(activeTrack.height);
            }
          });

          await player.attach(video);
          if (cancelled) {
            await player.destroy();
            return;
          }
          await player.load(resolvedSrc);
          if (cancelled) return;

          const tracks: Array<{ id: number; height?: number | null; width?: number | null; bandwidth?: number | null }> =
            player.getVariantTracks();
          const seenH = new Set<number>();
          const opts: QualityOption[] = [];
          for (const t of [...tracks].sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0))) {
            const h = t.height || Math.round((t.width || 0) * 0.5625);
            if (!h || seenH.has(h)) continue;
            seenH.add(h);
            opts.push({
              index: t.id,
              height: h,
              bitrateKbps: Math.round((t.bandwidth || 0) / 1000),
              label: `${h}p`,
            });
          }
          setQualities(opts.sort((a, b) => b.height - a.height));
          setBuffering(false);
          void attemptPlay(video);
        } catch {
          reportPlaybackError('Unable to initialize DASH stream. Try another server.');
        }
        return;
      }

      const buildQualityOptions = (hls: HlsType): QualityOption[] => {
        const seenHeights = new Set<number>();
        const opts: QualityOption[] = [];
        for (let i = hls.levels.length - 1; i >= 0; i--) {
          const lvl = hls.levels[i];
          const h = lvl.height || Math.round((lvl.width || 0) * 0.5625);
          if (!h || seenHeights.has(h)) continue;
          seenHeights.add(h);
          opts.push({
            index: i,
            height: h,
            bitrateKbps: Math.round((lvl.bitrate || 0) / 1000),
            label: `${h}p`,
          });
        }
        return opts.sort((a, b) => b.height - a.height);
      };

      if (useHls) {
        try {
          const hlsModule = await import('hls.js');
          if (cancelled) return;
          const Hls = hlsModule.default;

          if (!Hls.isSupported()) {
            if (video.canPlayType('application/vnd.apple.mpegurl')) {
              video.src = resolvedSrc;
              void attemptPlay(video);
            } else if (resolvedFallbackMp4) {
              video.src = resolvedFallbackMp4;
              void attemptPlay(video);
            } else {
              reportPlaybackError('Live playback is not supported in this browser.');
            }
            return;
          }

          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            enableInterstitialPlayback: false,
            interstitialsController: undefined,
            liveSyncDuration: isLive ? 30 : undefined,
            liveMaxLatencyDuration: isLive ? 44 : undefined,
            maxLiveSyncPlaybackRate: isLive ? 1.04 : 1,
            maxBufferLength: isEcoMode ? 20 : 36,
            maxMaxBufferLength: isEcoMode ? 32 : 60,
            backBufferLength: isEcoMode ? 12 : 30,
            startLevel: -1,
            abrEwmaDefaultEstimate: 2_800_000,
            abrBandWidthFactor: 0.9,
            abrBandWidthUpFactor: 0.75,
            fragLoadingTimeOut: 9000,
            manifestLoadingTimeOut: 9000,
          });

          hlsRef.current = hls;

          const applyLockedQualityIfSet = () => {
            const lockedHeight = manualHeightRef.current;
            if (lockedHeight === null) {
              setSelectedLevel(-1);
              return;
            }
            const chosen = resolveManualQualityLevel(hls.levels, lockedHeight);
            if (chosen >= 0) {
              hls.startLevel = chosen;
              hls.currentLevel = chosen;
              hls.nextLevel = chosen;
              hls.loadLevel = chosen;
              setSelectedLevel(chosen);
            }
          };

          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            setQualities(buildQualityOptions(hls));
            applyLockedQualityIfSet();
            void attemptPlay(video);
          });

          hls.on(Hls.Events.LEVEL_SWITCHED, (_ev, data) => {
            const lvl = hls.levels[data.level];
            if (lvl?.height) {
              setActiveAutoHeight(lvl.height);
            }
            const lockedHeight = manualHeightRef.current;
            if (lockedHeight !== null) {
              const targetIdx = resolveManualQualityLevel(hls.levels, lockedHeight);
              if (targetIdx >= 0 && hls.nextLevel !== targetIdx) {
                hls.currentLevel = targetIdx;
                hls.nextLevel = targetIdx;
                hls.loadLevel = targetIdx;
                setSelectedLevel(targetIdx);
              }
            }
          });

          hls.on(Hls.Events.FRAG_BUFFERED, () => {
            setBuffering(false);
          });

          hls.on(Hls.Events.ERROR, (_ev, data) => {
            if (!data.fatal) return;
            fatalRecoveryCount += 1;
            if (fatalRecoveryCount <= 2) {
              if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
                hls.startLoad();
                return;
              }
              if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
                hls.recoverMediaError();
                return;
              }
            }
            if (resolvedFallbackMp4) {
              hls.destroy();
              hlsRef.current = null;
              video.src = resolvedFallbackMp4;
              void attemptPlay(video);
            } else {
              reportPlaybackError('Stream signal unavailable or blocked. Try retry or switch feed.');
            }
          });

          hls.loadSource(resolvedSrc);
          hls.attachMedia(video);
        } catch {
          if (resolvedFallbackMp4) {
            video.src = resolvedFallbackMp4;
            void attemptPlay(video);
          } else {
            reportPlaybackError('Unable to initialize HLS player.');
          }
        }
      } else if (video.canPlayType('application/vnd.apple.mpegurl') || !useHls) {
        video.src = resolvedSrc;
        void attemptPlay(video);
      } else if (resolvedFallbackMp4) {
        video.src = resolvedFallbackMp4;
        void attemptPlay(video);
      } else {
        reportPlaybackError('Live playback is not supported in this browser.');
      }
    })();

    return () => {
      cancelled = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (shakaRef.current) {
        void shakaRef.current.destroy().catch(() => {});
        shakaRef.current = null;
      }
    };
  }, [src, fallbackMp4, isLive, mediaKind, drm, attemptPlay, retryNonce]);

  // Monitor live-edge offset (-30s window) & buffered runway ahead every 1s
  useEffect(() => {
    const timer = window.setInterval(() => {
      const hls = hlsRef.current;
      const video = videoRef.current;
      if (!video) return;

      let ahead = 0;
      const t = video.currentTime;
      for (let i = 0; i < video.buffered.length; i++) {
        if (t >= video.buffered.start(i) - 0.5 && t <= video.buffered.end(i)) {
          ahead = Math.max(0, Math.round(video.buffered.end(i) - t));
          break;
        }
      }
      setBufferAheadSec(ahead);

      if (isLive && hls) {
        const syncPos = hls.liveSyncPosition;
        const seekEnd = video.seekable.length > 0 ? video.seekable.end(video.seekable.length - 1) : null;
        const seekStart = video.seekable.length > 0 ? video.seekable.start(0) : 0;
        const liveEdge =
          seekEnd && Number.isFinite(seekEnd) && seekEnd > 0
            ? seekEnd
            : typeof syncPos === 'number' && Number.isFinite(syncPos) && syncPos > 0
              ? syncPos + 30
              : null;

        if (liveEdge !== null) {
          const offsetFromEdge = Math.max(0, Math.round(liveEdge - video.currentTime));
          setLatencySec(offsetFromEdge);
          if (!video.paused && offsetFromEdge > 48) {
            video.currentTime = Math.max(seekStart + 1, liveEdge - 30);
          }
        }
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isLive, src]);

  useEffect(() => {
    if (!seekRequest) return;
    const video = videoRef.current;
    if (!video) return;
    if (isLive && typeof seekRequest.secondsFromLive === 'number') {
      const seekEnd = video.seekable.length > 0 ? video.seekable.end(video.seekable.length - 1) : 0;
      const seekStart = video.seekable.length > 0 ? video.seekable.start(0) : 0;
      if (seekEnd > seekStart) {
        video.currentTime = Math.max(seekStart + 0.5, seekEnd - seekRequest.secondsFromLive);
        if (video.paused) void attemptPlay(video);
      }
      return;
    }
    if (!isLive && typeof seekRequest.progress === 'number') {
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
      if (dur > 0) {
        video.currentTime = Math.max(0, Math.min(dur - 1, dur * seekRequest.progress));
        setCurrentTime(video.currentTime);
        if (video.paused) void attemptPlay(video);
      }
    }
  }, [seekRequest, isLive, duration, attemptPlay]);

  const handleSelectQuality = (levelIndex: number) => {
    const hls = hlsRef.current;
    const shakaPlayer = shakaRef.current;
    setQualityMenuOpen(false);
    if (levelIndex === -1) {
      manualHeightRef.current = null;
      setManualHeight(null);
      saveManualHeight(null);
      setSelectedLevel(-1);
      if (hls) {
        hls.currentLevel = -1;
        hls.nextLevel = -1;
        hls.loadLevel = -1;
      }
      if (shakaPlayer) {
        shakaPlayer.configure({ abr: { enabled: true } });
      }
      return;
    }

    const found = qualities.find((q) => q.index === levelIndex);
    if (found) {
      manualHeightRef.current = found.height;
      setManualHeight(found.height);
      saveManualHeight(found.height);
    }
    setSelectedLevel(levelIndex);
    if (hls) {
      hls.currentLevel = levelIndex;
      hls.nextLevel = levelIndex;
      hls.loadLevel = levelIndex;
    }
    if (shakaPlayer) {
      const track = shakaPlayer.getVariantTracks().find((t: { id: number }) => t.id === levelIndex);
      if (track) {
        shakaPlayer.configure({ abr: { enabled: false } });
        shakaPlayer.selectVariantTrack(track, true);
      }
    }
  };

  const handleTogglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    bumpControls();
    if (video.paused) {
      const hls = hlsRef.current;
      if (isLive && hls?.liveSyncPosition && hls.liveSyncPosition - video.currentTime > 18) {
        const seekStart = video.seekable.length > 0 ? video.seekable.start(0) : 0;
        video.currentTime = Math.max(seekStart + 1, hls.liveSyncPosition);
      }
      void attemptPlay(video);
    } else {
      video.pause();
    }
  };

  const handleToggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !muted;
    video.muted = nextMuted;
    setMuted(nextMuted);
    bumpControls();
  };

  const handleJumpLive = () => {
    const video = videoRef.current;
    const hls = hlsRef.current;
    if (!video) return;
    const seekStart = video.seekable.length > 0 ? video.seekable.start(0) : 0;
    const seekEnd = video.seekable.length > 0 ? video.seekable.end(video.seekable.length - 1) : 0;
    const target =
      seekEnd > 0
        ? Math.max(seekStart + 1, seekEnd - 30)
        : hls?.liveSyncPosition
          ? Math.max(seekStart + 1, hls.liveSyncPosition)
          : video.currentTime;
    video.currentTime = target;
    if (video.paused) void attemptPlay(video);
  };

  const handleToggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else {
        const vid = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
        vid?.webkitEnterFullscreen?.();
      }
    } catch {
      // Ignore fullscreen denial
    }
  };

  const handleRetry = () => {
    setErrorMsg(null);
    setBuffering(true);
    setRetryNonce((n) => n + 1);
  };

  // Desktop keyboard shortcuts while player is mounted: M (mute), F (fullscreen), Space (play/pause)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      if (inInput || e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'm') {
        e.preventDefault();
        handleToggleMute();
      } else if (key === 'f') {
        e.preventDefault();
        void handleToggleFullscreen();
      } else if (key === ' ' && (isHovered || isFullscreen)) {
        e.preventDefault();
        handleTogglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const activeQualityLabel = useMemo(() => {
    if (manualHeight === null || selectedLevel === -1) {
      return activeAutoHeight ? `Auto · ${activeAutoHeight}p` : 'Auto';
    }
    const found = qualities.find((q) => q.index === selectedLevel);
    return found ? found.label : `${manualHeight}p`;
  }, [manualHeight, selectedLevel, activeAutoHeight, qualities]);

  const showBar = controlsVisible || isHovered || !playing || qualityMenuOpen || buffering;

  return (
    <div
      ref={containerRef}
      onMouseEnter={() => {
        setIsHovered(true);
        bumpControls();
      }}
      onMouseLeave={() => {
        setIsHovered(false);
      }}
      onMouseMove={bumpControls}
      onTouchStart={bumpControls}
      className={`group relative w-full flex flex-col ${
        isFullscreen ? 'h-screen w-screen rounded-none bg-black' : 'rounded-xl border border-white/[0.09] bg-[#0B0B0E]'
      } overflow-hidden select-none`}
    >
      {/* Sleek Broadcast Header Strip */}
      {!isFullscreen && (
        <div className="flex items-center justify-between gap-3 px-3.5 py-2 bg-[#111114] border-b border-white/[0.07]">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {isLive && (
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-white shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-live-dot" aria-hidden="true" />
                <span>LIVE</span>
                {latencySec !== null && (
                  <span className="text-zinc-400 font-normal tabular-nums">
                    · -{latencySec}s
                  </span>
                )}
                {bufferAheadSec > 0 && (
                  <span className="hidden sm:inline text-zinc-500 font-normal tabular-nums">
                    · {bufferAheadSec}s buf
                  </span>
                )}
              </span>
            )}
            <span className="text-xs sm:text-sm font-semibold text-[#F5F5F7] min-w-0 truncate">
              {title}
            </span>
            {subtitle && !compact && (
              <span className="hidden lg:inline text-[11px] text-zinc-500 truncate max-w-[35%] shrink-0">
                · {subtitle}
              </span>
            )}
          </div>
          <span className="font-mono text-[11px] text-zinc-300 tabular-nums shrink-0">
            {activeQualityLabel}
          </span>
        </div>
      )}

      {/* 16:9 Video Canvas + Overlaid Controls */}
      <div className={`relative w-full ${isFullscreen ? 'flex-1 min-h-0' : 'aspect-[16/9]'} bg-black`}>
        <video
          ref={videoRef}
          poster={poster}
          playsInline
          preload="auto"
          onClick={() => {
            if (qualityMenuOpen) {
              setQualityMenuOpen(false);
              return;
            }
            handleTogglePlay();
          }}
          onDoubleClick={() => void handleToggleFullscreen()}
          onPlay={() => {
            setPlaying(true);
            setBuffering(false);
            bumpControls();
          }}
          onPause={() => {
            setPlaying(false);
            setControlsVisible(true);
          }}
          onWaiting={() => setBuffering(true)}
          onPlaying={() => setBuffering(false)}
          onCanPlay={() => setBuffering(false)}
          onError={() => {
            if (!hlsRef.current && !shakaRef.current) {
              setErrorMsg('Video feed unavailable or blocked in this region.');
              setBuffering(false);
              onPlaybackErrorRef.current?.('Video feed unavailable');
            }
          }}
          onTimeUpdate={() => {
            const v = videoRef.current;
            if (!v) return;
            if (v.readyState >= 3 && !v.paused) {
              setBuffering(false);
            }
            if (!isLive) {
              setCurrentTime(v.currentTime);
            }
          }}
          onLoadedMetadata={() => {
            if (videoRef.current && !isLive) {
              setDuration(videoRef.current.duration || 0);
            }
          }}
          className="w-full h-full object-contain bg-black cursor-pointer"
        />

        {isFullscreen && (
          <div
            className={`pointer-events-none absolute top-4 right-4 bg-black/75 backdrop-blur-sm border border-white/[0.1] rounded-lg px-3 py-1.5 flex items-center gap-2.5 transition-opacity duration-200 ${
              showBar ? 'opacity-100' : 'opacity-0'
            }`}
          >
            {isLive && (
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-white">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-live-dot" aria-hidden="true" />
                <span>LIVE</span>
                {latencySec !== null && (
                  <span className="text-zinc-300 font-normal tabular-nums">· {latencySec}s</span>
                )}
              </span>
            )}
            <span className="text-xs font-semibold text-white">{title}</span>
            <span className="font-mono text-[11px] text-zinc-400 tabular-nums">{activeQualityLabel}</span>
          </div>
        )}

        {buffering && !errorMsg && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
            <LoadingSpinner size="lg" />
          </div>
        )}

        {errorMsg && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/85 p-4 text-center z-10">
            <Radio className="w-7 h-7 text-zinc-400" />
            <p className="text-xs sm:text-sm text-zinc-200 max-w-sm">{errorMsg}</p>
            <div className="flex items-center gap-2 flex-wrap justify-center">
              <button
                type="button"
                onClick={handleRetry}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Retry stream</span>
              </button>
              {hasAlternateStream && onTryAlternateStream && (
                <button
                  type="button"
                  onClick={onTryAlternateStream}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white/[0.12] text-white text-xs font-medium hover:bg-white/[0.2]"
                >
                  <span>Next feed</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Bottom Controls Bar */}
        <div
          className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3 sm:px-4 pt-6 pb-2.5 transition-opacity duration-200 ${
            showBar ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {!isLive && duration > 0 && (
            <div className="flex items-center gap-2 mb-2">
              <span className="font-mono text-[10px] text-zinc-300 tabular-nums">
                {formatVideoTime(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={duration}
                step={0.5}
                value={currentTime}
                aria-label="Seek video"
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (videoRef.current && Number.isFinite(v)) {
                    videoRef.current.currentTime = v;
                    setCurrentTime(v);
                  }
                }}
                className="w-full h-1 accent-white cursor-pointer"
              />
              <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
                {formatVideoTime(duration)}
              </span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleTogglePlay}
                aria-label={playing ? 'Pause stream' : 'Play stream'}
                className="p-2 rounded-lg text-white hover:bg-white/15 transition-colors min-h-[38px] min-w-[38px] flex items-center justify-center"
              >
                {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
              </button>

              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={muted ? 'Unmute stream' : 'Mute stream'}
                className="p-2 rounded-lg text-white hover:bg-white/15 transition-colors min-h-[38px] min-w-[38px] flex items-center justify-center"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>

              {isLive && (
                <button
                  type="button"
                  onClick={handleJumpLive}
                  title="Sync to live edge"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-mono text-zinc-200 hover:bg-white/15 transition-colors whitespace-nowrap min-h-[34px]"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-white" aria-hidden="true" />
                  <span>{latencySec !== null && latencySec > 36 ? 'Sync -30s' : 'Live'}</span>
                </button>
              )}
            </div>

            <div className="relative flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setQualityMenuOpen((v) => !v)}
                aria-label="Stream quality"
                aria-expanded={qualityMenuOpen}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-mono text-white transition-colors whitespace-nowrap min-h-[36px]"
              >
                <Settings className="w-3.5 h-3.5 shrink-0" />
                <span>{activeQualityLabel}</span>
              </button>

              {qualityMenuOpen && (
                <div
                  className="absolute right-0 bottom-11 w-44 max-h-36 sm:max-h-56 overflow-y-auto rounded-xl border border-white/[0.14] bg-[#111114]/95 backdrop-blur-md p-1.5 shadow-2xl z-30"
                  role="menu"
                  aria-label="Video quality options"
                >
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={selectedLevel === -1}
                    onClick={() => handleSelectQuality(-1)}
                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-mono transition-colors ${
                      selectedLevel === -1
                        ? 'bg-white text-[#0A0A0C] font-semibold'
                        : 'text-zinc-200 hover:bg-white/[0.08]'
                    }`}
                  >
                    <span>Auto</span>
                    {activeAutoHeight > 0 && (
                      <span className="text-[10px] opacity-75">{activeAutoHeight}p</span>
                    )}
                  </button>

                  {qualities.map((q) => (
                    <button
                      key={q.index}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selectedLevel === q.index}
                      onClick={() => handleSelectQuality(q.index)}
                      className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-mono transition-colors ${
                        selectedLevel === q.index
                          ? 'bg-white text-[#0A0A0C] font-semibold'
                          : 'text-zinc-200 hover:bg-white/[0.08]'
                      }`}
                    >
                      <span>{q.label}</span>
                      {q.bitrateKbps > 0 && (
                        <span className="text-[10px] opacity-75 tabular-nums">
                          {(q.bitrateKbps / 1000).toFixed(1)}M
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {showExternalPlayer && (
                <button
                  type="button"
                  onClick={() => void openStreamInExternalPlayer(src, title)}
                  title="Open in mpv / VLC (hardware-decoded)"
                  aria-label="Open stream in external player"
                  className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors min-h-[38px] min-w-[38px] flex items-center justify-center"
                >
                  <ExternalLink className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleToggleFullscreen()}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen stream'}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors min-h-[38px] min-w-[38px] flex items-center justify-center"
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
