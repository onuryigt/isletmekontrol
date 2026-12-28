import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';

import { ApiError } from './api/client';
import { DemoFrame } from './components/DemoNotice';
import { NumberPasteGuard } from './components/NumberPasteGuard';
import { PlatformViewBanner } from './components/PlatformViewBanner';
import { ColorModeProvider } from './lib/colorMode';
import { SessionProvider } from './lib/session';
import { AppRoutes } from './routes';

// Kaydetme durumu düğmeye aynı tıklamada yansır. Varsayılan zamanlama bir tur
// sonra çizdiği için hızlı ikinci basış aynı kaydı bir kez daha gönderiyordu.
notifyManager.setScheduler(queueMicrotask);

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
