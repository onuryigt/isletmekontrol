import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';

import { ApiError } from './api/client';
import { DemoFrame } from './components/DemoNotice';
import { NumberPasteGuard } from './components/NumberPasteGuard';
import { PageBoundary } from './components/PageBoundary';
import { PlatformViewBanner } from './components/PlatformViewBanner';
import { ColorModeProvider } from './lib/colorMode';
import { SessionProvider } from './lib/session';
import { SharedMutationCache } from './lib/sharedMutations';
import { AppRoutes } from './routes';

export function makeQueryClient() {
  return new QueryClient({
    mutationCache: new SharedMutationCache(),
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
            <PageBoundary>
              <AppRoutes />
            </PageBoundary>
            <PlatformViewBanner />
          </SessionProvider>
        </DemoFrame>
      </ColorModeProvider>
    </QueryClientProvider>
  );
}
