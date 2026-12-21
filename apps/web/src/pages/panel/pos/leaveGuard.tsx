/**
 * Kaydedilmemiş değişiklik koruması: sayfa kapanırken tarayıcı uyarır;
 * panel içi bağlantıya tıklanınca ya da sayfa içinde başka bölüme/şubeye
 * geçilirken onay penceresi açılır. (Uygulama `BrowserRouter` kullandığı
 * için `useBlocker` yok; bağlantı tıklamaları yakalama aşamasında tutulur.)
 */
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { ConfirmDialog } from '../../../components/common';
import { t } from '../../../i18n';

export function useLeaveGuard(dirty: boolean, text = t('Kaydedilmemiş değişiklikler var. Çıkarsanız bu değişiklikler kaybolur.')) {
  const navigate = useNavigate();
  const location = useLocation();
  const [pending, setPending] = useState<(() => void) | null>(null);
  const here = useRef('');
  here.current = location.pathname + location.search;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      const url = new URL(a.getAttribute('href') ?? '', window.location.href);
      if (url.origin !== window.location.origin) return;
      const to = url.pathname + url.search + url.hash;
      if (url.pathname + url.search === here.current) return;
      e.preventDefault();
      e.stopPropagation();
      setPending(() => () => navigate(to));
    };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty, navigate]);

  return {
    /** Değişiklik varsa onay ister, yoksa hemen yapar (bölüm ya da şube değiştirme). */
    guard: (action: () => void) => (dirty ? setPending(() => action) : action()),
    dialog: (
      <ConfirmDialog
        open={!!pending}
        title={t('Kaydedilmemiş değişiklikler')}
        text={text}
        confirmLabel={t('Değişiklikleri at')}
        danger
        onClose={() => setPending(null)}
        onConfirm={() => {
          const run = pending;
          setPending(null);
          run?.();
        }}
      />
    ),
  };
}
