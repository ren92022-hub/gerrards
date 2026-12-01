import React, { useEffect, useId, useRef } from 'react';
import { Keyboard, X } from 'lucide-react';
import { useI18n } from '../i18n';

interface ShortcutsDialogProps {
  open: boolean;
  onClose: () => void;
}

const Kbd: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <kbd className="inline-flex min-w-[24px] items-center justify-center rounded border border-[#2c3649] bg-[#111723] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#e6edf3] shadow-[inset_0_-1px_0_#06090e]">
    {children}
  </kbd>
);

export const ShortcutsDialog: React.FC<ShortcutsDialogProps> = ({ open, onClose }) => {
  const { t } = useI18n();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  // Native <dialog> modal lifecycle + Safari light-dismiss fallback (modern-web-guidance: platform-controls-dismiss-dialog)
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;

    const handleClose = () => {
      dlg.returnValue = '';
      onClose();
    };
    dlg.addEventListener('close', handleClose);

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && dlg.open) dlg.close();
      pressedOutside = false;
    };

    const needsFallback = !('closedBy' in HTMLDialogElement.prototype);
    if (needsFallback) {
      dlg.addEventListener('pointerdown', onPointerDown);
      dlg.addEventListener('pointerup', onPointerUp);
    }

    return () => {
      dlg.removeEventListener('close', handleClose);
      if (needsFallback) {
        dlg.removeEventListener('pointerdown', onPointerDown);
        dlg.removeEventListener('pointerup', onPointerUp);
      }
    };
  }, [onClose]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="gerrards-dialog w-[min(640px,94vw)] max-h-[86vh]"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="flex max-h-[86vh] w-full flex-col overflow-hidden rounded-xl border border-[#242c3b] bg-[#080b10] text-[#e6edf3] shadow-[0_24px_80px_rgba(0,0,0,0.85)]">
        <div className="flex items-center justify-between border-b border-[#191f2a] bg-[#0a0e15] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#16c784]/15 text-[#16c784]">
              <Keyboard aria-hidden="true" className="h-4 w-4" />
            </div>
            <h1 id={titleId} className="text-sm font-bold text-white">
              {t('shortcutsTitle')}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close"
            className="flex h-7 w-7 items-center justify-center rounded border border-[#1f2633] bg-[#0d1118] text-[#848e9c] hover:border-[#ea3943]/50 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#16c784]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-5 overflow-y-auto p-5 sm:grid-cols-2">
          {/* Global Navigation & Exit */}
          <div className="space-y-2.5">
            <h2 className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#16c784]">
              {t('scGroupGlobal')}
            </h2>
            <ul className="space-y-2 text-xs">
              <li className="flex items-center justify-between gap-3 rounded border border-[#141a24] bg-[#0b0f16] px-3 py-2">
                <span className="text-[#c3ccd8]">{t('scEscDesc')}</span>
                <Kbd>Esc</Kbd>
              </li>
              <li className="flex items-center justify-between gap-3 rounded border border-[#141a24] bg-[#0b0f16] px-3 py-2">
                <span className="text-[#c3ccd8]">{t('scSearchDesc')}</span>
                <span className="flex shrink-0 items-center gap-1">
                  <Kbd>/</Kbd>
                  <span className="text-[10px] text-[#5e6a7c]">or</span>
                  <Kbd>⌘K</Kbd>
                </span>
              </li>
              <li className="flex items-center justify-between gap-3 rounded border border-[#141a24] bg-[#0b0f16] px-3 py-2">
                <span className="text-[#c3ccd8]">{t('scMultiDesc')}</span>
                <Kbd>M</Kbd>
              </li>
              <li className="flex items-center justify-between gap-3 rounded border border-[#141a24] bg-[#0b0f16] px-3 py-2">
                <span className="text-[#c3ccd8]">{t('scPaperDesc')}</span>
                <Kbd>P</Kbd>
              </li>
              <li className="flex items-center justify-between gap-3 rounded border border-[#141a24] bg-[#0b0f16] px-3 py-2">
                <span className="text-[#c3ccd8]">Quant Backtest & Risk Lab</span>
                <Kbd>Q</Kbd>
              </li>
              <li className="flex items-center justify-between gap-3 rounded border border-[#141a24] bg-[#0b0f16] px-3 py-2">
                <span className="text-[#c3ccd8]">AI Quant Copilot & Skills</span>
                <span className="flex shrink-0 items-center gap-1">
                  <Kbd>A</Kbd>
                  <span className="text-[10px] text-[#5e6a7c]">or</span>
                  <Kbd>⌘J</Kbd>
                </span>
              </li>
              <li className="flex items-center justify-between gap-3 rounded border border-[#141a24] bg-[#0b0f16] px-3 py-2">
                <span className="text-[#c3ccd8]">{t('scIndicesDesc')}</span>
                <span className="flex shrink-0 items-center gap-1">
                  <Kbd>←</Kbd>
                  <Kbd>→</Kbd>
                </span>
              </li>
              <li className="flex items-center justify-between gap-3 rounded border border-[#141a24] bg-[#0b0f16] px-3 py-2">
                <span className="text-[#c3ccd8]">{t('scHelpDesc')}</span>
                <Kbd>?</Kbd>
              </li>
            </ul>
          </div>

          {/* K-Line Trading Terminal */}
          <div className="space-y-2.5">
            <h2 className="font-mono text-[10px] font-bold uppercase tracking-wider text-amber-400">
              {t('scGroupChart')}
            </h2>
            <ul className="space-y-2 text-xs">
              <li className="flex items-center justify-between gap-3 rounded border border-[#141a24] bg-[#0b0f16] px-3 py-2">
                <span className="text-[#c3ccd8]">{t('scIntervalsDesc')}</span>
                <span className="flex shrink-0 items-center gap-1">
                  <Kbd>1</Kbd>
                  <span className="text-[10px] text-[#5e6a7c]">–</span>
                  <Kbd>6</Kbd>
                </span>
              </li>
              <li className="flex items-center justify-between gap-3 rounded border border-[#141a24] bg-[#0b0f16] px-3 py-2">
                <span className="text-[#c3ccd8]">{t('scFitDesc')}</span>
                <Kbd>F</Kbd>
              </li>
              <li className="flex items-center justify-between gap-3 rounded border border-[#141a24] bg-[#0b0f16] px-3 py-2">
                <span className="text-[#c3ccd8]">{t('scWatchDesc')}</span>
                <Kbd>W</Kbd>
              </li>
              <li className="flex items-center justify-between gap-3 rounded border border-[#141a24] bg-[#0b0f16] px-3 py-2">
                <span className="text-[#c3ccd8]">{t('scProfileDesc')}</span>
                <Kbd>I</Kbd>
              </li>
              <li className="flex items-center justify-between gap-3 rounded border border-[#141a24] bg-[#0b0f16] px-3 py-2">
                <span className="text-[#c3ccd8]">Public News & Platform Links</span>
                <Kbd>N</Kbd>
              </li>
              <li className="flex items-center justify-between gap-3 rounded border border-[#141a24] bg-[#0b0f16] px-3 py-2">
                <span className="text-[#c3ccd8]">{t('scOptionsDesc')}</span>
                <Kbd>O</Kbd>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </dialog>
  );
};
