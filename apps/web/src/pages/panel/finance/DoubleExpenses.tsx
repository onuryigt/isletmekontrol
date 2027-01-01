/**
 * İki kez yazılmış olabilecek giderler (docs/sozlesme/cift-gider.md): aynı tutarın iki kaydı yan yana, fazlasını
 * silme ya da "ikisi de doğru" deme. Söylenecek bir şey yoksa ya da sunucu eskiyse görünmez.
 */
import { Box, Button, Card, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { type DoubleExpense, FINANCE_INVALIDATE, useDoubleExpenses } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { invoicePath } from '../../../lib/ledger';
import { useAccountMutation } from '../../../lib/queries';
import { NUM } from './ledgerCommon';

const touch = { minHeight: 44 };
/** İlk bakışta gösterilen çift sayısı. */
const FIRST = 3;
type Entry = DoubleExpense['expenses'][number];
const keyOf = (d: DoubleExpense) => d.expenses.map((e) => e.id).join('|');

function EntryBox({ e, amount, busy, onRemove }: { e: Entry; amount: string; busy: boolean; onRemove(): void }) {
  const detail = [e.supplierName, e.description].filter(Boolean).join(' · ');
  const what = `${fmtDate(e.day)}, ${e.sourceLabel}, ${amount}`;
  return (
    <Box sx={{ flex: '1 1 240px', minWidth: 0, border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5, overflowWrap: 'anywhere' }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{fmtDate(e.day)} · {e.sourceLabel}</Typography>
      <Typography variant="body2"><bdi>{e.categoryName}</bdi></Typography>
      {detail && <Typography variant="body2" color="text.secondary"><bdi>{detail}</bdi></Typography>}
      <Typography variant="body2" color="text.secondary">{t('Yazan: {ad}, {gun}', { ad: e.createdByName, gun: fmtDate(e.createdAt) })}</Typography>
      {e.canRemove ? (
        <Button color="error" disabled={busy} onClick={onRemove} sx={{ ...touch, ml: -1 }} aria-label={t('Bunu sil: {gider}', { gider: what })}>{t('Bunu sil')}</Button>
      ) : e.invoiceId ? (
        <Button component={RouterLink} to={invoicePath(e.invoiceId)} sx={{ ...touch, ml: -1 }} aria-label={t('Faturayı aç: {gider}', { gider: what })}>{t('Faturayı aç')}</Button>
      ) : null}
    </Box>
  );
}

export function DoubleExpenses({ branchId }: { branchId: string }) {
  const id = useId();
  const list = useDoubleExpenses(branchId);
  const [all, setAll] = useState(false);
  const [removing, setRemoving] = useState<{ d: DoubleExpense; e: Entry } | null>(null);
  const remove = useAccountMutation((api, v: { id: string; keeps: string }) => api.delete(`/finance/expenses/${v.id}?keeps=${v.keeps}`), FINANCE_INVALIDATE);
  const keep = useAccountMutation((api, ids: string[]) => api.post('/finance/expenses/doubles/keep', { ids }), ['finance-double-expenses']);
  if (list.error) return isOldServer(list.error) ? null : <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />;
  const items = list.data?.items ?? [];
  if (!items.length) return null;
  const many = new Set(items.map((d) => d.branchId)).size > 1;
  const busy = remove.isPending || keep.isPending;
  return (
    <Card component="section" aria-labelledby={id} sx={{ p: 2, mb: 2 }}>
      <Typography id={id} variant="subtitle1" component="h2">{t('İki kez yazılmış olabilecek gider: {n}', { n: items.length })}</Typography>
      <Typography variant="body2" color="text.secondary">{t('Aynı tutar birbirine yakın günlerde iki kez yazılmış. Aynı ödemeyse birini silin; değilse “İkisi de doğru” deyin, yeniden sorulmaz.')}</Typography>
      <ErrorAlert error={keep.error} />
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {(all ? items : items.slice(0, FIRST)).map((d) => {
          const amount = fmtMoney(d.amount, d.currency);
          return (
            <Box component="li" key={keyOf(d)} sx={{ py: 1.5, borderTop: 1, borderColor: 'divider' }}>
              <Stack direction="row" alignItems="center" justifyContent="space-between" useFlexGap flexWrap="wrap" sx={{ columnGap: 2, mb: 1 }}>
                <Typography sx={{ fontWeight: 600, ...NUM }}>
                  {amount}
                  {many && <Typography component="span" variant="body2" color="text.secondary"> · <bdi>{d.branchName}</bdi></Typography>}
                </Typography>
                {d.canManage && (
                  <Button disabled={busy} sx={{ ...touch, mx: -1 }} aria-label={t('İkisi de doğru: {tutar}', { tutar: amount })} onClick={() => keep.mutate(d.expenses.map((e) => e.id), { onError: () => void list.refetch() })}>{t('İkisi de doğru')}</Button>
                )}
              </Stack>
              <Stack direction="row" useFlexGap flexWrap="wrap" sx={{ gap: 1 }}>
                {d.expenses.map((e) => <EntryBox key={e.id} e={e} amount={amount} busy={busy} onRemove={() => { remove.reset(); setRemoving({ d, e }); }} />)}
              </Stack>
            </Box>
          );
        })}
      </Box>
      {items.length > FIRST && <Button onClick={() => setAll(!all)} sx={{ ...touch, ml: -1 }}>{all ? t('Daha az göster') : t('Tümünü göster ({n})', { n: items.length })}</Button>}
      <ConfirmDialog
        open={!!removing}
        title={t('Gideri sil')}
        text={removing ? t('{gun} günlü, {tutar} tutarındaki gider silinsin mi? Öteki kayıt kalır.', { gun: fmtDate(removing.e.day), tutar: fmtMoney(removing.d.amount, removing.d.currency) }) : ''}
        confirmLabel={t('Sil')}
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate({ id: removing.e.id, keeps: removing.d.expenses.find((x) => x.id !== removing.e.id)!.id }, { onSuccess: () => setRemoving(null), onError: () => void list.refetch() })}
      />
    </Card>
  );
}
