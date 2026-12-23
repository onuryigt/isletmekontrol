/** Menüdeki "yeni" rozeti: okunmamış yenilik sayısı. */
import { Box } from '@mui/material';

import { useDs } from '../../design/ds';
import { useReleaseUnread } from '../../lib/releaseNotes';
import { t } from '../../i18n';

export function ReleaseNotesBadge() {
  const ds = useDs();
  const unread = useReleaseUnread(true).data?.unread ?? 0;
  if (unread <= 0) return null;
  return (
    <Box
      component="span"
      aria-label={t('{unread} okunmamış yenilik', { unread })}
      sx={{ mr: 0.5, fontSize: 11, fontWeight: 600, lineHeight: 1, px: 0.9, py: 0.45, borderRadius: '6px', color: ds.accent, bgcolor: ds.accentSoft, whiteSpace: 'nowrap' }}
    >
      {unread > 9 ? '9+' : unread}{' '}{t('yeni')}
    </Box>
  );
}
