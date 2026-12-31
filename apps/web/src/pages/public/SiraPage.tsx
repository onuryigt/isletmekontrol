/** Kapıya asılan karekodun açtığı sayfa: misafir bekleme listesine kendisi girer, sırasını istek sayfasında izler (docs/sozlesme/rezervasyon.md bölüm 8). */
import { Alert, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { errorText, Loading } from '../../components/common';
import { t } from '../../i18n';
import { useSafePost } from '../../lib/safePost';
import { useSession } from '../../lib/session';
import { AuthShell } from '../auth/AuthShell';
import { BASE, placeOf, PUBLIC } from './rezervasyonOrtak';

interface Queue { businessName: string; branchName: string; phone: string | null; maxParty: number; waiting: number }

function JoinForm({ path, queue }: { path: string; queue: Queue }) {
  const { api } = useSession();
  const go = useNavigate();
  const [party, setParty] = useState(Math.min(2, queue.maxParty));
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const safe = useSafePost();
  const send = useMutation({
    mutationFn: () => safe.post<{ ref: string }>({ post: <T,>(p: string, b?: unknown) => api.post<T>(p, b, PUBLIC) } as Pick<typeof api, 'post'>, path, { partySize: party, name: name.trim(), phone: phone.trim() }),
    onSuccess: (r) => go(`/rezervasyon/istek/${encodeURIComponent(r.ref)}`, { replace: true }),
  });
  const uncertain = send.isError && safe.uncertain();
  const ready = name.trim().length > 1 && phone.replace(/\D/g, '').length >= 10;
  return (
    <Stack spacing={2} component="form" onSubmit={(e) => { e.preventDefault(); if (ready || uncertain) send.mutate(); }}>
      <Alert severity="info">{queue.waiting ? t('Şu an sırada {n} misafir var.', { n: queue.waiting }) : t('Şu an sırada bekleyen yok.')}</Alert>
      <TextField select label={t('Kaç kişi')} value={party} disabled={uncertain} onChange={(e) => setParty(Number(e.target.value))}>
        {Array.from({ length: queue.maxParty }, (_, i) => i + 1).map((n) => <MenuItem key={n} value={n}>{t('{n} kişi', { n })}</MenuItem>)}
      </TextField>
      <TextField label={t('Adınız soyadınız')} value={name} disabled={uncertain} onChange={(e) => setName(e.target.value)} autoComplete="name" required slotProps={{ htmlInput: { maxLength: 60 } }} />
      <TextField label={t('Cep telefonunuz')} type="tel" value={phone} disabled={uncertain} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" required slotProps={{ htmlInput: { maxLength: 20 } }} />
      <Typography variant="body2" color="text.secondary">{t('Adınız ve telefonunuz bu rezervasyon için {isletme} işletmesine iletilir. Silinmesini işletmeden isteyebilirsiniz.', { isletme: queue.businessName })}</Typography>
      {send.error && !uncertain && <Alert severity="error">{errorText(send.error)}</Alert>}
      {uncertain && <Alert severity="warning">{t('Yanıt gelmedi, istek ulaşmış olabilir. Yeniden gönderin; ikinci kayıt açılmaz.')}</Alert>}
      <Button type="submit" variant="contained" size="large" disabled={!(ready || uncertain) || send.isPending}>{uncertain ? t('Yeniden gönder') : t('Sıraya gir')}</Button>
    </Stack>
  );
}

export function SiraPage() {
  const { token = '' } = useParams();
  const { api } = useSession();
  const path = `${BASE}sira/${encodeURIComponent(token)}`;
  const q = useQuery({ queryKey: ['public-rezervasyon-sira', token], queryFn: () => api.get<Queue>(path, PUBLIC), retry: false });
  return (
    <AuthShell title={t('Bekleme listesi')} subtitle={q.data ? placeOf(q.data) : undefined} wide>
      {q.isPending && <Loading />}
      {q.error && <Alert severity="error">{errorText(q.error)}</Alert>}
      {q.data && <JoinForm path={path} queue={q.data} />}
    </AuthShell>
  );
}
