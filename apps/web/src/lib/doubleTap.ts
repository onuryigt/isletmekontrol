/** Aynı yere art arda iki dokunuş: ilk dokunuşla açılan ya da yeri değişen düğmeye ikincisi istenmeden gelir. */
export interface Tap { at: number; x: number; y: number }
type Click = { clientX: number; clientY: number };

const DOUBLE_MS = 500;
const DOUBLE_PX = 24;

export const tapOf = (e: Click): Tap => ({ at: Date.now(), x: e.clientX, y: e.clientY });
export const isRepeat = (p: Tap | null | undefined, e: Click) => !!p && Date.now() - p.at < DOUBLE_MS && Math.hypot(e.clientX - p.x, e.clientY - p.y) < DOUBLE_PX;
/** Klavye ve ekran okuyucu basışının konumu yoktur. */
export const hasPlace = (e: Click) => e.clientX !== 0 || e.clientY !== 0;

/** Pencereyi kapatan düğmede: aynı yere gelen ikinci dokunuş arkada kalana geçmez; başka yere dokunuş etkilenmez. */
export function dropRepeat(e: Click) {
  if (!hasPlace(e)) return;
  const first = tapOf(e);
  const stop = (c: MouseEvent) => {
    if (!isRepeat(first, c)) return;
    c.preventDefault();
    c.stopPropagation();
  };
  // Bu dokunuşun kendisi pencere düzeyini çoktan geçti.
  window.addEventListener('click', stop, true);
  window.setTimeout(() => window.removeEventListener('click', stop, true), DOUBLE_MS);
}
