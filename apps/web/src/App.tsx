import { type InvalidateOptions, type InvalidateQueryFilters, QueryClient, QueryClientProvider, type QueryKey } from '@tanstack/react-query';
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

/** Kayıttan sonra listenin yenilenmesi en çok bu kadar beklenir; yenileme arkada sürer. */
export const REFRESH_LIMIT_MS = 20_000;

/** Yanıtı gelmeyen liste, kaydı yazılmış pencereyi kilitli tutmasın. Yenileme hatası gibi bekleme sonu da sessizdir. */
class PanelQueryClient extends QueryClient {
  override async invalidateQueries<TTaggedQueryKey extends QueryKey = QueryKey>(filters?: InvalidateQueryFilters<TTaggedQueryKey>, options?: InvalidateOptions) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((done) => { timer = setTimeout(done, REFRESH_LIMIT_MS); });
    try {
      await Promise.race([super.invalidateQueries(filters, options), limit]);
    } finally {
      clearTimeout(timer);
    }
  }
}

export function makeQueryClient() {
  return new PanelQueryClient({
    mutationCache: new SharedMutationCache(),
    defaultOptions: {
      // Bağlantı yokken bekletilen kayıt, bağlantı dönünce kişiden habersiz yazılmasın: hata hemen görünür.
      mutations: { networkMode: 'always' },
      queries: {
        retry: (count, err) => !(err instanceof ApiError && ((err.status >= 400 && err.status < 500) || err.code === 'TIMEOUT')) && count < 2,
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
