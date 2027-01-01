/** Misafir rezervasyon sayfasından yemeğini önceden seçer (docs/sozlesme/rezervasyon-on-siparis.md). Menü, QR menünün kendisidir. */
import { Alert, Button, Stack } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { errorText, Loading } from '../../components/common';
import { currentLanguage, t } from '../../i18n';
import { useSession } from '../../lib/session';
import { AuthShell } from '../auth/AuthShell';
import { GuestMenu, type Menu } from '../pos/delivery/MobileMenu';
import type { Client, Line } from '../pos/delivery/types';
import { BASE, PUBLIC } from './rezervasyonOrtak';

export function OnSiparisPage() {
  const { reference = '' } = useParams();
  const { api } = useSession();
  const cache = useQueryClient();
  const go = useNavigate();
  const path = `${BASE}istek/${encodeURIComponent(reference)}`;
  const back = `/rezervasyon/istek/${encodeURIComponent(reference)}`;
  const q = useQuery({ queryKey: ['public-rezervasyon-menu', reference], queryFn: () => api.get<{ menu: Menu; lines: Line[] }>(`${path}/menu`, PUBLIC), retry: false, gcTime: 0, refetchOnWindowFocus: false });
  const client = useMemo<Client>(() => ({
    get: () => Promise.reject(new Error('Salt okunur')),
    post: async <T,>(what: string, body: unknown) => {
      const lines = (body as { lines?: Line[] }).lines ?? [];
      if (what === '/quote') return api.post<T>(`${path}/on-siparis/hesap`, { lines }, PUBLIC);
      if (what !== '/order') return undefined as T;
      const saved = await api.post<T>(`${path}/on-siparis`, { lines }, PUBLIC);
      cache.setQueryData(['public-rezervasyon-istek', reference], saved);
      go(back, { replace: true });
      return saved;
    },
  }), [api, cache, go, path, back, reference]);
  if (!q.data) return (
    <AuthShell title={t('Yemeğinizi seçin')} wide>
      {q.error ? (
        <Stack spacing={2}>
          <Alert severity="error">{errorText(q.error)}</Alert>
          <Button component={Link} to={back}>{t('Rezervasyona dön')}</Button>
        </Stack>
      ) : <Loading />}
    </AuthShell>
  );
  return (
    <>
      <Button component={Link} to={back} sx={{ m: 1, minHeight: 44 }}>{t('Rezervasyona dön')}</Button>
      <GuestMenu menu={q.data.menu} api={client} preselect={{ lines: q.data.lines }} initialLanguage={currentLanguage()} />
    </>
  );
}
