import { type ReactNode, useEffect } from 'react';
import { useLocation } from 'react-router-dom';

import { Loading } from '../components/common';

const sade = (yol: string) => yol.replace(/(.)\/+$/, '$1');

/**
 * roofpos.com'un tanıtım sayfalarını sunucu seçer: uygulamadaki eski sayfalar ya da yeni site
 * (apps/site). Sayfa bir uygulama ekranından açılınca (ör. QR menüden "/") adres sunucudan baştan
 * istenir; yoksa yeni site açıkken bile eski sayfa görünürdü. Sekme zaten bir tanıtım sayfasıyla
 * açıldıysa sunucu eski sayfaları veriyordur, bir daha istenmez.
 */
export function sunucudanAl(yol: string, ilkYol: string, tanitim: readonly string[], host: string): boolean {
  return host === 'roofpos.com' && tanitim.includes(sade(yol)) && !tanitim.includes(sade(ilkYol));
}

const ilkYol = window.location.pathname;

export function TanitimSayfasi({ yollar, children }: { yollar: readonly string[]; children: ReactNode }) {
  const { pathname, search, hash } = useLocation();
  const al = sunucudanAl(pathname, ilkYol, yollar, window.location.hostname);
  useEffect(() => {
    if (al) window.location.replace(pathname + search + hash);
  }, [al, pathname, search, hash]);
  return al ? <Loading /> : children;
}
