import { CacheProvider } from '@emotion/react';
import { render } from '@testing-library/react';
import { MemoryRouter, type MemoryRouterProps, useLocation, useNavigate } from 'react-router-dom';

import { App, makeQueryClient } from '../App';
import { freshEmotionCache } from './emotion';
import { fakeApi, Route } from './fakeApi';

function LocationProbe() {
  const loc = useLocation();
  const navigate = useNavigate();
  return (
    <div data-testid="location" data-search={loc.search} data-hash={loc.hash} data-state={JSON.stringify(loc.state)} onClick={() => navigate(-1)}>
      {loc.pathname}
    </div>
  );
}

/** `path` panel içi geçiş bilgisini de (`state`) taşıyabilir. */
type Entry = NonNullable<MemoryRouterProps['initialEntries']>[number];

export function renderApp(path: Entry, opts: { routes: Record<string, Route>; token?: string; accountId?: string }) {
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
  return { ...utils, api, queryClient: qc };
}
