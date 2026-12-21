/**
 * u-merkez G10: rolü iki adımlı doğrulamayı zorunlu kılan kişi açmadıysa panelin
 * üstünde görünen uyarı. Sunucu bu kişinin hesap uçlarını zaten reddeder
 * (`TWO_FACTOR_REQUIRED`); bu yalnız nedeni ve çözümü gösterir.
 */
import { Alert, Button } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import type { MyAccess } from '../../../api/types';
import { t } from '../../../i18n';

export function TwoFactorRequiredNotice({ access, pathname }: { access?: MyAccess; pathname: string }) {
  if (!access?.twoFactor?.required || access.twoFactor.enabled) return null;
  const onAccount = pathname.startsWith('/panel/hesabim');
  return (
    <Alert
      severity="warning"
      sx={{ mb: 2 }}
      action={
        !onAccount && (
          <Button component={RouterLink} to="/panel/hesabim?sekme=guvenlik" color="inherit" size="small">
            {t('Şimdi aç')}
          </Button>
        )
      }
    >
      {t('Bu hesapta rolünüz ({rol}) için iki adımlı doğrulama zorunlu. Açana kadar hesabın ekranları açılmaz; Hesabım > Güvenlik bölümünden birkaç dakikada açabilirsiniz.', { rol: access.role.name })}
    </Alert>
  );
}
