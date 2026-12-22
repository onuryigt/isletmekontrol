import { useLayoutEffect } from 'react';
import { useLocation } from 'react-router-dom';

import { roofShortcut, roofShortcuts } from './lib/roofShortcuts';

export function RoofShortcut() {
  const { pathname } = useLocation();
  const key = roofShortcut(window.location.hostname, pathname);
  useLayoutEffect(() => {
    if (!key) return;
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link) return;
    link.dataset.roofShortcut = key;
    link.setAttribute('href', key === 'member' ? '/uye.webmanifest' : `/roof-${key}.webmanifest`);
    const name = key === 'member' ? 'Üye kartım' : roofShortcuts[key].name;
    document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', name);
  }, [key]);
  return null;
}
