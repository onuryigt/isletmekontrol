import { documentRate } from '../../../lib/documentRate';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import { Alert, Box, FormControlLabel, Radio, RadioGroup, Stack, TextField, Typography } from '@mui/material';
import { type ReactNode, useState } from 'react';
import { ApiError } from '../../../api/client';
import { t, tx } from '../../../i18n';
import { fmtMoney, recordedCurrency } from '../../../lib/format';

export type CurrencyHint = { businessCurrency?: string; currency?: string | null; currencyMismatch?: boolean; suggestedRate?: number | null };

/** Okuyucunun uyarısı; belge henüz aktarılmadığı için "TL olarak aktarıldı" demek yanlış olur, kur kararı ayrıca sorulur. */
export const isStaleCurrencyWarning = (text: string, hint: CurrencyHint) =>
  hint.currencyMismatch !== undefined && text === `Belge ${hint.currency} cinsinden; tutarlar TL olarak aktarıldı, kontrol edin.`;

type Answer = { key: string; mode?: string; rate?: string };

export function useDocumentCurrency(id: string, hint: CurrencyHint | undefined, error: unknown, busy: boolean, total?: number | null) {
  const [answer, setAnswer] = useState<Answer>();
  const conflict = error instanceof ApiError && error.status === 409 && error.code === 'CURRENCY_MISMATCH';
  const info = (conflict ? error.details : null) as { documentCurrency?: string; businessCurrency?: string; suggestedRate?: number } | null;
  const source = recordedCurrency(info?.documentCurrency ?? hint?.currency);
  const target = recordedCurrency(info?.businessCurrency ?? hint?.businessCurrency);
  const suggested = conflict ? info?.suggestedRate : hint?.suggestedRate;
  const key = JSON.stringify([id, source, target, suggested, conflict]);
  const choice = answer?.key === key ? answer : { key };
  const text = choice.rate ?? (typeof suggested === 'number' && documentRate(String(suggested)) ? String(suggested).replace('.', ',') : '');
  const rate = documentRate(text);
  if (!hint?.currencyMismatch && !conflict) return { ready: true, body: {}, fields: null };
  const raw = choice.mode === 'raw';
  const convert = choice.mode === 'convert';
  const preview = convert && rate !== null && source && target && typeof total === 'number'
    ? t('Belgedeki {belge}, taslakta yaklaşık {isletme} olur.', { belge: fmtMoney(total, source), isletme: fmtMoney(Math.round(total * rate), target) })
    : null;
  return {
    ready: !!source && (raw || (convert && rate !== null)),
    body: raw ? { acknowledgeCurrency: true } : { exchangeRate: rate },
    fields: <Stack spacing={1.5}>
      <Alert severity="warning">{t('Para birimi')} · {source ?? '?'} → {target ?? t('İşletme para birimi')}</Alert>
      <RadioGroup aria-label={t('Para birimi')} value={choice.mode ?? ''} onChange={e => setAnswer({ ...choice, mode: e.target.value })}>
        <FormControlLabel disabled={busy} value="convert" control={<Radio />} label={t('Kurla çevir')} />
        <TextField label={t('Döviz kuru')} value={text} disabled={busy || !convert}
          onChange={e => setAnswer({ ...choice, rate: e.target.value })}
          error={convert && rate === null} slotProps={{ htmlInput: { inputMode: 'decimal' } }}
          helperText={t('1 {birim} için işletme para birimindeki karşılığı yazın. En fazla 6 ondalık basamak.', { birim: source ?? '?' })} />
        {preview && <Typography variant="body2" role="status" sx={{ mt: 1 }}>{preview}</Typography>}
        <FormControlLabel disabled={busy} value="raw" control={<Radio />} label={t('Çevirmeden taslağa aktar')} />
      </RadioGroup>
      {raw && <Alert severity="warning">{t('Tutarlar aynı kalır. Onaylamadan önce taslaktaki fiyatları düzeltin.')}</Alert>}
    </Stack>,
  };
}

const titles: Record<string, string> = {
  documentNo: tx('Belge no'), documentDate: tx('Belge tarihi'), dueDate: tx('Vade tarihi'), supplierName: tx('Tedarikçi'),
  supplierTaxId: tx('Vergi numarası'), currency: tx('Para birimi'), expectedTotal: tx('Genel toplam'), discount: tx('İndirim'),
  productName: tx('Ürün adı'), quantity: tx('Miktar'), unit: tx('Birim'), unitPrice: tx('Birim fiyat'), vatRate: tx('KDV'),
};

export function UncertainFields({ fields = [] }: { fields?: string[] }) {
  const labels = fields.flatMap(field => {
    const line = /^lines\.(\d+)\.(\w+)$/.exec(field);
    const name = line?.[2] ?? field;
    if (!Object.hasOwn(titles, name)) return [];
    return [line ? t('{n}. satır · {alan}', { n: Number(line[1]) + 1, alan: t(titles[name]) }) : t(titles[name])];
  });
  if (!labels.length) return null;
  return <Alert severity="warning">
    {Array.from(new Set(labels)).map(label => <Typography variant="body2" key={label}>{t('Kontrol edin: {alan}', { alan: label })}</Typography>)}
  </Alert>;
}

/** Okuyucunun emin olmadığı değer: rengin yanında simgesi ve adı da vardır. */
export function Unsure({ on, children }: { on: boolean; children: ReactNode }) {
  if (!on) return <>{children}</>;
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
      <HelpOutlineIcon color="warning" sx={{ fontSize: 16 }} titleAccess={t('Emin olunamadı')} />
      <span>{children}</span>
    </Box>
  );
}
