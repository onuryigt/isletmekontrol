/**
 * Bu kez yüksek gelen faturalar (docs/sozlesme/yuksek-fatura.md): ayda bir yazılan giderin olağanı, öncekileri ve
 * geçen yılı; "Baktım, doğru" ya da düzeltme. Söylenecek bir şey yoksa ya da sunucu eskiyse görünmez.
 */
import { Alert, Box, Button, Card, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { type BillJump, type Expense, financeQs, useBillJumps } from '../../../lib/finance';
import { fmtDate, fmtMoney, fmtPct } from '../../../lib/format';
import { invoicePath } from '../../../lib/ledger';
import { useAccountMutation } from '../../../lib/queries';
import { NUM } from './ledgerCommon';

const touch = { minHeight: 44 };
/** İlk bakışta gösterilen fatura ve önceki kayıt sayısı. */
const FIRST = 3;
const PREVIOUS = 4;

function reasonOf(j: BillJump): string {
  if (j.reason === 'ZERO') return t('Tutara fazladan sıfır yazılmış olabilir.');
  if (j.reason === 'LONG') return t('Önceki kayıttan bu yana {n} gün geçmiş; iki dönem birden gelmiş ya da arada biri yazılmamış olabilir.', { n: j.gapDays });
  if (j.lastYear) return t('Geçen yıl bu zamanlarda {tutar} idi; artışı mevsim tek başına açıklamıyor.', { tutar: fmtMoney(j.lastYear.amount, j.currency) });
  return t('Geçen yılın kaydı yok; artış mevsimden de olabilir.');
}

export function BillJumps({ branchId, onEdit }: { branchId: string; onEdit(expense: Expense): void }) {
  const id = useId();
  const list = useBillJumps(branchId);
  const [all, setAll] = useState(false);
  const [gone, setGone] = useState(false);
  const check = useAccountMutation((api, j: BillJump) => api.post('/finance/expenses/jumps/ok', { id: j.id, amount: j.amount }), ['finance-bill-jumps']);
  // Düzenleme penceresi giderin tamamını ister; o günün listesinden okunur.
  const open = useAccountMutation((api, j: BillJump) => api.get<{ items: Expense[] }>(`/finance/expenses${financeQs({ from: j.day, to: j.day, branchId: j.branchId, categoryId: j.categoryId })}`), []);
  if (list.error) return isOldServer(list.error) ? null : <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />;
  const items = list.data?.items ?? [];
  if (!items.length) return null;
  const many = new Set(items.map((j) => j.branchId)).size > 1;
  const busy = check.isPending || open.isPending;
  const edit = (j: BillJump) => {
    setGone(false);
    open.mutate(j, {
      onSuccess: (r) => {
        const e = r.items.find((x) => x.id === j.id);
        if (e) return onEdit(e);
        setGone(true);
        void list.refetch();
      },
    });
  };
  return (
    <Card component="section" aria-labelledby={id} sx={{ p: 2, mb: 2 }}>
      <Typography id={id} variant="subtitle1" component="h2">{t('Bu kez yüksek gelen fatura: {n}', { n: items.length })}</Typography>
      <Typography variant="body2" color="text.secondary">{t('Ayda bir yazılan gider, kendi olağanından belirgin yüksek. Doğruysa “Baktım, doğru” deyin, yeniden sorulmaz.')}</Typography>
      <ErrorAlert error={check.error ?? open.error} />
      {gone && <Alert severity="warning" sx={{ mt: 1 }}>{t('Bu gider değişmiş ya da silinmiş. Liste yenilendi.')}</Alert>}
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {(all ? items : items.slice(0, FIRST)).map((j) => {
          const amount = fmtMoney(j.amount, j.currency);
          const name = j.supplierName || j.description;
          const what = `${[j.categoryName, name].filter(Boolean).join(', ')}, ${amount}`;
          return (
            <Box component="li" key={j.id} sx={{ py: 1.5, borderTop: 1, borderColor: 'divider', overflowWrap: 'anywhere' }}>
              <Stack direction="row" alignItems="baseline" justifyContent="space-between" useFlexGap flexWrap="wrap" sx={{ columnGap: 2 }}>
                <Typography sx={{ fontWeight: 600, minWidth: 0 }}>
                  <bdi>{j.categoryName}</bdi>
                  {name && <> · <bdi>{name}</bdi></>}
                </Typography>
                <Typography sx={{ fontWeight: 600, ...NUM }}>{amount}</Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary">
                {fmtDate(j.day)}
                {many && <> · <bdi>{j.branchName}</bdi></>}
                {' · '}{t('Yazan: {ad}', { ad: j.createdByName })}
              </Typography>
              <Typography variant="body2" sx={{ mt: 0.5 }}>{t('Olağanı {tutar}; bu kez {fark} fazla ({oran}).', { tutar: fmtMoney(j.usual, j.currency), fark: fmtMoney(j.amount - j.usual, j.currency), oran: fmtPct(((j.amount - j.usual) / j.usual) * 100) })}</Typography>
              <Typography variant="body2">{reasonOf(j)}</Typography>
              <Stack direction="row" useFlexGap flexWrap="wrap" sx={{ columnGap: 2, mt: 0.5 }} aria-label={t('Önceki kayıtlar')} role="list">
                {j.previous.slice(0, PREVIOUS).map((p, i) => (
                  <Typography key={`${p.day}-${i}`} role="listitem" variant="body2" color="text.secondary" sx={NUM}>{fmtDate(p.day)}: {fmtMoney(p.amount, j.currency)}</Typography>
                ))}
              </Stack>
              <Stack direction="row" useFlexGap flexWrap="wrap" sx={{ gap: 1, ml: -1, mt: 0.5 }}>
                {j.canManage && <Button disabled={busy} sx={touch} aria-label={t('Baktım, doğru: {gider}', { gider: what })} onClick={() => { setGone(false); check.mutate(j, { onError: () => void list.refetch() }); }}>{t('Baktım, doğru')}</Button>}
                {j.canEdit ? (
                  <Button disabled={busy} sx={touch} aria-label={t('Düzelt: {gider}', { gider: what })} onClick={() => edit(j)}>{t('Düzelt')}</Button>
                ) : j.invoiceId ? (
                  <Button component={RouterLink} to={invoicePath(j.invoiceId)} sx={touch} aria-label={t('Faturayı aç: {gider}', { gider: what })}>{t('Faturayı aç')}</Button>
                ) : null}
              </Stack>
            </Box>
          );
        })}
      </Box>
      {items.length > FIRST && <Button onClick={() => setAll(!all)} sx={{ ...touch, ml: -1 }}>{all ? t('Daha az göster') : t('Tümünü göster ({n})', { n: items.length })}</Button>}
    </Card>
  );
}
