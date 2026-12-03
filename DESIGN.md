# DESIGN.md — Gerrard's "Liquid Obsidian Atelier" Design System

## 1. Visual Philosophy & Hybrid Identity
Gerrard's blends three complementary design disciplines into a single cohesive desktop financial terminal:
1. **Apple Liquid Obsidian Base (Primary)**: Deep obsidian-graphite canvas (`#050609`) with layered frosted translucent glass surfaces (`backdrop-filter: blur(22px–32px) saturate(170%–195%)`), `1px` specular light-catching top rims (`inset 0 1px 0 rgba(255,255,255,0.11)`), floating capsule navigation, and critically damped spring physics (`motion/react`).
2. **Swiss Editorial FinTech Rhythm**: Asymmetric Bento hierarchy on the Portal (`PortalPage.tsx`), geometric display typography (`Outfit`) paired with metallic silver-white display finishes (`.text-metallic`), generous spacing contrast, and high-craft ETF constituent & news presentation.
3. **Restrained Atelier Aurora & Spotlight Craft**: Whisper-subtle emerald/sky atmospheric ambient illumination (`.gerrards-aurora-canvas`) + architectural radial dot grid + zero-rerender pointer-tracked glass refraction sheen (`.liquid-spotlight`) on Portal and QuantLab Bento cards — automatically silenced over live K-line trading workspaces so execution and chart reading stay 100% distraction-free.

## 2. Semantic Surface & Color Tokens (`frontend/src/index.css`)
| Token / Class | Value / Material | Role |
| :--- | :--- | :--- |
| `--bg-obsidian` | `#050609` | Primary app canvas & window background |
| `.liquid-header` | `rgba(7,9,14,0.72)` + `blur(24px) saturate(185%)` | Sticky translucent top navigation chrome |
| `.liquid-glass` | Gradient obsidian glass + `blur(22px)` + specular top rim | Primary Bento sections, boards, ETF & Quant containers |
| `.liquid-card` | Lighter frosted glass tile (`rounded-2xl`) | Watchlist, index, KPI, and platform hub cards |
| `.liquid-drawer` | `rgba(8,11,17,0.82)` + `blur(32px) saturate(195%)` + top aurora line | Right-side floating AI Copilot & Skills drawer |
| `.liquid-popover` | `rgba(11,15,23,0.88)` + `blur(26px)` | Spotlight search menu, language switcher, native `<dialog>` |
| `--fg-primary` | `#eef2f8` | Primary headlines, data, prices (≥15:1 contrast) |
| `--fg-secondary` | `#adb9ca` | Supporting labels, asset names (~9.2:1 contrast) |
| `--fg-muted` | `#8896aa` | Metadata, column headers, timestamps (~6.4:1 WCAG AA+) |
| `--accent-up` / Bright | `#16c784` / `#34e3a0` | Bullish polarity, positive return, active focus & emerald pills |
| `--accent-down` | `#ea3943` | Bearish polarity, drawdown, VaR alerts, destructive states |

## 3. Optical Typography & Numeric Discipline
- **Display Sans (`font-display`)**: `Outfit` (400–700) with `-0.03em` optical negative tracking & `text-wrap: balance` for Hero headings, brand wordmark, primary prices, and equity/KPI headlines.
- **UI Sans (`font-sans`)**: `Inter` with OpenType stylistic sets (`"cv02", "cv03", "cv04", "ss03"`) and native CJK fallbacks (`PingFang SC`, `Microsoft YaHei`).
- **Financial Monospace (`font-mono`)**: `JetBrains Mono` with `font-variant-numeric: tabular-nums` enforced across all live ticks, orderbooks, percentages, Greeks, and trade traces.

## 4. Motion, Feedback & Accessibility Contract
- **Apple Spring Segmented Controls (`LiquidSegmentedTabs`)**: `motion/react` shared `layoutId` pill indicator with critically damped spring (`type: 'spring', bounce: 0, duration: 0.30`).
- **Toast Feedback (`sonner`)**: Single root `<Toaster />` styled as frosted Liquid Obsidian glass pills for watchlist updates, backtest completions, and local settings saves.
- **Zero-Latency Shortcuts**: All keyboard shortcuts (`/`, `⌘K`, `A`, `⌘J`, `Q`, `M`, `P`, `N`, `Esc`, `?`) fire with 0ms delay per Emil Kowalski's frequency gate.
- **Composite-Only Discipline**: Zero `transition-all`. High-frequency 100ms OrderBook depth bars animate GPU `transform: scaleX(...)`; spotlight sheen updates CSS variables directly without React re-renders.
- **Apple Accessibility Guardrails**:
  - `@media (prefers-reduced-motion: reduce)` + `<MotionConfig reducedMotion="user">`: collapses spring travel, wave entrances, and spotlight sheen into clean opacity transitions.
  - `@media (prefers-reduced-transparency: reduce)`: removes `backdrop-filter` blur and switches all glass layers to solid high-contrast obsidian (`#0c1018`).
  - `@media (hover: hover) and (pointer: fine)`: gates card lift and spotlight refraction away from touch screens.
