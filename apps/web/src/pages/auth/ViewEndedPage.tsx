/** Personelin gözünden bakış bitince açılır; yöneticinin kendi oturumu durur. */
import { Button, Stack, Typography } from '@mui/material';

import { t, useLanguage } from '../../i18n';
import { AuthShell } from './AuthShell';

export function ViewEndedPage({ href = '/panel' }: { href?: string }) {
  useLanguage(); // dil değişince sayfa yeniden çizilsin
  return (
    <AuthShell title={t('Görüntüleme bitti')}>
      <Stack spacing={2}>
        <Typography color="text.secondary">{t('Bu sekmeyi kapatabilirsiniz. Kendi oturumunuz açık kaldı.')}</Typography>
        <Button variant="contained" size="large" href={href}>
          {t('Panele dön')}
        </Button>
      </Stack>
    </AuthShell>
  );
}
