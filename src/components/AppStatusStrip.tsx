import { useEffect, useState } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { isDesktopTauri, restartDesktopServer } from '../lib/desktop';
import { LoadingSpinner } from './LoadingSpinner';

interface AppStatusStripProps {
  serverDown: boolean;
  onRecovered: () => void;
}

export function AppStatusStrip({ serverDown, onRecovered }: AppStatusStripProps) {
  const [offline, setOffline] = useState(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [restarting, setRestarting] = useState(false);

  useEffect(() => {
    const onOffline = () => setOffline(true);
    const onOnline = () => {
      setOffline(false);
      onRecovered();
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [onRecovered]);

  // Lightweight recovery ping only while serverDown is active
  useEffect(() => {
    if (!serverDown) return;
    let cancelled = false;
    const id = window.setInterval(async () => {
      try {
        const res = await fetch('/api/health', { cache: 'no-store' });
        if (!cancelled && res.ok) onRecovered();
      } catch {
        // Keep waiting for automatic recovery
      }
    }, 2_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [serverDown, onRecovered]);

  if (!offline && !serverDown) return null;

  const handleRestart = async () => {
    setRestarting(true);
    try {
      if (isDesktopTauri()) {
        await restartDesktopServer();
      }
      onRecovered();
    } finally {
      setRestarting(false);
    }
  };

  return (
    <div
      className="bg-[#18181C] border-b border-white/[0.1] px-4 py-1.5 flex items-center justify-between gap-3 text-xs text-zinc-200 shrink-0"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-2 min-w-0">
        {offline ? (
          <WifiOff className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
        ) : (
          <LoadingSpinner size="xs" className="shrink-0" />
        )}
        <span className="truncate">
          {offline
            ? 'Offline — showing cached data until connection returns.'
            : 'Syncing live match service...'}
        </span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => void handleRestart()}
          disabled={restarting}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.1] hover:bg-white/[0.16] text-white text-[11px] font-medium transition-colors disabled:opacity-50 min-h-[32px]"
        >
          <RefreshCw className={`w-3 h-3 ${restarting ? 'animate-spin' : ''}`} />
          <span>{isDesktopTauri() ? 'Restart service' : 'Refresh'}</span>
        </button>
      </div>
    </div>
  );
}
