/**
 * Şubelerin kasa özeti kartı. Yöneticinin ana sayfası da bunu gösterir; bu yüzden kasa ekranının
 * parçalarını (sözlük, ekran klavyesi) içeri almaz: `design/acilisYuku.test.ts` denetler.
 */
import { Alert, Box, Button, Card, Chip, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { MixedCurrencyNotice } from '../../../components/MixedCurrencyNotice';
import { t as translate } from '../../../i18n';
import { fmtDate, fmtMoney, fmtPct } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { OpenList, wrap } from './OpenList';
import { localTime, type Pulse } from './types';

export const DRAWERS_PATH = '/pos-admin/drawers';
export function usePulse(branchId?: string) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: ['pos-kasa',accountId,branchId], enabled: !!accountId, refetchInterval: 60000,
    queryFn: () => api.get<Pulse[]>(DRAWERS_PATH + (branchId ? '?branchId=' + branchId : '')) });
}

export function PulseCard({ item }: { item: Pulse }) {
  const [show, setShow] = useState(false);
  const openCurrency = item.openCurrency ?? item.currency ?? '';
  const mixed = item.currency === null || (item.currencies?.length ?? 0) > 1;
  return <Card variant="outlined" sx={{ p: 2 }}>
    <Stack spacing={1}>
      <Box sx={wrap}>
        <Typography variant="h6"><bdi>{item.name}</bdi> · <bdi>{fmtDate(item.day)}</bdi></Typography>
        {item.openTables != null && <Chip label={translate('{n} açık masa', { n: item.openTables })}/>}
        <Button onClick={() => setShow(!show)}>{translate('{n} açık adisyon', { n: item.open.length })} · {fmtMoney(item.total, openCurrency)} ›</Button>
        <Chip label={translate('Ödenmemiş') + ' ' + fmtMoney(item.unpaid, openCurrency)}/>
        {item.open.length > 0 && <span>{translate('En uzun açık')} · <bdi>{item.open[0].name}</bdi> · <bdi>{localTime(item.open[0].openedAt,item.timezone)}</bdi></span>}
        <Button href={'/panel/satis-ekrani/kasa?sube=' + item.branchId}>{translate('Kasa özeti')}</Button>
      </Box>
      {(show || !item.open.length) && <OpenList rows={item.open} currency={openCurrency} t={tr => translate(tr)}/>}
      {item.alerts.includes('POS_TILL_OPEN') && <Alert severity="warning">
        {item.tills?.some(till => till.overdue) ? translate('Kasa önceki iş gününden açık kaldı.') : translate('Kasa açık kalma süresini aştı.')}
        {item.tills?.filter(till => till.open).map(till => <div key={till.id}>{till.name} · {till.cashier}</div>)}
      </Alert>}
      {item.alerts.includes('POS_TILL_CASH') && <Alert severity="warning">
        {translate('Kasada nakit birikti. Parayı bankaya ya da merkeze gönderip çıkışını yazın.')}
        {item.tillCash && <div>{translate('Kasada {tutar} · sınır {sinir} · fazla {fazla}', { tutar: fmtMoney(item.tillCash.cash, openCurrency), sinir: fmtMoney(item.tillCash.limit, openCurrency), fazla: fmtMoney(item.tillCash.excess, openCurrency) })}</div>}
      </Alert>}
      {item.alerts.includes('POS_LONG_OPEN') && <Alert severity="warning">{translate('{n} dakikayı aşan açık adisyon var.', { n: item.staleMinutes })}</Alert>}
      {item.alerts.includes('POS_TREAT_RATE') && <Alert severity="warning">{translate('İkram oranı')} {fmtPct(item.ratio)} · {translate('Son dört hafta')} {fmtPct(item.past)}</Alert>}
      {item.alerts.includes('POS_NO_SALE') && <Alert severity="warning">{translate('Satışsız çekmece açılışı')} · {item.noSale}</Alert>}
      <Box sx={wrap}>
        {mixed ? <>
          <MixedCurrencyNotice compact currencies={item.currencies}/>
          {item.currencyTotals?.map(row => <Chip variant="outlined" key={row.currency} label={row.currency + ' · ' + fmtMoney(row.total, row.currency)}/>)}
        </> : item.channels.map(c => <Chip variant="outlined" key={c.name} label={c.name + (c.percent == null ? '' : ' · ' + fmtPct(c.percent)) + ' · ' + (c.total == null ? '–' : fmtMoney(c.total, item.currency ?? ''))}/>)}
        {item.untracked != null && <Chip label={translate('Takipsiz ürün') + ' · ' + item.untracked}/>}
        <Button href="/panel/stok/satis-dusumu">{translate('Reçetesiz satış · {n} ürün', { n: item.missing })}</Button>
        <Chip label={translate('Tutar uyuşmazlığı') + ' · ' + item.issues.length}/>
      </Box>
    </Stack>
  </Card>;
}

export function MissingRecipes({ branchId }: { branchId?: string }) {
  const q = usePulse(branchId);
  if (!q.data) return null;
  return <Button href="/panel/stok/satis-dusumu">{translate('Reçetesiz satış · {n} ürün', { n: q.data.reduce((a, r) => a + r.missing, 0) })}</Button>;
}

export function DrawerPulse({ branchId }: { branchId?: string }) {
  const q = usePulse(branchId);
  return <Stack spacing={1} sx={{ mb: 2 }}>
    {q.error && <ErrorAlert error={q.error} onRetry={() => q.refetch()}/>}
    {q.data?.map(p => <PulseCard key={p.branchId} item={p}/>)}
  </Stack>;
}
