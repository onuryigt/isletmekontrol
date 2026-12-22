import { Box, GlobalStyles } from '@mui/material';
import { createContext, type ReactNode, useLayoutEffect, useRef, useState } from 'react';

import { demoColors } from '../design/tokens';
import { useT } from '../i18n';

const LAST_DEMO = 'ik.demo.last';

export function readDemo() {
  const env = (window as Window & { __APP_ENV__?: string }).__APP_ENV__;
  if (env !== undefined) return env?.trim().toLowerCase() === 'demo';
  // Çevrimdışı açılışta runtime-config.js gelmez. Yalnız bu adresteki son işareti kullan.
  try { return localStorage.getItem(LAST_DEMO) === '1'; } catch { return false; }
}

/** Yalnızca görsel uyarı. Veri ve dış işlem sınırlarını sunucu uygular. */
export const DemoLabel = createContext<((label?: string) => void) | null>(null);

export function DemoFrame({ children }: { children: ReactNode }) {
  const [label, setLabel] = useState<string>();
  return <DemoLabel.Provider value={setLabel}><DemoNotice label={label}/>{children}</DemoLabel.Provider>;
}

export function DemoNotice({ label }: { label?: string }) {
  const t = useT();
  const [demo] = useState(readDemo);
  const banner = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    try {
      if (demo) localStorage.setItem(LAST_DEMO, '1');
      else localStorage.removeItem(LAST_DEMO);
    } catch { /* Depolama kapalı olsa da güncel uyarı gösterilir. */ }

    const bar = banner.current;
    if (!bar) return;
    // Metin büyütülünce ve cihaz dönünce ödeme çubuğunu ekranın içinde tut.
    const style = document.documentElement.style;
    const size = () => style.setProperty('--rp-demo-height', bar.offsetHeight + 'px');
    size();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(size);
    observer?.observe(bar);
    return () => {
      observer?.disconnect();
      style.removeProperty('--rp-demo-height');
    };
  }, [demo]);

  if (!demo) return null;
  return (
    <>
      <GlobalStyles styles={{
        '@media screen': {
          ':root': {
            '--rp-screen-height': 'calc(100dvh - var(--rp-demo-height, 0px))',
            scrollPaddingTop: 'var(--rp-demo-height)',
          },
          ':is(.MuiDialog-root, .MuiDrawer-modal):not([data-session-lock]), :is(.MuiDialog-root, .MuiDrawer-modal):not([data-session-lock]) > :is(.MuiBackdrop-root, .MuiDrawer-paper)': {
            top: 'var(--rp-demo-height)', height: 'var(--rp-screen-height)', bottom: 'auto',
          },
          '#root .MuiAppBar-positionSticky': { top: 'var(--rp-demo-height)' },
          '#root .MuiDrawer-docked > .MuiDrawer-paper': {
            top: 'var(--rp-demo-height)', height: 'var(--rp-screen-height)',
          },
        },
      }} />
      <Box ref={banner} role="note" sx={{
        position: 'sticky', top: 0, zIndex: (theme) => theme.zIndex.appBar + 1,
        pt: 'calc(2px + env(safe-area-inset-top, 0px))', pb: '2px', px: 1,
        bgcolor: demoColors.background, color: demoColors.text, textAlign: 'center',
        fontSize: '0.75rem', fontWeight: 650, lineHeight: 1.6, overflowWrap: 'anywhere',
        displayPrint: 'none',
      }}>
        {label ?? t('Deneme ortamı · Yalnızca örnek veri kullanın')}
      </Box>
    </>
  );
}
