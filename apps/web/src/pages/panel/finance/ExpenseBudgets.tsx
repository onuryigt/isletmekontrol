/**
 * Bu ayın gider bütçesi (docs/sozlesme/gider-butcesi.md): kalem başına harcanan, kalan ve bu gidişle
 * ay sonu. Şube seçiliyken bütün bütçeler ve giriş; birden çok şubede yalnız aşan ve aşacak kalemler.
 */
import { Alert, Box, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, InputAdornment, Stack, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { Meter } from '../../../components/ui';
import { dateFormat, t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { type BranchBudgets, type ExpenseBudget, kurusOf, tlInput, useExpenseBudgets } from '../../../lib/finance';
import { fmtMoney } from '../../../lib/format';
import { moneyUnit } from '../../../lib/printRender/money-unit';
import { useAccountMutation } from '../../../lib/queries';
import { MoneyField } from './common';
import { NUM } from './ledgerCommon';

const touch = { minHeight: 44 };
/** Açılmadan gösterilen kalem sayısı. */
const FIRST = 4;
const RANK = { OVER: 0, WILL: 1, OK: 2 } as const;

const monthName = (day: string) => dateFormat({ month: 'long' }).format(new Date(`${day}T12:00:00`));

function stateText(i: ExpenseBudget, currency: string): string {
  const money = (k: number) => fmtMoney(k, currency);
  if (i.state === 'OVER') return t('Bütçe {tutar} aşıldı.', { tutar: money(-i.left!) });
  const left = t('Kalan {tutar}.', { tutar: money(i.left!) });
  if (i.state !== 'WILL') return left;
  return `${left} ${
    i.sure
      ? t('Günü gelecek sabit ödemelerle {tutar} olur, bütçe yetmez.', { tutar: money(i.spent + i.planned) })
      : t('Önceki aylar gibi giderse ay sonunda yaklaşık {tutar} olur.', { tutar: money(i.expected) })
  }`;
}

function Line({ i, currency, branch }: { i: ExpenseBudget; currency: string; branch?: string }) {
  const money = (k: number) => fmtMoney(k, currency);
  return (
    <Box component="li" sx={{ py: 1 }}>
      <Stack direction="row" justifyContent="space-between" useFlexGap flexWrap="wrap" sx={{ columnGap: 2 }}>
        <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>
          {branch && <><bdi>{branch}</bdi>{' · '}</>}
          <bdi>{i.name}</bdi>
        </Typography>
        <Typography variant="body2" sx={NUM}>{t('{harcanan} harcandı · bütçe {butce}', { harcanan: money(i.spent), butce: money(i.amount!) })}</Typography>
      </Stack>
      <Meter value={i.spent} max={i.amount!} label={t('{kalem}: bütçenin harcanan kısmı', { kalem: i.name })} height={6} />
      <Typography variant="body2" color={i.state === 'OVER' ? 'error' : i.state === 'WILL' ? 'text.primary' : 'text.secondary'}>{stateText(i, currency)}</Typography>
    </Box>
  );
}

function BudgetDialog({ b, onClose }: { b: BranchBudgets; onClose(): void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(b.items.map((i) => [i.categoryId, tlInput(i.amount)])));
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, items: { categoryId: string; amount: number | null }[]) => api.put('/finance/expense-budgets', { branchId: b.branchId, items }), ['finance-expense-budgets']);
  const fillable = b.items.filter((i) => i.usual && !values[i.categoryId]?.trim());
  const submit = () => {
    if (save.isPending) return;
    const items: { categoryId: string; amount: number | null }[] = [];
    for (const i of b.items) {
      const text = values[i.categoryId]?.trim() ?? '';
      const amount = text ? kurusOf(text) : null;
      if (text && !amount) return setError(t('{kalem} için geçerli bir tutar yazın ya da boş bırakın.', { kalem: i.name }));
      if (amount !== i.amount) items.push({ categoryId: i.categoryId, amount });
    }
    setError(null);
    if (!items.length) return onClose();
    save.mutate(items, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Aylık gider bütçesi: {sube}', { sube: b.branchName })}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary">
          {t('Yazdığınız tutar bu aydan başlar ve değiştirene kadar her ay geçerlidir. Boş kalan kalem izlenmez.')}
        </Typography>
        {fillable.length > 0 && (
          <Button sx={{ ...touch, mt: 1, ml: -1 }} disabled={save.isPending} onClick={() => setValues({ ...values, ...Object.fromEntries(fillable.map((i) => [i.categoryId, tlInput(Math.ceil(i.usual! / 100) * 100)])) })}>
            {t('Boşlara alışılan tutarı yaz')}
          </Button>
        )}
        <Stack spacing={2} sx={{ mt: 2 }}>
          {b.items.map((i) => (
            <MoneyField
              key={i.categoryId}
              label={i.name}
              value={values[i.categoryId] ?? ''}
              onChange={(v) => setValues((x) => ({ ...x, [i.categoryId]: v }))}
              disabled={save.isPending}
              helperText={i.usual ? t('Önceki aylarda çoğunlukla {tutar}.', { tutar: fmtMoney(i.usual, b.currency) }) : undefined}
              slotProps={b.currency === 'TRY' ? undefined : { input: { startAdornment: <InputAdornment position="start">{moneyUnit(b.currency)}</InputAdornment> } }}
              fullWidth
            />
          ))}
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending} sx={touch}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending} sx={touch}>{t('Kaydet')}</Button>
      </DialogActions>
    </Dialog>
  );
}

export function ExpenseBudgets({ branchId }: { branchId: string }) {
  const query = useExpenseBudgets(branchId);
  const [editing, setEditing] = useState(false);
  const [all, setAll] = useState(false);
  if (query.error && !isOldServer(query.error)) return <ErrorAlert error={query.error} />;
  const branches = query.data?.branches;
  if (!branches?.length) return null;
  const one = branches.length === 1 ? branches[0] : null;
  const rows = branches
    .flatMap((b) => b.items.filter((i) => i.state && (one || i.state !== 'OK')).map((i) => ({ b, i })))
    .sort((x, y) => RANK[x.i.state!] - RANK[y.i.state!]);
  if (!rows.length && !one?.canManage) return null;
  const first = one ?? branches[0];
  const shown = all ? rows : rows.slice(0, FIRST);
  return (
    <Card component="section" aria-label={t('Bu ayın gider bütçesi')} sx={{ p: 2, mb: 2 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" useFlexGap flexWrap="wrap" sx={{ columnGap: 2 }}>
        <Typography variant="subtitle1" component="h2">{one ? t('Gider bütçesi: {ay}', { ay: monthName(first.month) }) : t('Bütçesini aşan ya da aşacak giderler: {ay}', { ay: monthName(first.month) })}</Typography>
        {one?.canManage && <Button sx={{ ...touch, mx: -1 }} onClick={() => setEditing(true)}>{rows.length ? t('Bütçeyi düzenle') : t('Bütçe koy')}</Button>}
      </Stack>
      {rows.length === 0 ? (
        <Typography variant="body2" color="text.secondary">{t('Kaleme aylık bütçe koyun; aşılacağı görülünce haber verelim.')}</Typography>
      ) : (
        <>
          {one && <Typography variant="body2" color="text.secondary">{one.daysLeft ? t('Ayın bitmesine {n} gün var.', { n: one.daysLeft }) : t('Ayın son günü.')}</Typography>}
          <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {shown.map(({ b, i }) => <Line key={`${b.branchId}${i.categoryId}`} i={i} currency={b.currency} branch={one ? undefined : b.branchName} />)}
          </Box>
          {rows.length > FIRST && <Button sx={{ ...touch, ml: -1 }} onClick={() => setAll(!all)}>{all ? t('Daha az göster') : t('Tümünü göster ({n})', { n: rows.length })}</Button>}
        </>
      )}
      {editing && one && <BudgetDialog b={one} onClose={() => setEditing(false)} />}
    </Card>
  );
}
