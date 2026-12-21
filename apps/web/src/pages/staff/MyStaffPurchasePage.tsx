/**
 * Personel alımı onayı (POS-5, /m/puanim/onay/:token): satış ekranındaki
 * "Personel alımı" QR'ı okutulunca açılır. Gerekli ve mevcut puan,
 * yetmiyorsa kaç puan eksik olduğu gösterilir; "Onayla" puanı düşer ve
 * adisyondaki kalemler personel tüketimi olarak kapanır.
 */
import { Alert, Box, Button, Card, CardContent, Stack, Typography } from '@mui/material';
import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { ApiError } from '../../api/client';
import { ErrorAlert, Loading } from '../../components/common';
import { MY_STAFF_POINTS_INVALIDATE, useStaffPurchase } from '../../lib/posPayments';
import { useAccountMutation } from '../../lib/queries';
import { StaffShell } from './StaffShell';
import { currentLocale } from '../../i18n';

const pts = (n: number) => `${n.toLocaleString(currentLocale())} puan`;

export function MyStaffPurchasePage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const p = useStaffPurchase(token);
  const confirm = useAccountMutation((api) => api.post(`/me/staff-points/purchases/${encodeURIComponent(token)}/confirm`, {}), MY_STAFF_POINTS_INVALIDATE);
  const reject = useAccountMutation((api) => api.post('/me/staff-points/purchases/' + encodeURIComponent(token) + '/reject', {}), MY_STAFF_POINTS_INVALIDATE);
  const { refetch } = p;
  useEffect(() => {
    if (p.data?.status !== 'CONFIRMED') return;
    const timer = window.setInterval(() => void refetch(), 2000);
    return () => window.clearInterval(timer);
  }, [p.data?.status, refetch]);
  const gone = p.error instanceof ApiError && (p.error.status === 404 || p.error.status === 410);

  return (
    <StaffShell title="Puanla alım" back="/m/puanim">
      {p.isPending ? (
        <Loading />
      ) : gone ? (
        <Alert severity="warning">Bu alım bulunamadı ya da süresi doldu. Kasadan yeni bir QR isteyin.</Alert>
      ) : p.error || !p.data ? (
        <ErrorAlert error={p.error} />
      ) : (
        body()
      )}
    </StaffShell>
  );

  function body() {
    const d = p.data!;
    const available = d.wallet?.available ?? 0;
    const short = d.short ?? Math.max(0, d.required - available);
    const rejected = d.status === 'REJECTED' || reject.isSuccess;
    const done = d.status === 'CONFIRMED' || d.status === 'COMPLETED' || (d.status === 'PENDING' && confirm.isSuccess);
    const busy = confirm.isPending || reject.isPending;
    return (
      <Stack spacing={2}>
        <Card>
          <CardContent>
            <Typography variant="body2" color="text.secondary">
              {[d.branchName, d.ticketNumber ? `Adisyon #${d.ticketNumber}` : null].filter(Boolean).join(' · ')}
            </Typography>
            <Stack component="ul" spacing={0.5} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }} aria-label="Alınacak ürünler">
              {d.items.map((l, i) => (
                <Stack component="li" key={i} direction="row" justifyContent="space-between" spacing={1}>
                  <Typography>
                    {l.quantity > 1 ? `${l.quantity} × ` : ''}
                    {l.name}
                  </Typography>
                  <Typography sx={{ fontVariantNumeric: 'tabular-nums' }}>{pts(l.points)}</Typography>
                </Stack>
              ))}
            </Stack>
            {!!d.drinkSaving && <Alert severity="info">Günlük ücretsiz içecek hakkı · {pts(d.drinkSaving)} düşüldü.</Alert>}
            <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5, m: 0, mt: 2, pt: 1.5, borderTop: '1px solid', borderColor: 'divider' }}>
              <Box>
                <Typography component="dt" variant="body2" color="text.secondary">
                  Gerekli puan
                </Typography>
                <Typography component="dd" sx={{ m: 0, fontSize: 22, fontWeight: 700 }}>
                  {d.required.toLocaleString(currentLocale())}
                </Typography>
              </Box>
              <Box>
                <Typography component="dt" variant="body2" color="text.secondary">
                  Mevcut puanınız
                </Typography>
                <Typography component="dd" sx={{ m: 0, fontSize: 22, fontWeight: 700 }}>
                  {available.toLocaleString(currentLocale())}
                </Typography>
              </Box>
            </Box>
          </CardContent>
        </Card>
        {rejected ? <Alert severity="info">Alımı reddettiniz. Puan düşülmedi.</Alert> : d.status === 'COMPLETED' ? (
          <Alert severity="success" role="status">Ödeme tamamlandı. Kalan {pts(available)}.</Alert>
        ) : done ? (
          <Alert severity="success" role="status">
            Alım onaylandı. Kasadan ödeme sonucu bekleniyor.
          </Alert>
        ) : d.status === 'CANCELLED' || d.status === 'EXPIRED' ? (
          <Alert severity="warning">{d.status === 'EXPIRED' ? 'Bu alımın süresi doldu.' : 'Bu alım kasada iptal edildi.'} Kasadan yeni bir QR isteyin.</Alert>
        ) : short > 0 ? (
          <Alert severity="error" role="alert">
            Puanınız yetersiz: {pts(short)} eksik. Kasada başka bir ödeme yöntemi seçilmeli.
          </Alert>
        ) : null}
        <ErrorAlert error={confirm.error ?? reject.error} />
        {!done && !rejected && d.status === 'PENDING' && <Typography>Puanla öde · İşlem sonrası {pts(Math.max(0, available - d.required))}</Typography>}
        <Stack direction="row" spacing={1}>
          {done || rejected ? (
            <Button variant="contained" fullWidth onClick={() => navigate('/m/puanim')}>
              Puanıma dön
            </Button>
          ) : (
            <>
              <Button variant="outlined" disabled={busy || d.status !== 'PENDING'} fullWidth onClick={() => reject.mutate(undefined)}>Reddet</Button>
              <Button variant="outlined" fullWidth onClick={() => navigate('/m/puanim')}>
                Vazgeç
              </Button>
              <Button variant="contained" fullWidth disabled={short > 0 || d.status !== 'PENDING' || busy} onClick={() => confirm.mutate(undefined)}>
                Onayla
              </Button>
            </>
          )}
        </Stack>
      </Stack>
    );
  }
}
