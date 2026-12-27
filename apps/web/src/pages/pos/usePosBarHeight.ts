import { useLayoutEffect, useRef } from 'react';

/** Sabit bildirimler, yazı boyutu ve güvenli alan değişse de satış düğmelerinin üstüne gelmesin. */
export function usePosBarHeight(name: '--pos-sale-bar' | '--pos-test-bar', visible: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!visible || !bar) return;
    const style = document.documentElement.style;
    const measure = () => style.setProperty(name, `${Math.ceil(bar.getBoundingClientRect().height)}px`);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(bar, { box: 'border-box' });
    return () => {
      observer?.disconnect();
      style.removeProperty(name);
    };
  }, [name, visible]);
  return ref;
}
