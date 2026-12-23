import { Box, Button } from '@mui/material';
import { useLanguage } from '../terminalLanguage';

export const validCount = (text: string) => /^\d*$/.test(text) && Number(text) <= 1_000_000;

export function CountPad({ whole, signed, value = '', change }: {
  whole: boolean; signed?: boolean; value?: string; change: (value: string) => void;
}) {
  const { t } = useLanguage();
  function enter(key: string) {
    if (key === '⌫') return change(value.slice(0, -1));
    const prefix = value === '0,00' ? '' : value;
    const raw = (key === ',' && !prefix ? '0' : prefix) + key;
    if (whole ? validCount(raw) : /^-?\d{0,8}([,.]\d{0,2})?$/.test(raw)) change(raw);
  }
  return <Box aria-label={t('Tuş takımı', 'Keypad')} sx={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 0.75 }}>
    {['1','2','3','4','5','6','7','8','9',',','0','⌫'].map(key =>
      <Button variant="outlined" key={key} disabled={key === ',' && whole} sx={{ minHeight: 48, fontSize: 19 }}
        onClick={() => enter(key)}>{key}</Button>)}
    {signed && <Button variant="outlined" aria-label={t('Eksi ya da artı yap', 'Toggle minus')} sx={{ minHeight: 48, fontSize: 19, gridColumn: '1 / -1' }}
      onClick={() => change(value.startsWith('-') ? value.slice(1) : '-' + value)}>±</Button>}
  </Box>;
}
