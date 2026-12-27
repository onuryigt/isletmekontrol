import { Box, TextField, Typography } from '@mui/material';
import { useSharedText } from '../terminalLanguage';
import { countMoney } from './countMoney';
import { kurus, type ForeignCount, type State } from './types';

export const currencies = (s?: State) => [...new Set((s?.foreignCurrencies ?? [])
  .filter(code => /^[A-Z]{3}$/.test(code) && code !== (s?.currency ?? 'TRY')))].sort();

const valid = (raw: string) => !raw || (/^\d+([,.]\d{0,2})?$/.test(raw) && kurus(raw) <= 2_000_000_000);

export function countCurrencies(state: State | undefined, values: Record<string, string>) {
  const codes = currencies(state);
  const foreign = [];
  for (const code of codes) {
    const raw = values['fx-' + code];
    if (!valid(raw)) return null;
    if (raw) foreign.push({ code, amount: kurus(raw) });
  }
  return foreign.length ? { foreign } : {};
}

export function CurrencyInputs({ state, values, focus, select, change }: {
  state: State; values: Record<string, string>; focus: string;
  select(key: string): void; change(key: string, value: string): void;
}) {
  const t = useSharedText();
  const codes = currencies(state);
  if (!codes.length) return null;
  return <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))' }}>
    {codes.map(code => {
      const key = 'fx-' + code;
      const value = values[key] ?? '';
      return <TextField key={key} size="small" label={t('Sayılan nakit', 'Counted cash') + ' (' + code + ')'}
        value={value} inputProps={{ inputMode: 'decimal' }} error={!valid(value)}
        helperText={!valid(value) ? t('Sayım tutarını kontrol edin.', 'Check the counted amount.') : !value ? t('Sayılmadı', 'Not counted') : undefined}
        focused={focus === key ? true : undefined} onFocus={() => select(key)} onChange={e => change(key, e.target.value)}/>;
    })}
  </Box>;
}

export function CurrencySummary({ rows, report, currency }: { rows?: ForeignCount[]; report: boolean; currency?: string }) {
  const t = useSharedText();
  return <>{rows?.map(row => {
    if (!report && row.counted == null) return null;
    return <Typography key={row.code} component="span" display="block" sx={{ fontVariantNumeric: 'tabular-nums' }}>
      {row.code} · {row.counted == null ? t('Sayılmadı', 'Not counted') : countMoney(row.counted, row.code)}
      {report && row.partial && <> · {t('En az bir kasada sayılmadı', 'Not counted at one or more registers')}</>}
      {report && row.countedValue != null && <> · {countMoney(row.countedValue, currency)}</>}
      {report && row.expected != null && <> · {t('Beklenen nakit', 'Expected cash')} {countMoney(row.expected, row.code)}</>}
      {report && !row.partial && row.diff != null && <> · {t('Fark', 'Difference')} {countMoney(row.diff, row.code)}</>}
    </Typography>;
  })}</>;
}
