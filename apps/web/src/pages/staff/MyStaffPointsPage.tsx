/**
 * Puanım (POS-5, /m/puanim): personel kendi puan cüzdanını görür — kalan
 * (biriken) puan, bugünkü günlük puan, puanla alınabilecek ürünler ve
 * yetmiyorsa "kaç puan eksik", son hareketler. Satış ekranında gösterilen
 * personel alımı QR'ı okutulunca onay ekranı (/m/puanim/onay/:token) açılır.
 */
import { Box, Button, Card, CardContent, Chip, LinearProgress, Stack, Typography } from '@mui/material';

import { Link } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { fmtDateTime } from '../../lib/format';
import { dailyLeft, type MyStaffPoints, spendable, STAFF_TX_TEXT, useMyStaffPoints } from '../../lib/posPayments';
import { StaffShell } from './StaffShell';
import { currentLocale, t, signMark } from '../../i18n';

const pts = (n: number) => t('{n} puan', { n: n.toLocaleString(currentLocale()) });

/** Hareket başlığı: alınan ürünler ya da hareket türü. */
function txTitle(h: MyStaffPoints['transactions'][number]): string {
  const items = Array.isArray(h.items) ? (h.items as { name?: string; quantity?: number }[]).filter((i) => i.name) : [];
  if (items.length) return items.map((i) => (i.quantity && i.quantity > 1 ? `${i.quantity} × ${i.name}` : i.name)).join(', ');
  return STAFF_TX_TEXT[h.kind] ? t(STAFF_TX_TEXT[h.kind]) : h.kind;
}

export function MyStaffPointsPage() {
  const my = useMyStaffPoints();
  const notSet = (my.error instanceof ApiError && (my.error.status === 404 || my.error.status === 403)) || (my.data && !my.data.business);
  return (
    <StaffShell title={t('Puanım')}>
      {my.isPending ? (
        <Loading />
      ) : notSet || !my.data ? (
        notSet ? (
          <EmptyState title={t('Personel puanı tanımlı değil')} text={t('İşletmeniz personel puanını açınca kalan puanınız ve puanla alabileceğiniz ürünler burada görünür.')} />
        ) : (
          <ErrorAlert error={my.error} />
        )
      ) : (
        <Body data={my.data} />
      )}
    </StaffShell>
  );
}

function Body({ data }: { data: MyStaffPoints }) {
  const left = dailyLeft(data);
  const total = spendable(data);
  const items = [...data.items].sort((a, b) => a.points - b.points);
  return (
    <Stack spacing={2}>
      <Button variant="contained" component={Link} to="/m/qr?alim=1">{t('Personel alımı QR’ını tara')}</Button>
      <Card>
        <CardContent>
          {data.business && (data.businesses?.length ?? 0) > 1 && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {data.business.name}
            </Typography>
          )}
          <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2, m: 0 }}>
            <Box>
              <Typography component="dt" variant="body2" color="text.secondary">
                {t('Kalan puan')}
              </Typography>
              <Typography component="dd" sx={{ m: 0, fontSize: 28, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {Math.max(0, data.balance).toLocaleString(currentLocale())}
              </Typography>
            </Box>
            <Box>
              <Typography component="dt" variant="body2" color="text.secondary">
                {t('Bugünkü günlük puan')}
              </Typography>
              <Typography component="dd" sx={{ m: 0, fontSize: 28, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {left.toLocaleString(currentLocale())}
                <Box component="span" sx={{ fontSize: 14, fontWeight: 400, color: 'text.secondary' }}>
                  {' '}
                  / {data.dailyPoints.toLocaleString(currentLocale())}
                </Box>
              </Typography>
            </Box>
          </Box>
          {data.dailyPoints > 0 && (
            <LinearProgress variant="determinate" value={Math.min(100, (left / data.dailyPoints) * 100)} aria-label={t('Bugün kalan günlük puan')} sx={{ mt: 1.5, height: 8, borderRadius: 4 }} />
          )}
          <Typography variant="body2" sx={{ mt: 1.5 }}>
            {t('Şu an harcayabileceğiniz:')}{' '}<b>{pts(total)}</b>.{' '}{t('Önce günlük puan harcanır; günlük puan ertesi güne geçmez.')}
          </Typography>
        </CardContent>
      </Card>

      <Box component="section" aria-labelledby="my-sp-items">
        <Typography id="my-sp-items" variant="h6" component="h2" sx={{ mb: 1 }}>
          {t('Puanla alabilecekleriniz')}
        </Typography>
        {items.length === 0 ? (
          <EmptyState title={t('Puanla alınabilen ürün yok')} text={t('Yöneticiniz ürünlere personel puanı tanımlayınca burada görünür.')} />
        ) : (
          <Stack component="ul" spacing={1} sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={t('Puanla alınabilen ürünler')}>
            {items.map((i) => {
              const drink = i.menuItemId === data.drinkItemId;
              const missing = drink && !data.drinkUsed ? 0 : i.missing ?? Math.max(0, i.points - total);
              return (
                <Card component="li" key={i.menuItemId} variant="outlined" aria-label={i.name}>
                  <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography fontWeight={600}>{i.name}</Typography>
                        {i.categoryName && (
                          <Typography variant="body2" color="text.secondary">
                            {i.categoryName}
                          </Typography>
                        )}
                      </Box>
                      <Stack alignItems="flex-end" spacing={0.5} sx={{ flexShrink: 0 }}>
                        <Typography fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                          {drink && !data.drinkUsed ? (data.freeItemLeft && data.freeItemLeft > 1 ? t('Bugün {n} adet ücretsiz', { n: data.freeItemLeft }) : t('Bugün bir adet ücretsiz')) : pts(i.points)}
                          {drink && data.drinkUsed && t(' · Günlük hak kullanıldı')}
                        </Typography>
                        {missing > 0 ? <Chip size="small" color="warning" variant="outlined" label={t('{n} puan eksik', { n: missing.toLocaleString(currentLocale()) })} /> : <Chip size="small" color="success" variant="outlined" label={t('Alabilirsiniz')} />}
                      </Stack>
                    </Stack>
                  </CardContent>
                </Card>
              );
            })}
          </Stack>
        )}
      </Box>

      <Box component="section" aria-labelledby="my-sp-history">
        <Typography id="my-sp-history" variant="h6" component="h2" sx={{ mb: 1 }}>
          {t('Son hareketler')}
        </Typography>
        {data.transactions.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {t('Henüz puan hareketi yok.')}
          </Typography>
        ) : (
          <Stack component="ul" spacing={0.75} sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={t('Son puan hareketleri')}>
            {data.transactions.map((h) => (
              <Stack component="li" key={h.id} direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.75, borderBottom: '1px solid', borderColor: 'divider' }}>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={600}>
                    {txTitle(h)}
                    {h.reversed && t(' (geri alındı)')}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ fontSize: 12 }}>
                    {[fmtDateTime(h.createdAt), h.ticketNumber ? t('Adisyon #{no}', { no: h.ticketNumber }) : null, h.note, h.byName].filter(Boolean).join(' · ')}
                  </Typography>
                </Box>
                <Typography variant="body2" fontWeight={600} color={h.points < 0 ? 'error.main' : 'success.main'} sx={{ fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                  {h.points > 0 ? signMark('+') : ''}
                  {h.points.toLocaleString(currentLocale())}
                </Typography>
              </Stack>
            ))}
          </Stack>
        )}
      </Box>
    </Stack>
  );
}
