import { type PointerEvent, useEffect, useRef } from 'react';

const WAIT = 400;
const SLOW = 80;
const FAST = 30;
const SPEED_UP = 12;

/**
 * Silme tuşu: basılı tutulunca art arda siler, uzun tutulunca hızlanır.
 * Tek dokunuş ve klavye `onClick` ile çalışır; tekrar başladıysa bırakınca bir harf daha silinmez.
 */
export function useHoldRepeat(action: () => void) {
  const run = useRef(action);
  useEffect(() => { run.current = action; });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const count = useRef(0);
  // Bırakınca gelen tıklama yalnız tekrar bu tuşta bittiyse yutulur.
  const skip = useRef(false);
  const stop = () => clearTimeout(timer.current);
  useEffect(() => {
    window.addEventListener('blur', stop);
    return () => {
      window.removeEventListener('blur', stop);
      stop();
    };
  }, []);
  const repeat = () => {
    run.current();
    timer.current = setTimeout(repeat, ++count.current > SPEED_UP ? FAST : SLOW);
  };
  return {
    onPointerDown: (e: PointerEvent) => {
      stop();
      count.current = 0;
      skip.current = false;
      // Dokunmada tarayıcı parmağı tuşa bağlar; bağ kalkmazsa parmak kayınca `pointerleave` gelmez.
      const key = e.currentTarget;
      if (key.hasPointerCapture?.(e.pointerId)) key.releasePointerCapture(e.pointerId);
      if (!e.button) timer.current = setTimeout(repeat, WAIT);
    },
    onPointerUp: () => {
      stop();
      skip.current = count.current > 0;
    },
    onPointerLeave: stop,
    onPointerCancel: stop,
    onContextMenu: (e: { preventDefault(): void }) => e.preventDefault(),
    onClick: () => {
      stop();
      if (!skip.current) run.current();
      skip.current = false;
    },
  };
}
