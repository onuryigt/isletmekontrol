/** Kurulumdan sonra: denenmemiş yazıcı uyarısı ve ilk satış kutlaması. Çalışana süren kurulum bilgisi. */
import CelebrationIcon from '@mui/icons-material/Celebration';
import { Alert, AlertTitle, Button, Stack } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import type { MyAccess, OnboardingState } from '../../api/types';
import { t } from '../../i18n';
import { fmtDateTime } from '../../lib/format';
import { moduleOn } from '../../lib/modules';
import { can } from '../../lib/permissions';
import { useAccess, useSession } from '../../lib/session';

export function FirstSteps({ state, access }: { state: OnboardingState; access: MyAccess | undefined }) {
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  const [closed, setClosed] = useState(false);
  const { printers, tables, firstSale } = state.activation ?? {};
  const manages = !state.dismissed && moduleOn(access, 'POS') && can(access, 'POS_MANAGE');
  const untested = printers?.total && manages ? printers.untested : 0;
  // Satışa başlayan işletme masasız çalışmayı seçmiştir; bir daha sorulmaz.
  const noTables = manages && !!tables?.needed && !tables.total && !firstSale;

  const seen = () => {
    setClosed(true);
    // Yazılamazsa kutlama bir sonraki girişte yeniden çıkar; kişiye hata göstermeye değmez.
    void api.post('/onboarding/first-sale/seen').then(
      () => qc.invalidateQueries({ queryKey: ['onboarding', accountId] }),
      () => undefined,
    );
  };
  const celebrate = !!firstSale?.isNew && !closed;
  if (!celebrate && !untested && !noTables) return null;
  return (
    <Stack spacing={1.5} sx={{ mb: 2 }}>
      {celebrate && (
        <Alert severity="success" icon={<CelebrationIcon />}>
          <AlertTitle>{t('İlk satışınız kaydedildi')}</AlertTitle>
          {t('{zaman} itibarıyla satışlarınız raporlarınıza işleniyor. Hayırlı olsun!', { zaman: fmtDateTime(firstSale.at) })}
          <Stack direction="row" useFlexGap flexWrap="wrap" gap={1} sx={{ mt: 1 }}>
            {moduleOn(access, 'SALES') && can(access, 'SALES_VIEW') && (
              <Button component={Link} to="/panel/satislar" variant="contained" onClick={seen} sx={{ minHeight: 44 }}>{t('Satışları gör')}</Button>
            )}
            <Button color="inherit" onClick={seen} sx={{ minHeight: 44 }}>{t('Kutlamayı kapat')}</Button>
          </Stack>
        </Alert>
      )}
      {noTables && (
        <Alert severity="info">
          {t('Henüz masa eklenmedi. Masalı satış için bölüm ve masaları ekleyin; masasız çalışıyorsanız masalı satışı kapatın.')}
          <Stack direction="row" useFlexGap flexWrap="wrap" gap={1} sx={{ mt: 1 }}>
            <Button component={Link} to="/panel/satis-ekrani/salon" color="inherit" variant="outlined" sx={{ minHeight: 44 }}>{t('Masaları ekle')}</Button>
            <Button component={Link} to="/panel/satis-ekrani/ayarlar" color="inherit" sx={{ minHeight: 44 }}>{t('Masasız çalışıyorum')}</Button>
          </Stack>
        </Alert>
      )}
      {!!untested && (
        <Alert severity="warning">
          {t('Hiç çıktı vermemiş yazıcı: {n}. Satıştan önce deneme çıktısı alın.', { n: untested })}
          <Stack direction="row" sx={{ mt: 1 }}>
            <Button component={Link} to="/panel/satis-ekrani/yazicilar" color="inherit" variant="outlined" sx={{ minHeight: 44 }}>{t('Yazıcıyı dene')}</Button>
          </Stack>
        </Alert>
      )}
    </Stack>
  );
}

/** Hesap sahibi kurulumu bitirmediyse çalışana bilgi verir; hiçbir ekranı kilitlemez. */
export function SetupNotice() {
  const { data: access } = useAccess();
  if (!access?.setupInProgress) return null;
  return <Alert severity="info" square>{t('İşletmenizin kurulumu sürüyor. Bazı bilgiler ve ekranlar henüz hazır olmayabilir.')}</Alert>;
}
