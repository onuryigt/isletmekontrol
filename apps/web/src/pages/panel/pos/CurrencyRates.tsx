import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, InputAdornment, Stack, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { ApiError } from '../../../api/client';
import { ErrorAlert, Loading } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtDateTime, fmtNumber } from '../../../lib/format';
import { useAccountMutation, useOnce } from '../../../lib/queries';
import { useSession } from '../../../lib/session';

const commonCodes = ['EUR', 'USD', 'GBP'];
const path = '/pos-admin/currency-rates';
type Rate = { code: string; rate: number; updatedByName?: string; updatedAt?: string };
type List = { currency: string; codes: string[]; rates: Rate[]; canEdit: boolean; revision?: string };
type Draft = { code: string; value: string };

function parseRate(text: string) {
  const n = Number(text.replace(',', '.'));
  return /^\d{1,7}([.,]\d{1,6})?$/.test(text) && n >= 0.0001 && n <= 1_000_000 ? n : null;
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
        parseRate(String(r.rate)) === r.rate && (r.updatedByName == null || typeof r.updatedByName === 'string')) ||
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
        !payload.rates.every(r => result.rates.some(next => next.code === r.code && next.rate === r.rate))) {
      throw new Error(t('Kayıt doğrulanamadı. Güncel kurları kontrol edin.'));
    }
  }, []);
  const once = useOnce(save);
  const data = query.data;
  const editable = data?.canEdit === true && !!data.revision;
  const rows = draft ?? data?.rates.map(r => ({ code: r.code, value: String(r.rate).replace('.', ',') })) ?? [];
  const available = data?.codes.filter(code => !rows.some(r => r.code === code)) ?? [];
  const common = commonCodes.filter(code => available.includes(code));
  const others = available.filter(code => !commonCodes.includes(code));
  const rates = rows.map(r => ({ code: r.code, rate: parseRate(r.value) ?? 0 }));
  const changes = data?.codes.flatMap(code => {
    const before = data.rates.find(r => r.code === code)?.rate;
    const after = rates.find(r => r.code === code)?.rate;
    return before === after ? [] : [{ code, before, after }];
  }) ?? [];
  const valid = editable && changes.length > 0 && rates.every(r => r.rate > 0);
  const reset = () => { confirm(false); set(undefined); save.reset(); reload(generation + 1); };

  return <Dialog open fullWidth maxWidth="sm" aria-labelledby={title} onClose={save.isPending ? undefined : () => close(false)}>
    <DialogTitle id={title}>{t('Döviz kurları')} · {name}</DialogTitle>
    <DialogContent dividers>
      {query.isPending ? <Loading /> : query.isError ? <ErrorAlert error={query.error} /> : save.isError ?
        <Alert severity="warning">{save.error instanceof ApiError && save.error.status === 409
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
                    slotProps={{ input: { endAdornment: <InputAdornment position="end">{data.currency}</InputAdornment> },
                      htmlInput: { inputMode: 'decimal', 'aria-label': row.code } }}
                    error={invalid} helperText={invalid ? t('0,0001 ile 1000000 arasında, en fazla 6 ondalık basamak girin.') : undefined}
                    onChange={e => set(rows.map(r => r === row ? { ...r, value: e.target.value } : r))} />
                  <Button color="error" aria-label={row.code + ' ' + t('kapat')} onClick={() => set(rows.filter(r => r !== row))}>{t('Kapat')}</Button>
                </Stack> : old && <Typography>1 {row.code} = {fmtNumber(old.rate, 6)} {data.currency}</Typography>}
                {old && <Typography variant="caption" color="text.secondary">
                  {t('Kayıtlı kur')} {fmtNumber(old.rate, 6)} {old.updatedByName} {old.updatedAt && Number.isFinite(Date.parse(old.updatedAt)) && fmtDateTime(old.updatedAt)}
                </Typography>}
              </Box>;
            })}
            {editable && <Stack direction="row" flexWrap="wrap" gap={1}>
              {[...common, ...(expanded ? others : [])].map(code => <Button key={code} variant="outlined"
                aria-label={code + ' ' + t('ekle')} onClick={() => set([...rows, { code, value: '' }])}>+ {code}</Button>)}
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
