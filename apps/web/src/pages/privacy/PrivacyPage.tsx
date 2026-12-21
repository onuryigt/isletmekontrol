import { Card, Stack, Typography } from '@mui/material';

import { ColorModeSwitch } from '../../components/ColorModeSwitch';
import { PageHeader } from '../../components/common';
import { isOwner } from '../../lib/permissions';
import { useAccess } from '../../lib/session';
import { StaffShell } from '../staff/StaffShell';
import { AccountDataSection, MyDataSection } from './PrivacySections';
import { t } from '../../i18n';

/** Yönetim panelinde "Verilerim ve gizlilik": herkes kendi verisini, sahip hesabın verisini yönetir. */
export function PrivacyPage() {
  const { data: access } = useAccess();
  const owner = isOwner(access);
  return (
    <>
      <PageHeader title={t('Verilerim ve gizlilik')} subtitle={t('Verilerinizin bir kopyasını alın, hesabınızı silin ya da kapatın.')} />
      <Stack spacing={4}>
        <MyDataSection />
        {owner && (
          <Stack spacing={2}>
            <Typography variant="overline" color="text.secondary">
              {t('{hesap} hesabı', { hesap: access?.account.name ?? '' })}
            </Typography>
            <AccountDataSection />
          </Stack>
        )}
      </Stack>
    </>
  );
}

/** Personel ekranındaki (V1) karşılığı. */
export function MyDataPage() {
  return (
    <StaffShell title={t('Verilerim')}>
      <Stack spacing={2}>
        <Card sx={{ p: 2 }}>
          <ColorModeSwitch />
        </Card>
        <MyDataSection />
      </Stack>
    </StaffShell>
  );
}
