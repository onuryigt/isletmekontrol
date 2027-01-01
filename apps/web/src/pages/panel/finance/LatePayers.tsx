/**
 * Bu kez geç kalan müşteriler: açık faturası, firmanın kendi ödeme alışkanlığını
 * belirgin aşanlar; aranacak kişi, numarası ve varsa verdiği söz
 * (docs/sozlesme/gec-kalan-musteri.md). Söylenecek bir şey yoksa ya da sunucu eskiyse görünmez.
 */
import { Button, Card, Link, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { t } from '../../../i18n';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { invoicePath, type LatePayer, partyPath, useLatePayers } from '../../../lib/ledger';
import { NUM } from './ledgerCommon';

/** İlk bakışta gösterilen satır sayısı. */
const FIRST = 3;
const touch = { minHeight: 44 };

function Row({ p }: { p: LatePayer }) {
  return (
    <Stack component="li" direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'stretch', sm: 'center' }} justifyContent="space-between" sx={{ py: 1, borderTop: 1, borderColor: 'divider', columnGap: 2 }}>
      <Stack sx={{ minWidth: 0 }}>
        <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" sx={{ columnGap: 1 }}>
          <Link component={RouterLink} to={partyPath(p.id)} sx={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', minHeight: 44, overflowWrap: 'anywhere' }}>
            <bdi>{p.name}</bdi>
          </Link>
          <Typography component="span" fontWeight={600} sx={NUM}>{fmtMoney(p.amount)}</Typography>
        </Stack>
        <Typography variant="body2">
          {t('Genelde {n} günde öder; {gun} faturası {acik} gündür açık.', { n: p.usualDays, gun: fmtDate(p.oldest.day), acik: p.oldest.daysOpen })}
        </Typography>
        {p.count > 1 && <Typography variant="body2" color="text.secondary">{t('Böyle {n} faturası var.', { n: p.count })}</Typography>}
        {p.promise && <Typography variant="body2" color="text.secondary">{t('{gun} için {tutar} ödeme sözü verdi.', { gun: fmtDate(p.promise.day), tutar: fmtMoney(p.promise.amount) })}</Typography>}
      </Stack>
      <Stack direction="row" useFlexGap flexWrap="wrap" sx={{ flexShrink: 0 }}>
        {p.phone && (
          <Button href={`tel:${p.phone.replace(/[^\d+]/g, '')}`} sx={touch} aria-label={t('{kisi} kişisini ara', { kisi: p.contactName ?? p.name })}>
            {t('Telefonla ara')}
          </Button>
        )}
        <Button component={RouterLink} to={invoicePath(p.oldest.id)} sx={touch} aria-label={t('{ad}: en eski açık faturayı aç', { ad: p.name })}>
          {t('Faturayı aç')}
        </Button>
        {!p.promise && p.canManage && (
          <Button component={RouterLink} to={partyPath(p.id, 'sozler')} sx={touch} aria-label={t('{ad}: ödeme sözleri', { ad: p.name })}>
            {t('Söz yaz')}
          </Button>
        )}
      </Stack>
    </Stack>
  );
}

export function LatePayers({ businessId }: { businessId: string }) {
  const d = useLatePayers(businessId).data;
  const [all, setAll] = useState(false);
  if (!d?.items?.length) return null;
  return (
    <Card component="section" aria-label={t('Bu kez geç kalan müşteriler')} sx={{ p: 2, mb: 2 }}>
      <Typography variant="subtitle1" component="h2">{t('Bu kez geç kalan {n} müşteri', { n: d.items.length })}</Typography>
      <Typography variant="body2" color="text.secondary">
        {t('Vadeye değil, firmanın kendi ödeme alışkanlığına bakılır. Bekleyen toplam {tutar}.', { tutar: fmtMoney(d.total) })}
      </Typography>
      <Stack component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {(all ? d.items : d.items.slice(0, FIRST)).map((p) => <Row key={p.id} p={p} />)}
      </Stack>
      {d.items.length > FIRST && (
        <Button onClick={() => setAll(!all)} sx={touch}>{all ? t('Daha az göster') : t('Tümünü göster ({n})', { n: d.items.length })}</Button>
      )}
    </Card>
  );
}
