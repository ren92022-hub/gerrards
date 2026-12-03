import React from 'react';
import { motion, useReducedMotion } from 'motion/react';

export interface SegmentedTabOption<T extends string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  accent?: 'default' | 'emerald' | 'amber' | 'sky';
}

interface LiquidSegmentedTabsProps<T extends string> {
  options: readonly SegmentedTabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  layoutId: string;
  size?: 'xs' | 'sm';
  fullWidth?: boolean;
  ariaLabel?: string;
  className?: string;
}

const SPRING_TAB = {
  type: 'spring' as const,
  bounce: 0,
  duration: 0.3,
};

/**
 * Apple-style translucent segmented control with critically-damped spring capsule glide.
 * Honors prefers-reduced-motion automatically via useReducedMotion().
 */
export function LiquidSegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  layoutId,
  size = 'xs',
  fullWidth = false,
  ariaLabel,
  className = '',
}: LiquidSegmentedTabsProps<T>) {
  const prefersReduced = useReducedMotion();

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`relative inline-flex items-center rounded-full border border-white/[0.08] bg-white/[0.03] p-0.5 backdrop-blur-md ${
        fullWidth ? 'w-full' : ''
      } ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        const activeBg =
          opt.accent === 'emerald'
            ? 'bg-[#16c784]/20 border-[#16c784]/40 shadow-[inset_0_1px_0_rgba(145,255,211,0.22)]'
            : opt.accent === 'amber'
              ? 'bg-amber-400/20 border-amber-400/40 shadow-[inset_0_1px_0_rgba(253,230,138,0.22)]'
              : opt.accent === 'sky'
                ? 'bg-sky-400/20 border-sky-400/40 shadow-[inset_0_1px_0_rgba(186,230,253,0.22)]'
                : 'bg-white/[0.11] border-white/[0.16] shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]';

        const activeText =
          opt.accent === 'emerald'
            ? 'text-[#34e3a0]'
            : opt.accent === 'amber'
              ? 'text-amber-300'
              : opt.accent === 'sky'
                ? 'text-sky-300'
                : 'text-white';

        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-full font-medium transition-colors duration-150 ${
              fullWidth ? 'flex-1' : ''
            } ${
              size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-2.5 py-1 text-[11px]'
            } ${active ? activeText : 'text-[#94a2b8] hover:text-white'}`}
          >
            {active &&
              (prefersReduced ? (
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-0 -z-10 rounded-full border ${activeBg}`}
                />
              ) : (
                <motion.span
                  layoutId={layoutId}
                  transition={SPRING_TAB}
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-0 -z-10 rounded-full border ${activeBg}`}
                />
              ))}
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

interface SpotlightCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  interactive?: boolean;
  variant?: 'card' | 'glass';
}

/**
 * Liquid Obsidian glass tile with zero-rerender pointer-tracked specular glass sheen.
 * Sheen only activates on fine pointers with hover capability and respects reduced motion.
 */
export const SpotlightCard: React.FC<SpotlightCardProps> = ({
  children,
  className = '',
  interactive = true,
  variant = 'card',
  onPointerMove,
  ...rest
}) => {
  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse') {
      const rect = e.currentTarget.getBoundingClientRect();
      e.currentTarget.style.setProperty('--spot-x', `${e.clientX - rect.left}px`);
      e.currentTarget.style.setProperty('--spot-y', `${e.clientY - rect.top}px`);
    }
    onPointerMove?.(e);
  };

  const baseSurface =
    variant === 'glass'
      ? 'liquid-glass liquid-spotlight rounded-3xl'
      : 'liquid-card liquid-spotlight rounded-2xl';

  return (
    <div
      onPointerMove={handlePointerMove}
      className={`${baseSurface} ${interactive ? 'gerrards-card-hover' : ''} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
};
