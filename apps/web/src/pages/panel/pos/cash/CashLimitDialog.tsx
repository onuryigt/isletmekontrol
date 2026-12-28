/** İşletmenin ya da bir şubenin nakit sınırı. Yalnız değişen alan gönderilir. */
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField } from '@mui/material';
import { type FormEvent, useState } from 'react';

import { ErrorAlert } from '../../../../components/common';
import { t } from '../../../../i18n';
import { CASH_LIMIT_MAX, type CashLimitsBody, type CashLimitsView, type OwnLimits } from '../../../../lib/cashLimits';
import { kurusOf } from '../../../../lib/finance';
import { fmtMoney } from '../../../../lib/format';
import { useAccountMutation } from '../../../../lib/queries';
import { MoneyField } from '../../finance/common';

type Rule = 'INHERIT' | 'OFF' | 'WARN' | 'BLOCK';
type Till = 'INHERIT' | 'OFF' | 'ON';
const text = (kurus: number | null | undefined) => (kurus ? String(kurus / 100).replace('.', ',') : '');

export function CashLimitDialog({ businessId, branch, own, onClose }: { businessId: string; branch?: { id: string; name: string }; own: OwnLimits | null; onClose(): void }) {
  // İşletme satırında "boş" zaten kapalı demektir; şubede işletmenin sınırı geçer.
  const empty = branch ? 'INHERIT' : 'OFF';
  const [first] = useState(() => ({
    rule: (own?.single?.mode ?? empty) as Rule,
    limit: text(own?.single?.limit),
    till: (own?.tillLimit == null ? empty : own.tillLimit === 0 ? 'OFF' : 'ON') as Till,
    tillLimit: text(own?.tillLimit),
  }));
  const [rule, setRule] = useState(first.rule);
  const [limit, setLimit] = useState(first.limit);
  const [till, setTill] = useState(first.till);
  const [tillLimit, setTillLimit] = useState(first.tillLimit);
  const save = useAccountMutation<CashLimitsBody, CashLimitsView>((api, body) => api.put('/pos-admin/cash-limits', body), ['cash-limits', 'pos-kasa', 'attention']);

  const needs = rule === 'WARN' || rule === 'BLOCK';
  const valid = (v: string) => {
    const k = kurusOf(v);
    return k !== null && k >= 1 && k <= CASH_LIMIT_MAX;
  };
  const problem = (v: string) => (v.trim() && !valid(v) ? t('0,01 ile {en} arasında bir tutar yazın.', { en: fmtMoney(CASH_LIMIT_MAX) }) : undefined);
  const ruleChanged = rule !== first.rule || (needs && kurusOf(limit) !== kurusOf(first.limit));
  const tillChanged = till !== first.till || (till === 'ON' && kurusOf(tillLimit) !== kurusOf(first.tillLimit));
  const ready = (ruleChanged || tillChanged) && (!needs || valid(limit)) && (till !== 'ON' || valid(tillLimit));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready || save.isPending) return;
    save.mutate(
      {
        businessId,
        ...(branch && { branchId: branch.id }),
        ...(ruleChanged && { single: rule === 'INHERIT' ? null : { mode: rule, limit: needs ? kurusOf(limit) : null } }),
        ...(tillChanged && { tillLimit: till === 'INHERIT' ? null : till === 'OFF' ? 0 : kurusOf(tillLimit) }),
      },
      { onSuccess: onClose },
    );
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="nakit-siniri-baslik">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="nakit-siniri-baslik">{branch ? t('{ad}: nakit sınırı', { ad: branch.name }) : t('İşletme geneli nakit sınırı')}</DialogTitle>
        <DialogContent inert={save.isPending}>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              select
              label={t('Tek işlemde alınan nakit')}
              value={rule}
              onChange={(e) => setRule(e.target.value as Rule)}
              helperText={
                rule === 'WARN'
                  ? t('Nakit yine alınır, aşan işlem listede işaretlenir.')
                  : rule === 'BLOCK'
                    ? t('Sınırın üstünde nakit alınmaz. Bağlantı yokken alınan nakit reddedilmez, listede işaretlenir.')
                    : undefined
              }
            >
              {branch && <MenuItem value="INHERIT">{t('İşletmenin sınırını kullan')}</MenuItem>}
              <MenuItem value="OFF">{t('Sınır yok')}</MenuItem>
              <MenuItem value="WARN">{t('Aşılınca uyar')}</MenuItem>
              <MenuItem value="BLOCK">{t('Aşılmasını engelle')}</MenuItem>
            </TextField>
            {needs && <MoneyField label={t('Tek işlem sınırı')} value={limit} onChange={setLimit} required error={!!problem(limit)} helperText={problem(limit) ?? t('Adisyondaki bütün nakit ödemeler toplanır; bölmek sınırı değiştirmez.')} />}
            <TextField select label={t('Kasada biriken nakit')} value={till} onChange={(e) => setTill(e.target.value as Till)}>
              {branch && <MenuItem value="INHERIT">{t('İşletmenin sınırını kullan')}</MenuItem>}
              <MenuItem value="OFF">{t('Sınır yok')}</MenuItem>
              <MenuItem value="ON">{t('Aşılınca uyar')}</MenuItem>
            </TextField>
            {till === 'ON' && <MoneyField label={t('Kasa sınırı')} value={tillLimit} onChange={setTillLimit} required error={!!problem(tillLimit)} helperText={problem(tillLimit) ?? t('Kasadaki nakit bunu aşınca panelde ve bildirimlerde uyarı çıkar.')} />}
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>
            {t('Vazgeç')}
          </Button>
          <Button type="submit" variant="contained" disabled={!ready || save.isPending}>
            {t('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
