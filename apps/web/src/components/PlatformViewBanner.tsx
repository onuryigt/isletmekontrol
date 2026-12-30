/** Destek ekibi bir hesabı salt okunur görüntülerken ekranın altında hep görünen şerit. */
import { Box, Button, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import { timeOf } from '../lib/format';
import { useSession } from '../lib/session';
import { SupportAccessBanner } from '../pages/panel/support/SupportAccess';
import { t as translate } from '../i18n';

export function PlatformViewBanner() {
  const { view, endView, logout } = useSession();
  const [busy, setBusy] = useState(false);

  // Süre dolunca sekme kendiliğinden kapanır (sunucu da reddeder).
  useEffect(() => {
    if (!view) return;
    const ms = new Date(view.expiresAt).getTime() - Date.now();
    const t = setTimeout(() => logout(), Math.max(ms, 0));
    return () => clearTimeout(t);
  }, [view, logout]);

  if (!view) return <SupportAccessBanner />;
  return (
    <>
      <Box sx={{ height: 56 }} />
      <Box
        role="region"
        aria-label={translate('Salt okunur görüntüleme')}
        sx={{
          position: 'fixed',
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: (t) => t.zIndex.modal + 1,
          bgcolor: 'warning.main',
          color: 'warning.contrastText',
          px: 2,
          py: 1,
          display: 'flex',
          alignItems: 'center',
          gap: 2,
          flexWrap: 'wrap',
        }}
      >
        <Typography sx={{ flexGrow: 1 }} fontWeight={600}>
          {view.memberName
            ? translate('Paneli {ad} gözünden, salt okunur görüyorsunuz. Görüntüleme {saat} saatinde biter.', { ad: view.memberName, saat: timeOf(view.expiresAt) })
            : view.businessName
            ? translate('{hesap} hesabının yalnız {isletme} işletmesini salt okunur görüntülüyorsunuz. Oturum {saat} saatinde kapanır.', { hesap: view.accountName, isletme: view.businessName, saat: timeOf(view.expiresAt) })
            : translate('{hesap} hesabını salt okunur görüntülüyorsunuz. Oturum {saat} saatinde kapanır.', { hesap: view.accountName, saat: timeOf(view.expiresAt) })}
        </Typography>
        <Button
          variant="contained"
          color="inherit"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void endView();
          }}
          sx={{ color: 'text.primary' }}
        >
          {translate('Görüntülemeyi bitir')}
        </Button>
      </Box>
    </>
  );
}
