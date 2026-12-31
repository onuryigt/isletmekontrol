/** "Masrafım değişirse ne kadar satmalıyım?": başabaş ciro üzerinde deneme; hiçbir şey kaydedilmez. */
import { Box, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useState } from 'react';

import { t } from '../../../i18n';
import { breakEvenIf, pctOf } from '../../../lib/breakEven';
import { type BreakEvenReport, kurusOf } from '../../../lib/finance';
import { fmtMoney, fmtNumber } from '../../../lib/format';

export function BreakEvenTry({ d }: { d: BreakEvenReport }) {
  const initial = fmtNumber(d.result!.variablePct);
  const [way, setWay] = useState<'more' | 'less'>('more');
  const [amount, setAmount] = useState('');
  const [pct, setPct] = useState<string | null>(null);
  const money = (n: number) => fmtMoney(n, d.currency);
  const extra = amount.trim() ? kurusOf(amount) : 0;
  const edited = pct !== null && pct.trim() !== initial;
  const ratio = edited ? pctOf(pct) : d.result!.variablePct;
  const changed = extra !== null && ratio !== null && (extra > 0 || edited);
  const r = changed ? breakEvenIf(d, way === 'more' ? extra : -extra, edited ? ratio : null) : null;
  return (
    <Box component="section" aria-label={t('Masrafım değişirse')} sx={{ mt: 1, pt: 2, borderTop: 1, borderColor: 'divider' }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{t('Kira artışını, yeni bir çalışanı ya da malzeme oranını deneyin. Kaydedilmez, yalnız hesaplanır.')}</Typography>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'flex-start' }}>
        <ToggleButtonGroup exclusive value={way} onChange={(_, v: 'more' | 'less' | null) => v && setWay(v)} aria-label={t('Aylık masraf')} sx={{ '& .MuiToggleButton-root': { minHeight: 44, px: 2, flex: { xs: 1, md: 'none' } } }}>
          <ToggleButton value="more">{t('Artarsa')}</ToggleButton>
          <ToggleButton value="less">{t('Azalırsa')}</ToggleButton>
        </ToggleButtonGroup>
        <TextField size="small" label={t('Aylık tutar')} value={amount} onChange={(e) => setAmount(e.target.value)} error={extra === null} helperText={extra === null ? t('Geçerli bir tutar girin.') : t('Kira, maaş, internet gibi her ay aynı olan')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} sx={{ minWidth: { md: 220 }, '& .MuiInputBase-root': { minHeight: 44 } }} />
        <TextField size="small" label={t('Malzeme gibi ciroyla artan gider (%)')} value={pct ?? initial} onChange={(e) => setPct(e.target.value)} error={ratio === null} helperText={ratio === null ? t('0 ile 100 arasında bir sayı girin.') : t('Şu an {n}', { n: initial })} slotProps={{ htmlInput: { inputMode: 'decimal' }, inputLabel: { shrink: true } }} sx={{ minWidth: { md: 320 }, '& .MuiInputBase-root': { minHeight: 44 } }} />
      </Stack>
      <Box role="status" sx={{ mt: 1.5 }}>
        {changed && !r && <Typography>{t('Bu oranla masraf hiçbir ciroda çıkmaz.')}</Typography>}
        {r && (
          <>
            <Typography variant="h6" component="p" sx={{ fontVariantNumeric: 'tabular-nums' }}>{t('Ayda {tutar} ciro gerekir', { tutar: money(r.breakEven) })}</Typography>
            <Typography>
              {r.diff > 0
                ? t('Bugünkünden ayda {ay}, günde yaklaşık {gun} daha çok satış.', { ay: money(r.diff), gun: money(r.diffPerDay) })
                : r.diff < 0
                  ? t('Bugünkünden ayda {ay}, günde yaklaşık {gun} daha az satış yeter.', { ay: money(-r.diff), gun: money(-r.diffPerDay) })
                  : t('Gereken ciro değişmez.')}
            </Typography>
            <Typography color="text.secondary">
              {r.spare >= 0
                ? t('Son dört haftanın hızıyla ayda yaklaşık {tutar} satıyorsunuz; masraf çıkar.', { tutar: money(r.usual) })
                : t('Son dört haftanın hızıyla ayda yaklaşık {tutar} satıyorsunuz; {acik} eksik kalır.', { tutar: money(r.usual), acik: money(-r.spare) })}
            </Typography>
          </>
        )}
      </Box>
    </Box>
  );
}
