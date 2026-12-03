import React from 'react';

interface LogoProps {
  showWordmark?: boolean;
  size?: 'sm' | 'md' | 'lg';
  onClick?: () => void;
}

/**
 * Digital segmented geometric "Gs" monogram logo for Gerrard's.
 * Crisp LED / financial ticker display geometry on pure obsidian.
 */
export const GsLogo: React.FC<LogoProps> = ({ showWordmark = true, size = 'md', onClick }) => {
  const iconDim = size === 'sm' ? 30 : size === 'lg' ? 44 : 36;

  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex items-center gap-2.5 text-left focus:outline-none select-none"
      title="返回 Gerrard's 门户"
    >
      <div
        className="relative flex items-center justify-center rounded-xl border border-white/[0.12] bg-gradient-to-b from-white/[0.08] to-white/[0.02] shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_8px_24px_-8px_rgba(22,199,132,0.28)] transition-[border-color,box-shadow] duration-200 group-hover:border-[#16c784]/60 group-hover:shadow-[inset_0_1px_0_rgba(145,255,211,0.24),0_8px_24px_-6px_rgba(22,199,132,0.42)]"
        style={{ width: iconDim, height: iconDim }}
      >
        <svg
          viewBox="0 0 64 64"
          className="h-[80%] w-[80%]"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-label="Gs digital logo"
        >
          {/* Subtle digital grid framing corners */}
          <path d="M4 10V4H10" stroke="#16c784" strokeWidth="1.6" strokeOpacity="0.65" />
          <path d="M60 54V60H54" stroke="#16c784" strokeWidth="1.6" strokeOpacity="0.65" />

          {/* Digital 7-segment inspired uppercase "G" (left half) */}
          {/* Top bar */}
          <polygon points="12,14 31,14 29,19 14,19" fill="#F3F6FA" />
          {/* Left vertical upper */}
          <polygon points="10,16 14.5,20 14.5,31 10,33" fill="#F3F6FA" />
          {/* Left vertical lower */}
          <polygon points="10,35 14.5,37 14.5,46 10,50" fill="#F3F6FA" />
          {/* Bottom bar */}
          <polygon points="12,51 31,51 29,46 14,46" fill="#F3F6FA" />
          {/* Right vertical lower */}
          <polygon points="32,34 27.5,37 27.5,46 32,50" fill="#F3F6FA" />
          {/* Mid-right inward hook (signature emerald digital bar) */}
          <polygon points="21,33.5 32,33.5 29.5,38 21,38" fill="#16c784" />

          {/* Digital 7-segment inspired lowercase "s" (right half) */}
          {/* Top bar of s */}
          <polygon points="39,27 53,27 51,31 41,31" fill="#E2E8F0" />
          {/* Upper-left bar of s */}
          <polygon points="37.5,28.5 41.5,31.5 41.5,37.5 37.5,39" fill="#E2E8F0" />
          {/* Middle bar of s */}
          <polygon points="39,37.5 52,37.5 50.5,41.5 40.5,41.5" fill="#16c784" />
          {/* Lower-right bar of s */}
          <polygon points="53.5,39.5 49.5,42 49.5,47 53.5,49.5" fill="#E2E8F0" />
          {/* Bottom bar of s */}
          <polygon points="38,51 52.5,51 50.5,47 40,47" fill="#E2E8F0" />
        </svg>
      </div>

      {showWordmark && (
        <div className="flex flex-col leading-none">
          <span className="font-display text-[20px] font-semibold tracking-[-0.035em] text-metallic transition-opacity group-hover:opacity-90">
            Gerrard&apos;s
          </span>
          <span className="mt-0.5 font-mono text-[8.5px] font-medium uppercase tracking-[0.26em] text-[#8896aa]">
            LIQUID MARKETS
          </span>
        </div>
      )}
    </button>
  );
};
