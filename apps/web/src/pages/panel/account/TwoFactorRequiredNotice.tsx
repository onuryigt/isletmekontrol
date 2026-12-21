/**
 * u-merkez G10: rolü iki adımlı doğrulamayı zorunlu kılan kişi açmadıysa panelin
 * üstünde görünen uyarı. Sunucu bu kişinin hesap uçlarını zaten reddeder
 * (`TWO_FACTOR_REQUIRED`); bu yalnız nedeni ve çözümü gösterir.
 */
import { Alert, Button } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import type { MyAccess } from '../../../api/types';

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
            Şimdi aç
          </Button>
        )
      }
    >
      Bu hesapta rolünüz ({access.role.name}) için iki adımlı doğrulama zorunlu. Açana kadar hesabın ekranları açılmaz; Hesabım &gt; Güvenlik bölümünden birkaç dakikada açabilirsiniz.
    </Alert>
  );
}
