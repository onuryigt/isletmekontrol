import { Button, Checkbox, FormControlLabel, Paper, Stack, Switch, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { t } from '../../../i18n';
import { payButtonSx } from '../../../lib/payButtonLook';
import { type LinkScreen, TILL_LINK_MAX, type TillLink } from '../../../lib/tillLinks';
import { colorName, RULE_COLORS } from './settingsLayers';

/** Hesap bölme ödeme ekranında yapılır. */
const SCREENS: [LinkScreen, () => string][] = [
  ['PAYMENT', () => t('Ödeme ve hesap bölme')],
  ['DISCOUNT', () => t('İndirim')],
  ['REFUND', () => t('İade')],
  ['CLOSED', () => t('Kapanmış adisyon')],
];

/** Kasadaki adisyon işlemlerinde dış uygulama ya da site açan düğmeler. */
export function TillLinksEditor({ links, screens, disabled, onChange }: { links: TillLink[]; /** Düğmenin konabildiği ekranlar; yoksa sunucu bilmiyor, seçenekler çizilmez. */ screens?: string[]; disabled: boolean; onChange(links: TillLink[]): void }) {
  const [open, setOpen] = useState(false);
  const patch = (i: number, p: Partial<TillLink>) => onChange(links.map((x, j) => (i === j ? { ...x, ...p } : x)));
  return (
    <Stack spacing={2} sx={{ pb: 2 }}>
      <Button variant="outlined" aria-expanded={open} onClick={() => setOpen(!open)}>{t('Bağlantı düğmeleri')} ({links.length}/{TILL_LINK_MAX})</Button>
      {open && (
        <>
          <Typography variant="body2">
            {t('Kasada adisyonun işlemler menüsünden başka bir uygulamayı ya da siteyi açar. Adrese yazdığınız {adisyon}, {masa}, {tutar} ve {kimlik} yerine o adisyonun numarası, masası, kalan tutarı ve kaydı gelir.')}
          </Typography>
          <Typography variant="body2" color="text.secondary">{t('Adisyon bilgisini yalnız güvendiğiniz adrese gönderin. Windows kasa uygulaması dış adres açmaz; tarayıcıda açılan kasada çalışır.')}</Typography>
          {links.map((x, i) => (
            <Paper key={i} variant="outlined" sx={{ p: 2 }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                <TextField label={t('Düğme adı')} value={x.name} disabled={disabled} onChange={(e) => patch(i, { name: e.target.value })} slotProps={{ htmlInput: { maxLength: 30 } }} sx={{ minWidth: { sm: 200 } }} />
                <TextField fullWidth label={t('Açılacak adres')} placeholder="https://" value={x.url} disabled={disabled} onChange={(e) => patch(i, { url: e.target.value })} slotProps={{ htmlInput: { maxLength: 400, inputMode: 'url', autoCapitalize: 'none', spellCheck: false } }} />
                <Button color="error" disabled={disabled} aria-label={`${x.name.trim() || i + 1} · ${t('Düğmeyi kaldır')}`} onClick={() => onChange(links.filter((_, j) => j !== i))}>{t('Kaldır')}</Button>
              </Stack>
              {screens && <>
                <Stack role="group" aria-label={`${x.name.trim() || i + 1} · ${t('Görüneceği ekranlar')}`} direction="row" useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 1, columnGap: 1 }}>
                  <Typography variant="body2" color="text.secondary">{t('İşlemler menüsünden başka')}</Typography>
                  {SCREENS.filter(([key]) => screens.includes(key)).map(([key, label]) => (
                    <FormControlLabel key={key} label={label()} sx={{ minHeight: 44 }}
                      control={<Checkbox disabled={disabled} checked={!!x.screens?.includes(key)} onChange={(e) => {
                        const next = SCREENS.map(([k]) => k).filter((k) => (k === key ? e.target.checked : x.screens?.includes(k)));
                        patch(i, { screens: next.length ? next : undefined });
                      }} />} />
                  ))}
                </Stack>
                <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" spacing={1} sx={{ mt: 1 }}>
                  <TextField select SelectProps={{ native: true }} InputLabelProps={{ shrink: true }} label={t('Düğme rengi')} sx={{ minWidth: 180 }}
                    disabled={disabled} value={x.color ?? ''} onChange={(e) => patch(i, { color: e.target.value || undefined })}>
                    <option value="">{t('Kendi rengi')}</option>
                    {[...RULE_COLORS, ...(x.color && !RULE_COLORS.includes(x.color) ? [x.color] : [])].map((c) => <option key={c} value={c}>{colorName(c)}</option>)}
                  </TextField>
                  <FormControlLabel label={t('Büyük düğme')} sx={{ minHeight: 44 }}
                    control={<Switch disabled={disabled} checked={!!x.wide} onChange={(e) => patch(i, { wide: e.target.checked || undefined })} />} />
                  <Button component="span" variant="outlined" aria-hidden tabIndex={-1} sx={{ ...payButtonSx(x), pointerEvents: 'none', maxWidth: '100%', overflowWrap: 'anywhere' }}>{x.name.trim() || t('Düğme adı')}</Button>
                </Stack>
              </>}
            </Paper>
          ))}
          <Button disabled={disabled || links.length >= TILL_LINK_MAX} onClick={() => onChange([...links, { name: '', url: '' }])}>{t('Bağlantı düğmesi ekle')}</Button>
        </>
      )}
    </Stack>
  );
}
