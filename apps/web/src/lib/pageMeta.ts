import { useEffect } from 'react';

import { BRAND } from '../config';
import { siteOrigin } from './roofLinks';

function setMeta(attr: 'name' | 'property', key: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function setCanonical(href: string) {
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!el) {
    el = document.createElement('link');
    el.rel = 'canonical';
    document.head.appendChild(el);
  }
  el.href = href;
}

/**
 * Herkese açık sayfaların başlığı, açıklaması ve paylaşım etiketleri.
 * Arama motorları tek sayfalık uygulamayı çalıştırarak okur; başlık ve
 * açıklama sayfa açılınca burada ayarlanır.
 */
export function usePageMeta({ title, description, path }: { title: string; description: string; path: string }) {
  useEffect(() => {
    const full = title.includes(BRAND) ? title : `${title} | ${BRAND}`;
    document.title = full;
    setMeta('name', 'description', description);
    setMeta('property', 'og:title', full);
    setMeta('property', 'og:description', description);
    setMeta('property', 'og:type', 'website');
    setMeta('property', 'og:site_name', BRAND);
    setMeta('property', 'og:locale', 'tr_TR');
    setCanonical(`${siteOrigin}${path}`);
  }, [title, description, path]);
}
