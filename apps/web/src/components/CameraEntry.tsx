import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { isRoofDomain } from '../config';
import { savedSessionMatches, useSession } from '../lib/session';
import { isStaffSite } from '../lib/staffSite';
import { Loading } from './common';

const firstPath = typeof window !== 'undefined' ? window.location.pathname : '';
const scanPath = /^\/(?:panel|m|satis|uye)(?:\/|$)/;

function enteringScanArea(path: string) {
  if (!scanPath.test(path) || scanPath.test(firstPath) || path !== window.location.pathname) return false;
  if (window.top !== window || isStaffSite() || !navigator.onLine || !navigator.mediaDevices?.getUserMedia) return false;
  const policy = (document as Document & { featurePolicy?: { allowsFeature(name: string): boolean } }).featurePolicy;
  return policy ? !policy.allowsFeature('camera') : isRoofDomain;
}

// Giriş belgesinde kamera kapalıdır. Yetki kontrolünden sonra, form açılmadan önce
// hedefin kendi başlıklarıyla yüklenmesini sağla. Kamera yalnız kullanıcı isterse açılır.
export function CameraEntry({ children }: { children: ReactNode }) {
  const { token, accountId, view } = useSession();
  const { pathname } = useLocation();
  const started = useRef(false);
  // Sonradan internet veya depolama geri gelirse açık formu yenileme.
  const [load] = useState(() => !view && enteringScanArea(pathname) && savedSessionMatches(token, accountId));
  useEffect(() => {
    if (!load || started.current) return;
    started.current = true;
    window.location.reload();
  }, [load]);
  return load ? <Loading /> : <>{children}</>;
}
