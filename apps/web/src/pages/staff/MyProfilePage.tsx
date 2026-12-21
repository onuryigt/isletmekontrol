/**
 * Profilim (53. aşama): kişinin profil fotoğrafı ve haftalık özetine giriş.
 * Fotoğraf denetimi `components/ProfilePhotoEditor.tsx` içindedir; Hesabım da
 * aynı bileşeni kullanır.
 */
import { Button, Card, Stack } from '@mui/material';
import { useNavigate } from 'react-router-dom';

import { ProfilePhotoEditor } from '../../components/ProfilePhotoEditor';
import { StaffShell } from './StaffShell';
import { t } from '../../i18n';

export { AVATAR_TYPES, MAX_AVATAR_BYTES, avatarTypeProblem, squareCrop, useMyAvatarUrl } from '../../components/ProfilePhotoEditor';

export function MyProfilePage() {
  const navigate = useNavigate();
  return (
    <StaffShell title={t('Profilim')}>
      <Stack spacing={2}>
        <Card sx={{ p: 2 }}>
          <ProfilePhotoEditor />
        </Card>
        <Button variant="text" onClick={() => navigate('/m/haftalik-ozet')} sx={{ alignSelf: 'flex-start' }}>
          {t('Haftalık özetim')}
        </Button>
      </Stack>
    </StaffShell>
  );
}
