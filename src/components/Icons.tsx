import { useState } from 'react';
import { getSafeInitials } from '../lib/football';
import type { CommentaryKind } from '../lib/types';

export function BrandMark({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" fill="none" className={className} aria-hidden="true">
      <rect x="1.5" y="1.5" width="25" height="25" rx="6" stroke="currentColor" strokeWidth="1.75" opacity="0.9" />
      <path d="M16.5 6.5L9.5 15H14L11.5 21.5L18.5 13H14L16.5 6.5Z" fill="currentColor" />
    </svg>
  );
}

export function BallGlyph({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.8" />
      <polygon points="12,7.2 15.8,10 14.3,14.5 9.7,14.5 8.2,10" fill="currentColor" />
      <path d="M12 2.5V7.2M21.1 9L15.8 10M17.6 19.7L14.3 14.5M6.4 19.7L9.7 14.5M2.9 9L8.2 10" stroke="currentColor" strokeWidth="1.3" opacity="0.7" />
    </svg>
  );
}

export function CardGlyph({ color = 'yellow', className = 'w-2.5 h-3.5' }: { color?: 'yellow' | 'red'; className?: string }) {
  const fill = color === 'red' ? '#E05252' : '#E5C054';
  return (
    <svg viewBox="0 0 12 16" fill="none" className={className} aria-hidden="true">
      <rect x="1" y="1" width="10" height="14" rx="2" fill={fill} />
    </svg>
  );
}

export function SubGlyph({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M7 17V7M7 7L3.5 10.5M7 7L10.5 10.5" stroke="#F5F5F7" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M17 7V17M17 17L13.5 13.5M17 17L20.5 13.5" stroke="#71717A" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function CornerFlagGlyph({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M6 20V4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M6 5L17 8.5L6 12V5Z" fill="currentColor" opacity="0.85" />
      <path d="M4 20H12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.6" />
    </svg>
  );
}

export function WhistleGlyph({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="9.5" cy="14" r="5.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12.5 9.5H20V13L15 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="9.5" cy="14" r="1.5" fill="currentColor" />
    </svg>
  );
}

export function ShotTargetGlyph({ filled = false, className = 'w-3.5 h-3.5' }: { filled?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="12" cy="12" r="3" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

export function EventKindIcon({ kind }: { kind: CommentaryKind }) {
  switch (kind) {
    case 'goal':
    case 'penalty':
      return (
        <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-white text-[#0A0A0C] shrink-0" title="Goal">
          <BallGlyph className="w-3.5 h-3.5" />
        </span>
      );
    case 'own-goal':
      return (
        <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#27272A] text-[#E05252] border border-[#E05252]/40 shrink-0" title="Own goal">
          <BallGlyph className="w-3.5 h-3.5" />
        </span>
      );
    case 'yellow':
      return (
        <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-white/[0.05] shrink-0" title="Yellow card">
          <CardGlyph color="yellow" className="w-2.5 h-3.5" />
        </span>
      );
    case 'red':
      return (
        <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-white/[0.05] shrink-0" title="Red card">
          <CardGlyph color="red" className="w-2.5 h-3.5" />
        </span>
      );
    case 'sub':
      return (
        <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-white/[0.05] shrink-0" title="Substitution">
          <SubGlyph className="w-3.5 h-3.5" />
        </span>
      );
    case 'shot-on':
    case 'save':
      return (
        <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-white/[0.06] text-white shrink-0" title="Shot on target">
          <ShotTargetGlyph filled className="w-3.5 h-3.5" />
        </span>
      );
    case 'shot-off':
      return (
        <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-white/[0.03] text-zinc-400 shrink-0" title="Shot attempt">
          <ShotTargetGlyph className="w-3.5 h-3.5" />
        </span>
      );
    case 'corner':
      return (
        <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-white/[0.03] text-zinc-300 shrink-0" title="Corner kick">
          <CornerFlagGlyph className="w-3.5 h-3.5" />
        </span>
      );
    case 'whistle':
      return (
        <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-white/[0.06] text-zinc-200 shrink-0" title="Whistle">
          <WhistleGlyph className="w-3.5 h-3.5" />
        </span>
      );
    case 'var':
      return (
        <span className="inline-flex items-center justify-center w-6 h-6 rounded-md border border-white/25 text-[9px] font-mono font-semibold text-white shrink-0" title="VAR">
          V
        </span>
      );
    case 'offside':
      return (
        <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-white/[0.03] text-zinc-500 text-[9px] font-mono font-semibold shrink-0" title="Offside">
          OFF
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center justify-center w-6 h-6 shrink-0" aria-hidden="true">
          <span className="w-1.5 h-1.5 rounded-full bg-zinc-600" />
        </span>
      );
  }
}

interface TeamBadgeProps {
  src?: string;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_MAP = {
  xs: 'w-4 h-4 text-[8px]',
  sm: 'w-5 h-5 text-[9px]',
  md: 'w-7 h-7 text-[10px]',
  lg: 'w-11 h-11 text-xs',
  xl: 'w-14 h-14 text-sm',
};

export function TeamBadge({ src, name, size = 'md', className = '' }: TeamBadgeProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const sz = SIZE_MAP[size];

  if (!src || failedSrc === src) {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-full bg-[#1F1F25] border border-white/10 font-mono font-semibold text-zinc-300 shrink-0 select-none ${sz} ${className}`}
        aria-hidden="true"
      >
        {getSafeInitials(name).slice(0, 2)}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setFailedSrc(src)}
      className={`object-contain shrink-0 select-none ${sz} ${className}`}
      loading="lazy"
      decoding="async"
    />
  );
}

interface PlayerAvatarProps {
  src?: string;
  name: string;
  jersey?: string;
  isHome?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  variant?: 'solid' | 'outline' | 'neutral';
  className?: string;
}

const AVATAR_SIZE_MAP = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-7 h-7 text-[10px]',
  md: 'w-9 h-9 text-xs',
  lg: 'w-12 h-12 text-sm',
  xl: 'w-16 h-16 text-lg',
};

export function PlayerAvatar({
  src,
  name,
  jersey,
  isHome,
  size = 'md',
  variant,
  className = '',
}: PlayerAvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const sz = AVATAR_SIZE_MAP[size];
  const resolvedVariant = variant ?? (isHome === true ? 'solid' : isHome === false ? 'outline' : 'neutral');

  const fallbackClass =
    resolvedVariant === 'solid'
      ? 'bg-[#F5F5F7] text-[#0A0A0C]'
      : resolvedVariant === 'outline'
        ? 'bg-[#141418] text-[#F5F5F7] border-[1.75px] border-white/80'
        : 'bg-white/[0.07] text-zinc-200 border border-white/10';

  const imgRing =
    resolvedVariant === 'solid'
      ? 'ring-[1.75px] ring-[#F5F5F7] bg-[#1A1A20]'
      : resolvedVariant === 'outline'
        ? 'ring-[1.75px] ring-white/55 bg-[#141418]'
        : 'ring-1 ring-white/15 bg-[#1A1A20]';

  if (!src || failedSrc === src) {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-full font-mono font-bold tabular-nums shrink-0 select-none ${sz} ${fallbackClass} ${className}`}
        aria-hidden="true"
      >
        {jersey ? jersey : getSafeInitials(name).slice(0, 2)}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setFailedSrc(src)}
      loading="lazy"
      decoding="async"
      className={`rounded-full object-cover object-top shrink-0 select-none ${sz} ${imgRing} ${className}`}
    />
  );
}

