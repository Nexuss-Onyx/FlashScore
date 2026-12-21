import { useEffect, useRef, useState } from 'react';
import { Pin, RefreshCw, SlidersHorizontal, Trash2 } from 'lucide-react';
import {
  clearAllCaches,
  isTauriRuntime,
  type PerfMode,
  restartDesktopServer,
  setDesktopAlwaysOnTop,
} from '../lib/desktop';

interface DesktopPrefsButtonProps {
  perfMode: PerfMode;
  effectiveEco: boolean;
  onChangePerfMode: (mode: PerfMode) => void;
  onRefreshAll: () => void;
}

export function DesktopPrefsButton({
  perfMode,
  effectiveEco,
  onChangePerfMode,
  onRefreshAll,
}: DesktopPrefsButtonProps) {
  const [open, setOpen] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const tauri = isTauriRuntime();

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2_200);
  };

  const handleTogglePin = async () => {
    const next = !alwaysOnTop;
    const ok = await setDesktopAlwaysOnTop(next);
    if (ok) {
      setAlwaysOnTop(next);
      flashNotice(next ? 'Window pinned on top' : 'Window unpinned');
    }
  };

  const handleClearCache = async () => {
    const ok = await clearAllCaches();
    flashNotice(ok ? 'Cache cleared' : 'Could not clear cache');
    if (ok) onRefreshAll();
  };

  const handleRestartEngine = async () => {
    try {
      await restartDesktopServer();
      flashNotice('Local engine restarted');
      onRefreshAll();
    } catch {
      flashNotice('Restart failed');
    }
  };

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Preferences & shortcuts"
        aria-expanded={open}
        title="Performance & desktop settings"
        className="p-2 rounded-lg bg-[#141418] hover:bg-[#1B1B21] border border-white/[0.08] text-zinc-400 hover:text-white transition-colors min-h-[38px] min-w-[38px] flex items-center justify-center"
      >
        <SlidersHorizontal className="w-4 h-4" />
      </button>

      {open && (
        <div
          className="absolute right-0 top-12 w-72 rounded-xl border border-white/[0.12] bg-[#111114] shadow-2xl p-3.5 space-y-3.5 z-50"
          role="dialog"
          aria-label="Performance and desktop settings"
        >
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                Graphics Profile
              </span>
              <span className="font-mono text-[10px] text-zinc-500">
                {effectiveEco ? 'Eco active' : 'Smooth active'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1 bg-[#0A0A0C] p-1 rounded-lg border border-white/[0.06]">
              {(['auto', 'smooth', 'eco'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChangePerfMode(m)}
                  className={`py-1.5 rounded-md text-xs font-medium capitalize transition-colors ${
                    perfMode === m
                      ? 'bg-white text-[#0A0A0C] font-semibold'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-zinc-500 leading-snug">
              Eco reduces blur effects and trims video buffer RAM for older Linux HDD desktops.
            </p>
          </div>

          <div className="space-y-1 pt-2 border-t border-white/[0.07]">
            <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400 mb-1.5">
              Shortcuts
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-zinc-400">
              <div className="flex justify-between"><span>Tabs</span><kbd className="font-mono text-zinc-200">1–5</kbd></div>
              <div className="flex justify-between"><span>Search</span><kbd className="font-mono text-zinc-200">/</kbd></div>
              <div className="flex justify-between"><span>Refresh</span><kbd className="font-mono text-zinc-200">R</kbd></div>
              <div className="flex justify-between"><span>Mute</span><kbd className="font-mono text-zinc-200">M</kbd></div>
              <div className="flex justify-between"><span>Fullscreen</span><kbd className="font-mono text-zinc-200">F</kbd></div>
              <div className="flex justify-between"><span>Close</span><kbd className="font-mono text-zinc-200">Esc</kbd></div>
            </div>
          </div>

          <div className="space-y-1.5 pt-2 border-t border-white/[0.07]">
            {tauri && (
              <button
                type="button"
                onClick={() => void handleTogglePin()}
                className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-xs text-zinc-200 transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <Pin className="w-3.5 h-3.5" />
                  Always on top
                </span>
                <span className="font-mono text-[10px] text-zinc-400">
                  {alwaysOnTop ? 'ON' : 'OFF'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleClearCache()}
              className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-xs text-zinc-200 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear local cache</span>
            </button>
            {tauri && (
              <button
                type="button"
                onClick={() => void handleRestartEngine()}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-xs text-zinc-200 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Restart local engine</span>
              </button>
            )}
            {notice && (
              <div className="text-[11px] font-mono text-zinc-300 text-center pt-0.5">
                {notice}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
