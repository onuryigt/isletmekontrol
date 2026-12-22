import { useEffect, useRef, useState, type PointerEvent } from 'react';

// Dokunuş açılış sırasında başladıysa parmağı bekletmek onay sayılmaz.
export function useCloseGuard(open: boolean) {
  const [ready, setReady] = useState(false);
  const [round, setRound] = useState(0);
  const pressedReady = useRef(false);
  const readyAfter = useRef(Infinity);
  useEffect(() => {
    pressedReady.current = false;
    setReady(false);
    if (!open) return;
    readyAfter.current = performance.now() + 750;
    const timer = setTimeout(() => setReady(true), 750);
    return () => clearTimeout(timer);
  }, [open, round]);

  return {
    ready,
    dialog: {
      onPointerDownCapture(event: PointerEvent) {
        pressedReady.current = ready && event.timeStamp >= readyAfter.current;
        if (!pressedReady.current) {
          setReady(false);
          setRound(n => n + 1);
        }
      },
      onPointerCancelCapture() { pressedReady.current = false; },
    },
    accepts(event: { detail: number }) {
      const allowed = event.detail === 0 || pressedReady.current;
      pressedReady.current = false;
      return allowed;
    },
  };
}
