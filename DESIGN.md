# DESIGN.md — Gerrard's Financial Terminal Design System

## 1. Surface Mode & Aesthetic Identity
- **Mode**: **Operate** (high-density professional multi-asset trading, quantitative backtesting, and risk workbench). Precision, scanability, earned familiarity, and zero wasted motion outrank decorative ornament.
- **Visual World**: Dark-Obsidian institutional terminal (`#040507` base canvas) paired with restrained cool-slate panels (`#0a0d12` / `#0e131b`) and crisp financial polarity accents (`#16c784` bullish/positive/primary action, `#ea3943` bearish/risk/destructive).

## 2. Semantic Color Tokens (`frontend/src/index.css`)
| Token | Hex / Value | Role |
| :--- | :--- | :--- |
| `--bg-obsidian` | `#040507` | Primary app canvas & window background |
| `--bg-panel` | `#0a0d12` | Primary cards, sidebars, top navigation bars |
| `--bg-surface` | `#0e131b` | Interactive rows, nested controls, inputs |
| `--bg-elevated` | `#141b26` | Active tabs, dropdown hover surfaces |
| `--border-subtle` | `#19202d` | Hairline structural separators |
| `--border-strong` | `#273245` | Emphasized controls & modal frames |
| `--fg-primary` | `#e6edf3` | Primary data, prices, headings (≥15:1 contrast) |
| `--fg-secondary` | `#a8b4c4` | Supporting labels, asset names (~8.8:1 contrast) |
| `--fg-muted` | `#8491a3` | Table column headers, timestamps, placeholders (~6.1:1 WCAG AA+) |
| `--accent-up` | `#16c784` | Positive change, long/buy, active focus ring & selection tint |
| `--accent-down` | `#ea3943` | Negative change, short/sell, VaR/drawdown, liquidation alerts |

## 3. Typography & Numeric Discipline
- **UI Sans**: `Inter` with native CJK fallbacks (`PingFang SC`, `Microsoft YaHei`). Fixed rem/px scale suited for multi-monitor desktop terminals.
- **Data Monospace**: `JetBrains Mono` with `font-variant-numeric: tabular-nums` enforced across every price, PnL, percentage, Greeks value, strike price, and orderbook column so ticking live streams never jitter horizontally.
- **Browser Surfaces**: Explicit `color-scheme: dark`, emerald `caret-color`, themed `::selection`, custom 5px dark scrollbars, and global `2px solid #16c784` `focus-visible` outlines (`outline-offset: 2px`).

## 4. Motion & 60fps/120fps Performance Contract
- **Easing Curves**:
  - `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` for buttons, dialogs, popovers (150–180ms)
  - `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)` for the right-side AI Copilot drawer (240ms)
- **Composite-Only Discipline**: Never use `transition-all` or animate layout properties (`width`, `height`, `padding`, `margin`). High-frequency 100ms OrderBook depth bars animate GPU `transform: scaleX(...)` with `transform-origin: right`.
- **Tactile Feedback**: Non-disabled buttons respond with `transform: scale(0.97)` on `:active` (`150ms var(--ease-out)`). Keyboard shortcuts execute with 0ms delay.
- **Origin-Aware Surfaces**: Modals (`dialog.gerrards-dialog`) animate from `scale(0.97)` centered via `@starting-style`; header dropdowns (`.gerrards-popover`) scale from `transform-origin: top right`.
- **Accessibility & Touch Safety**: Card hover lifts are gated behind `@media (hover: hover) and (pointer: fine)`; all motion degrades cleanly under `@media (prefers-reduced-motion: reduce)`. Zero-CLS obsidian skeleton shimmers (`.gerrards-skeleton`) replace centered loading spinners on structured grids and lists.
