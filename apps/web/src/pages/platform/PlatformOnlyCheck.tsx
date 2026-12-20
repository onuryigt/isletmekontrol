/**
 * İşletmesiz platform yöneticisi: hiçbir hesaba üye değil, yalnız yönetim
 * paneli (`/yonetim`) için var (sunucuda `platform-admin.js olustur` ile açılır).
 *
 * Kişinin hiç hesabı yoksa ve platform yöneticisiyse müşteri paneli yolları
 * yerine bilgi ekranı gösterilir (ya da `redirect` ile doğrudan yönetime
 * gidilir). Hesabı olan ya da yönetici olmayan kişi için davranış değişmez:
 * `children` gösterilir.
 */
import { Alert, Button, Stack } from '@mui/material';
import { type ReactNode } from 'react';
import { Link as RouterLink, Navigate } from 'react-router-dom';
import { adminPath } from '../../lib/staffSite';

import { Loading } from '../../components/common';
import { useSession } from '../../lib/session';
import { AuthShell } from '../auth/AuthShell';
import { usePlatformMe } from './platformApi';

export function PlatformOnlyCheck({ children, redirect }: { children: ReactNode; redirect?: boolean }) {
  const { accounts } = useSession();
  if (accounts.length > 0) return <>{children}</>;
  return <NoAccount redirect={redirect}>{children}</NoAccount>;
}

function NoAccount({ children, redirect }: { children: ReactNode; redirect?: boolean }) {
  const me = usePlatformMe();
  if (me.isPending) return <Loading />;
  // Sorulamadıysa ya da yönetici değilse eski davranış.
  if (!me.data?.isPlatformAdmin) return <>{children}</>;
  if (redirect) return <Navigate to={adminPath()} replace />;
  return <PlatformOnlyNotice />;
}

export function PlatformOnlyNotice() {
  const { logout } = useSession();
  return (
    <AuthShell title="Bu hesap yalnız yönetim paneli içindir">
      <Alert severity="info" sx={{ mb: 3 }}>
        Bu kullanıcı bir işletme hesabına bağlı değil; müşteri paneli (işletme, şube, personel ekranları) bu hesapta açılmaz. Platformu
        yönetmek için yönetim paneline gidin.
      </Alert>
      <Stack direction="row" flexWrap="wrap" gap={1} justifyContent="space-between">
        <Button variant="contained" component={RouterLink} to={adminPath()}>
          Yönetim paneline git
        </Button>
        <Button color="inherit" onClick={logout}>
          Çıkış yap
        </Button>
      </Stack>
    </AuthShell>
  );
}
