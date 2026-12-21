import { useMemo, useState } from 'react';
import { Crosshair } from 'lucide-react';
import type { CommentaryItem } from '../lib/types';
import { BallGlyph } from './Icons';

interface EventRadarProps {
  commentary: CommentaryItem[];
  homeAbbr: string;
  awayAbbr: string;
}

type RadarMode = 'all' | 'shots' | 'goals';

export function EventRadar({ commentary, homeAbbr, awayAbbr }: EventRadarProps) {
  const [mode, setMode] = useState<RadarMode>('shots');
  const [hovered, setHovered] = useState<CommentaryItem | null>(null);

  const plotted = useMemo(() => {
    const withCoords = commentary.filter((c) => typeof c.x === 'number' && typeof c.y === 'number');
    if (mode === 'goals') {
      return withCoords.filter((c) => c.kind === 'goal' || c.kind === 'penalty' || c.kind === 'own-goal');
    }
    if (mode === 'shots') {
      return withCoords.filter(
        (c) => c.kind === 'goal' || c.kind === 'penalty' || c.kind === 'shot-on' || c.kind === 'shot-off' || c.kind === 'save'
      );
    }
    return withCoords;
  }, [commentary, mode]);

  const totalCoords = useMemo(
    () => commentary.filter((c) => typeof c.x === 'number' && typeof c.y === 'number').length,
    [commentary]
  );

  if (totalCoords === 0) return null;

  const mapX = (val: number) => 2 + (Math.max(0, Math.min(100, val)) / 100) * 101;
  const mapY = (val: number) => 2 + (Math.max(0, Math.min(100, val)) / 100) * 52;

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#111114] p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#F5F5F7]">
          <Crosshair className="w-3.5 h-3.5 text-zinc-400" />
          <span>Event radar</span>
          <span className="font-mono text-[11px] font-normal text-zinc-500 tabular-nums">{plotted.length}</span>
        </div>

        <div className="inline-flex items-center p-0.5 rounded-md bg-white/[0.04] border border-white/[0.06]">
          {(['shots', 'goals', 'all'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                setHovered(null);
              }}
              className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors capitalize whitespace-nowrap ${
                mode === m ? 'bg-white text-[#0A0A0C]' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      <div className="relative w-full max-w-[540px] mx-auto aspect-[105/56] rounded-lg border border-white/[0.08] pitch-surface overflow-hidden">
        <svg viewBox="0 0 105 56" className="w-full h-full block">
          {/* Pitch outline */}
          <rect x="2" y="2" width="101" height="52" fill="none" stroke="rgba(255,255,255,0.13)" strokeWidth="0.35" />
          <line x1="52.5" y1="2" x2="52.5" y2="54" stroke="rgba(255,255,255,0.13)" strokeWidth="0.35" />
          <circle cx="52.5" cy="28" r="7.5" fill="none" stroke="rgba(255,255,255,0.13)" strokeWidth="0.35" />
          <circle cx="52.5" cy="28" r="0.5" fill="rgba(255,255,255,0.25)" />
          <rect x="2" y="13.5" width="14" height="29" fill="none" stroke="rgba(255,255,255,0.13)" strokeWidth="0.35" />
          <rect x="2" y="20.5" width="5" height="15" fill="none" stroke="rgba(255,255,255,0.13)" strokeWidth="0.35" />
          <rect x="89" y="13.5" width="14" height="29" fill="none" stroke="rgba(255,255,255,0.13)" strokeWidth="0.35" />
          <rect x="98" y="20.5" width="5" height="15" fill="none" stroke="rgba(255,255,255,0.13)" strokeWidth="0.35" />

          {/* Plot trajectories */}
          {plotted.map((item, idx) => {
            if (typeof item.x2 !== 'number' || typeof item.y2 !== 'number') return null;
            const isGoal = item.kind === 'goal' || item.kind === 'penalty' || item.kind === 'own-goal';
            const isOn = item.kind === 'shot-on' || item.kind === 'save';
            return (
              <line
                key={`line-${item.id}-${item.sequence}-${idx}`}
                x1={mapX(item.x!)}
                y1={mapY(item.y!)}
                x2={mapX(item.x2)}
                y2={mapY(item.y2)}
                stroke={isGoal ? '#FFFFFF' : isOn ? 'rgba(255,255,255,0.52)' : 'rgba(255,255,255,0.24)'}
                strokeWidth={isGoal ? '0.6' : '0.32'}
                strokeDasharray={isGoal ? undefined : '1.1 1.1'}
              />
            );
          })}

          {/* Plot event dots */}
          {plotted.map((item, idx) => {
            const cx = mapX(item.x!);
            const cy = mapY(item.y!);
            const isGoal = item.kind === 'goal' || item.kind === 'penalty' || item.kind === 'own-goal';
            const isOn = item.kind === 'shot-on' || item.kind === 'save';
            const isCard = item.kind === 'yellow' || item.kind === 'red';
            const isSelected = hovered?.id === item.id && hovered?.sequence === item.sequence;

            let fill = 'rgba(161,161,170,0.5)';
            let stroke = 'none';
            let r = 1.05;
            if (isGoal) {
              fill = '#FFFFFF';
              stroke = '#0A0A0C';
              r = 2.05;
            } else if (isOn) {
              fill = 'rgba(255,255,255,0.9)';
              r = 1.4;
            } else if (isCard) {
              fill = item.kind === 'red' ? '#E05252' : '#E5C054';
              r = 1.3;
            }

            return (
              <circle
                key={`dot-${item.id}-${item.sequence}-${idx}`}
                cx={cx}
                cy={cy}
                r={isSelected ? r + 0.7 : r}
                fill={fill}
                stroke={isSelected ? '#FFFFFF' : stroke}
                strokeWidth={isSelected ? '0.45' : '0.3'}
                className="cursor-pointer transition-all"
                onMouseEnter={() => setHovered(item)}
                onClick={() => setHovered(item)}
              />
            );
          })}
        </svg>

        <span className="absolute left-2.5 bottom-1.5 text-[10px] font-mono text-zinc-500 pointer-events-none">
          {homeAbbr}
        </span>
        <span className="absolute right-2.5 bottom-1.5 text-[10px] font-mono text-zinc-500 pointer-events-none">
          {awayAbbr}
        </span>
      </div>

      {/* Legend or Selected Event Readout */}
      {hovered ? (
        <div className="flex items-start gap-2 text-xs text-zinc-300 bg-white/[0.04] rounded-md px-2.5 py-2">
          <span className="font-mono text-[11px] font-semibold text-white tabular-nums shrink-0">
            {hovered.minute || '·'}
          </span>
          <span className="leading-snug line-clamp-2">{hovered.text}</span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-4 text-[11px] text-zinc-500">
          <span className="inline-flex items-center gap-1.5">
            <BallGlyph className="w-3 h-3 text-white" />
            Goal
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-white/85" />
            On target
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-zinc-400/50" />
            Attempt / play
          </span>
        </div>
      )}
    </div>
  );
}
