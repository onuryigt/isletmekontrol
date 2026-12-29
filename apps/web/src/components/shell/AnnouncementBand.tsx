/** Bizim ekibin bütün müşterilere duyurusu: kişi kapatana ya da süresi bitene kadar panelin üstünde durur. */
import CloseIcon from '@mui/icons-material/Close';
import { Alert, Button, IconButton, Stack, Typography } from '@mui/material';
import { NavLink } from 'react-router-dom';

import { useLanguage } from '../../i18n';
import { useMarkRead, useReleaseUnread } from '../../lib/releaseNotes';

export function AnnouncementBand() {
  const { t } = useLanguage();
  const banners = useReleaseUnread(true).data?.banners ?? [];
  const read = useMarkRead();
  return banners.map((b) => (
    <Alert
      key={b.id}
      severity={b.tone.toLowerCase() as Lowercase<typeof b.tone>}
      square
      action={
        <Stack direction="row" alignItems="center">
          <Button color="inherit" size="small" component={NavLink} to={`/panel/yenilikler/${b.slug}`}>
            {t('Ayrıntı')}
          </Button>
          <IconButton color="inherit" size="small" aria-label={t('Duyuruyu kapat')} disabled={read.isPending} onClick={() => read.mutate(b.id)}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Stack>
      }
    >
      <Typography component="span" variant="body2" sx={{ fontWeight: 600 }}>
        {b.title}
      </Typography>{' '}
      {b.summary}
    </Alert>
  ));
}
