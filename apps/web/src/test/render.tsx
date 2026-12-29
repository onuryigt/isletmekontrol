import { CacheProvider } from '@emotion/react';
import { render } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

import { App, makeQueryClient } from '../App';
import { freshEmotionCache } from './emotion';
import { fakeApi, Route } from './fakeApi';

function LocationProbe() {
  const loc = useLocation();
  return (
    <div data-testid="location" data-search={loc.search} data-hash={loc.hash}>
      {loc.pathname}
    </div>
  );
}

export function renderApp(path: string, opts: { routes: Record<string, Route>; token?: string; accountId?: string }) {
  if (opts.token) localStorage.setItem('ik.token', opts.token);
  if (opts.accountId) localStorage.setItem('ik.account', opts.accountId);
  const api = fakeApi(opts.routes);
  const qc = makeQueryClient();
  qc.setDefaultOptions({ queries: { ...qc.getDefaultOptions().queries, retry: false } });
  const utils = render(
    <CacheProvider value={freshEmotionCache()}>
      <MemoryRouter initialEntries={[path]}>
        <App fetchImpl={api.fetchImpl} queryClient={qc} />
        <LocationProbe />
      </MemoryRouter>
    </CacheProvider>,
  );
  return { ...utils, api };
}
