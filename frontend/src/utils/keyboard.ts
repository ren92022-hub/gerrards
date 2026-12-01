/** Shared keyboard-shortcut guard utilities for Gerrard's Terminal. */

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

export function hasOpenDialog(): boolean {
  return Boolean(document.querySelector('dialog[open]'));
}

export function focusActiveSearchInput(): boolean {
  const candidates = Array.from(
    document.querySelectorAll<HTMLInputElement>('input[data-global-search="true"]'),
  );
  const visible = candidates.find((el) => el.offsetParent !== null);
  const target = visible ?? candidates[0];
  if (target) {
    target.focus();
    target.select();
    return true;
  }
  return false;
}
