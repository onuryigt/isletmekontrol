import { Button, Paper, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { t } from '../../../i18n';
import { TILL_LINK_MAX, type TillLink } from '../../../lib/tillLinks';

/** Kasadaki adisyon işlemlerinde dış uygulama ya da site açan düğmeler. */
export function TillLinksEditor({ links, disabled, onChange }: { links: TillLink[]; disabled: boolean; onChange(links: TillLink[]): void }) {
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
            </Paper>
          ))}
          <Button disabled={disabled || links.length >= TILL_LINK_MAX} onClick={() => onChange([...links, { name: '', url: '' }])}>{t('Bağlantı düğmesi ekle')}</Button>
        </>
      )}
    </Stack>
  );
}
