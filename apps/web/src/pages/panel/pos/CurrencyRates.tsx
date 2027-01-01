import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, InputAdornment, Stack, Switch, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { ApiError } from '../../../api/client';
import { ErrorAlert, Loading } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtDate, fmtDateTime, fmtNumber, fmtSignedPct } from '../../../lib/format';
import { useAccountMutation, useOnce } from '../../../lib/queries';
import { useSession } from '../../../lib/session';

const commonCodes = ['EUR', 'USD', 'GBP'];
const path = '/pos-admin/currency-rates';
type Rate = { code: string; rate: number; /** Merkez Bankası kuruna on binde pay; `null`: elle girilir. */ marginBp?: number | null; /** Günün kuru %20'den çok farklı olduğu için yazılmadı. */ heldRate?: number | null; updatedByName?: string; updatedAt?: string };
type List = { currency: string; codes: string[]; rates: Rate[]; canEdit: boolean; revision?: string; /** Yoksa sunucu Merkez Bankası kurunu bilmez. */ acceptsAuto?: boolean };
type Sheet = { date: string; rates: { code: string; rate: number }[] };
/** `margin` doluysa kur kendiliğinden güncellenir. */
type Draft = { code: string; value: string; margin: string | null };
const shown = (n: number) => String(n).replace('.', ',');

function parseRate(text: string) {
  const n = Number(text.replace(',', '.'));
  return /^\d{1,7}([.,]\d{1,6})?$/.test(text) && n >= 0.0001 && n <= 1_000_000 ? n : null;
}

function parseMargin(text: string) {
  const n = Number(text.trim().replace(',', '.') || 0);
  return /^-?\d{1,2}([.,]\d{1,2})?$/.test(text.trim() || '0') && Math.abs(n) <= 20 ? Math.round(n * 100) : null;
}

function largeChange(before?: number, after?: number) {
  if (!before || !after) return false;
  // Altı basamaklı kurda tam %20 değişim uyarı sınırını aşmaz.
  const previous = Math.round(before * 1e6);
  return Math.abs(Math.round(after * 1e6) - previous) * 5 > previous;
}

function checked(data: List) {
  if (!data || typeof data.canEdit !== 'boolean' || typeof data.currency !== 'string' ||
      (data.revision !== undefined && (typeof data.revision !== 'string' || !data.revision.trim())) ||
      !/^[A-Z]{3}$/.test(data.currency) || !Array.isArray(data.codes) || !Array.isArray(data.rates) ||
      !data.codes.every(code => typeof code === 'string' && /^[A-Z]{3}$/.test(code) && code !== data.currency) ||
      new Set(data.codes).size !== data.codes.length ||
      !data.rates.every(r => r && data.codes.includes(r.code) && Number.isFinite(r.rate) &&
        parseRate(String(r.rate)) === r.rate && (r.marginBp == null || Number.isInteger(r.marginBp)) && (r.updatedByName == null || typeof r.updatedByName === 'string')) ||
      new Set(data.rates.map(r => r.code)).size !== data.rates.length) {
    throw new Error(t('Döviz listesi doğrulanamadı.'));
  }
  return data;
}

export function CurrencyRates({ businessId, name }: { businessId: string; name: string }) {
  const { accountId } = useSession();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  return <>
    <Button variant="outlined" onClick={() => { setSaved(false); setOpen(true); }}>{t('Döviz kurları')}</Button>
    {saved && <Alert severity="success" onClose={() => setSaved(false)}>{t('Döviz kurları kaydedildi.')}</Alert>}
    {open && <Editor key={accountId} businessId={businessId} name={name} close={ok => { setOpen(false); setSaved(ok); }} />}
  </>;
}

function Editor({ businessId, name, close }: { businessId: string; name: string; close(ok: boolean): void }) {
  const { accountId, api } = useSession();
  const title = useId();
  const [generation, reload] = useState(0);
  const query = useQuery({
    queryKey: ['pos-currency-rates', accountId, businessId, generation],
    queryFn: async () => checked(await api.get<List>(path + '?businessId=' + encodeURIComponent(businessId))),
    gcTime: 0, staleTime: Infinity, retry: false,
  });
  const [draft, set] = useState<Draft[]>();
  const [expanded, expand] = useState(false);
  const [review, confirm] = useState(false);
  const save = useAccountMutation(async (client, payload: { expectedRevision: string; rates: Rate[] }) => {
    const result = checked(await client.put<List>(path, { businessId, ...payload }));
    if (!result.revision || result.revision === payload.expectedRevision ||
        result.currency !== query.data?.currency || result.rates.length !== payload.rates.length ||
        !payload.rates.every(r => result.rates.some(next => next.code === r.code && next.rate === r.rate && (next.marginBp ?? null) === (r.marginBp ?? null)))) {
      throw new Error(t('Kayıt doğrulanamadı. Güncel kurları kontrol edin.'));
    }
  }, []);
  const once = useOnce(save);
  const data = query.data;
  // Günün listesi yalnız istenince okunur.
  const bank = useAccountMutation((client) => client.get<Sheet>(path + '/central-bank?businessId=' + encodeURIComponent(businessId)), []);
  const editable = data?.canEdit === true && !!data.revision;
  const auto = data?.acceptsAuto === true && data.currency === 'TRY';
  const base: Draft[] = data?.rates.map(r => ({ code: r.code, value: shown(r.rate), margin: r.marginBp == null ? null : shown(r.marginBp / 100) })) ?? [];
  const rows = (draft ?? base).map(r => {
    const daily = bank.data?.rates.find(b => b.code === r.code)?.rate, margin = r.margin === null ? null : parseMargin(r.margin);
    return daily && margin !== null ? { ...r, value: shown(Number((daily * (1 + margin / 10_000)).toFixed(4))) } : r;
  });
  const available = data?.codes.filter(code => !rows.some(r => r.code === code)) ?? [];
  const common = commonCodes.filter(code => available.includes(code));
  const others = available.filter(code => !commonCodes.includes(code));
  const rates = rows.map(r => ({ code: r.code, rate: parseRate(r.value) ?? 0, ...(auto ? { marginBp: r.margin === null ? null : parseMargin(r.margin) } : {}) }));
  const changes = data?.codes.flatMap(code => {
    const old = data.rates.find(r => r.code === code), now = rates.find(r => r.code === code);
    const before = old?.rate, after = now?.rate, marginBp = now?.marginBp ?? null;
    return before === after && (old?.marginBp ?? null) === marginBp ? [] : [{ code, before, after, marginBp }];
  }) ?? [];
  const missing = (r: Draft) => r.margin !== null && !!bank.data && !bank.data.rates.some(b => b.code === r.code);
  const valid = editable && changes.length > 0 && rates.every(r => r.rate > 0) && rows.every(r => r.margin === null || parseMargin(r.margin) !== null) && !rows.some(missing) && !bank.isPending;
  const change = (code: string, next: Partial<Draft>) => set(rows.map(r => (r.code === code ? { ...r, ...next } : r)));
  const fromBank = () => bank.mutate(undefined, { onSuccess: sheet => set(now => (now ?? base).map(r => {
    const daily = sheet.rates.find(b => b.code === r.code)?.rate;
    // Kuru beklerken elle yazılan rakam bültenle değiştirilmez.
    const typed = !!r.value && r.value !== rows.find(x => x.code === r.code)?.value;
    return daily && r.margin === null && !typed ? { ...r, value: shown(daily) } : r;
  })) });
  const reset = () => { confirm(false); set(undefined); save.reset(); reload(generation + 1); };

  return <Dialog open fullWidth maxWidth="sm" aria-labelledby={title} onClose={save.isPending ? undefined : () => close(false)}>
    <DialogTitle id={title}>{t('Döviz kurları')} · {name}</DialogTitle>
    <DialogContent dividers>
      {query.isPending ? <Loading /> : query.isError ? <ErrorAlert error={query.error} /> : save.isError ?
        <Alert severity="warning">{save.error instanceof ApiError && save.error.code === 'POS_CURRENCY_IN_PRICE_LIST' ? save.error.message : save.error instanceof ApiError && save.error.status === 409
          ? t('Kurlar başka bir ekranda değişti. Güncel listeyi açıp değişiklikleri yeniden kontrol edin.')
          : t('Kayıt doğrulanamadı. Güncel kurları kontrol edin.')}</Alert>
        : data && <Stack spacing={2}>
          <Typography>{t('Tüm şubeler')} · {t('İşletme para birimi')} {data.currency}</Typography>
          {!editable && <Alert severity="info">{!data.canEdit ? t('Kurları değiştirmek için işletme genelinde yetki gerekir.') :
            t('Sunucu güncellenene kadar kurlar yalnızca görüntülenebilir.')}</Alert>}
          {review ? <>
            {!rates.length && <Alert severity="warning">{t('Dövizle ödeme kapanacak.')}</Alert>}
            {changes.map(c => <Box key={c.code}>
              <Typography>
                <b>{c.code}</b> · {c.before ? fmtNumber(c.before, 6) : t('Kapalı')} → {c.after ? fmtNumber(c.after, 6) + ' ' + data.currency : t('Kapalı')}
                {c.marginBp !== null && ` · ${t('Kendiliğinden güncellenir, pay {oran}', { oran: fmtSignedPct(c.marginBp / 100, 2) })}`}
              </Typography>
              {largeChange(c.before, c.after) && <Alert severity="warning" sx={{ mt: 1 }}>
                {c.code} · {t('Kur %20’den fazla değişiyor. Ondalık ayracını kontrol edin.')}
              </Alert>}
            </Box>)}
          </> : <>
            {!rows.length && <Typography>{t('Kasada dövizle ödeme kapalı.')}</Typography>}
            {rows.map(row => {
              const old = data.rates.find(r => r.code === row.code);
              const invalid = parseRate(row.value) === null;
              return <Box key={row.code}>
                {editable ? <Stack direction="row" alignItems="center" gap={1}>
                  <TextField fullWidth label={'1 ' + row.code} value={row.value}
                    slotProps={{ input: { readOnly: row.margin !== null, endAdornment: <InputAdornment position="end">{data.currency}</InputAdornment> },
                      htmlInput: { inputMode: 'decimal', 'aria-label': row.code } }}
                    error={invalid} helperText={invalid ? t('0,0001 ile 1000000 arasında, en fazla 6 ondalık basamak girin.') : undefined}
                    onChange={e => change(row.code, { value: e.target.value })} />
                  <Button color="error" aria-label={row.code + ' ' + t('kapat')} onClick={() => set(rows.filter(r => r !== row))}>{t('Kapat')}</Button>
                </Stack> : old && <Typography>1 {row.code} = {fmtNumber(old.rate, 6)} {data.currency}</Typography>}
                {editable && auto && <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1} mt={1}>
                  <FormControlLabel label={t('Kendiliğinden güncellensin')} control={<Switch checked={row.margin !== null}
                    slotProps={{ input: { 'aria-label': t('{kod} kendiliğinden güncellensin', { kod: row.code }) } }}
                    onChange={e => { change(row.code, { margin: e.target.checked ? '0' : null }); if (e.target.checked && !bank.data) bank.mutate(undefined); }} />} />
                  {row.margin !== null && <TextField size="small" label={t('Payınız (%)')} value={row.margin} sx={{ width: 130 }}
                    error={parseMargin(row.margin) === null} helperText={parseMargin(row.margin) === null ? t('-20 ile 20 arası') : undefined}
                    slotProps={{ htmlInput: { inputMode: 'text', maxLength: 6, 'aria-label': t('{kod} payı (%)', { kod: row.code }) } }}
                    onChange={e => { change(row.code, { margin: e.target.value }); if (!bank.data && !bank.isPending) bank.mutate(undefined); }} />}
                </Stack>}
                {!!old?.heldRate && row.margin !== null && !bank.data && <Alert severity="warning">{t('Merkez Bankası kuru {kur} olduğu hâlde kendiliğinden yazılmadı: fark %20’den büyük. Kuru getirip kontrol edin ve kaydedin.', { kur: fmtNumber(old.heldRate, 6) })}</Alert>}
                {missing(row) && <Alert severity="warning">{t('Merkez Bankası bu dövizin kurunu yayınlamıyor; kuru elle yazın.')}</Alert>}
                {old && <Typography variant="caption" color="text.secondary">
                  {t('Kayıtlı kur')} {fmtNumber(old.rate, 6)} {old.updatedByName} {old.updatedAt && Number.isFinite(Date.parse(old.updatedAt)) && fmtDateTime(old.updatedAt)}
                </Typography>}
              </Box>;
            })}
            {editable && auto && rows.length > 0 && <Stack spacing={1} alignItems="flex-start">
              <Button variant="outlined" disabled={bank.isPending} onClick={fromBank}>{bank.isPending ? t('Kur okunuyor…') : t('Merkez Bankası kurunu getir')}</Button>
              <Typography variant="body2" color="text.secondary">{bank.data
                ? t('{tarih} bülteni, efektif alış kuru.', { tarih: fmtDate(bank.data.date) })
                : t('Kendiliğinden güncellenen kur, yeni bülten çıkınca kasaya geçer. Pay eksi yazılırsa kasada kur o kadar düşük olur.')}</Typography>
              <ErrorAlert error={bank.error} />
            </Stack>}
            {editable && <Stack direction="row" flexWrap="wrap" gap={1}>
              {[...common, ...(expanded ? others : [])].map(code => <Button key={code} variant="outlined"
                aria-label={code + ' ' + t('ekle')} onClick={() => set([...rows, { code, value: shown(bank.data?.rates.find(b => b.code === code)?.rate ?? NaN).replace('NaN', ''), margin: null }])}>+ {code}</Button>)}
              {others.length > 0 && <Button aria-expanded={expanded} onClick={() => expand(!expanded)}>
                {t('Başka döviz')} <span aria-hidden="true">{expanded ? ' −' : ' +'}</span>
              </Button>}
            </Stack>}
          </>}
        </Stack>}
    </DialogContent>
    <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
      <Button disabled={save.isPending} onClick={() => review && !save.isError ? confirm(false) : close(false)}>
        {review && !save.isError ? t('Geri') : t('Kapat')}
      </Button>
      {query.isError || save.isError ? <Button onClick={reset}>{t('Güncel kurları getir')}</Button> : editable &&
        <Button variant="contained" disabled={!valid || save.isPending} onClick={() => {
          if (!valid || !data?.revision) return;
          if (!review) return confirm(true);
          once({ rates, expectedRevision: data.revision }, () => close(true));
        }}>{review ? t('Kurları kaydet') : t('Değişiklikleri incele')}</Button>}
    </DialogActions>
  </Dialog>;
}
