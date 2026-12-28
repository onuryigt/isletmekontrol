import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { ApiError } from './api/client';
import { DemoFrame } from './components/DemoNotice';
import { NumberPasteGuard } from './components/NumberPasteGuard';
import { PlatformViewBanner } from './components/PlatformViewBanner';
import { ColorModeProvider } from './lib/colorMode';
import { SessionProvider } from './lib/session';
import { AppRoutes } from './routes';

/**
 * Kaydetme durumu düğmeyi ancak ekran yenilenince kapatır; o arada gelen ikinci basış aynı
 * kaydı bir kez daha gönderirdi. İlk basış istek başlattıysa aynı düğmeye ekran yenilenene
 * kadar gelen basış yok sayılır. Bildirim zamanlaması değiştirilmez: formlar kapanmadan
 * önce kendi kayıt sonucunu alabilmelidir.
 */
export function guardDoubleClicks(qc: QueryClient, root: Document = document) {
  let last: { target: Element; pending: number } | null = null;
  const onClick = (e: Event) => {
    const target = e.target instanceof Element ? (e.target.closest('button, a, [role="button"], [role="menuitem"]') ?? e.target) : null;
    if (!target) return;
    if (last?.target === target && qc.isMutating() > last.pending) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    const mine = { target, pending: qc.isMutating() };
    last = mine;
    requestAnimationFrame(() => setTimeout(() => { if (last === mine) last = null; }, 0));
  };
  root.addEventListener('click', onClick, true);
  return () => root.removeEventListener('click', onClick, true);
}

export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
        refetchOnWindowFocus: false,
      },
    },
  });
}

/** Uygulama kökü. Testler `fetchImpl` ve kendi yönlendiricisiyle çağırır. */
export function App({ fetchImpl, queryClient }: { fetchImpl?: typeof fetch; queryClient?: QueryClient }) {
  const [qc] = useState(() => queryClient ?? makeQueryClient());
  useEffect(() => guardDoubleClicks(qc), [qc]);
  return (
    <QueryClientProvider client={qc}>
      <ColorModeProvider>
        <DemoFrame>
          <SessionProvider fetchImpl={fetchImpl}>
            <NumberPasteGuard />
            <AppRoutes />
            <PlatformViewBanner />
          </SessionProvider>
        </DemoFrame>
      </ColorModeProvider>
    </QueryClientProvider>
  );
}
