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
  const stop = () => clearTimeout(timer.current);
  useEffect(() => stop, []);
  const repeat = () => {
    run.current();
    timer.current = setTimeout(repeat, ++count.current > SPEED_UP ? FAST : SLOW);
  };
  return {
    onPointerDown: (e: PointerEvent) => {
      stop();
      count.current = 0;
      if (!e.button) timer.current = setTimeout(repeat, WAIT);
    },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    onContextMenu: (e: { preventDefault(): void }) => e.preventDefault(),
    onClick: () => {
      stop();
      if (!count.current) run.current();
      count.current = 0;
    },
  };
}
