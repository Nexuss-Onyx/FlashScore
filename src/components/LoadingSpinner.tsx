interface LoadingSpinnerProps {
  label?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  centered?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<LoadingSpinnerProps['size']>, string> = {
  xs: 'w-3.5 h-3.5 border-[1.5px]',
  sm: 'w-5 h-5 border-2',
  md: 'w-7 h-7 border-2',
  lg: 'w-9 h-9 border-2',
};

export function LoadingSpinner({
  label,
  size = 'md',
  centered = false,
  className = '',
}: LoadingSpinnerProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label || 'Loading'}
      className={`flex flex-col items-center justify-center gap-2.5 ${
        centered ? 'w-full h-full min-h-[180px] py-10' : ''
      } ${className}`}
    >
      <div
        className={`${SIZE_CLASSES[size]} rounded-full border-white/15 border-t-white animate-spin`}
        aria-hidden="true"
      />
      {label && (
        <span className="font-mono text-xs text-zinc-400 text-center">{label}</span>
      )}
    </div>
  );
}
