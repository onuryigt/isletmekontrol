import { Box, Button, Card, CardContent, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { t } from '../../i18n';
import { useHomeNotes } from '../../lib/releaseNotes';
import { NoteBody, NoteCover } from './help/NoteBody';

/** Bizim ekibin ana sayfaya koyduğu duyurular; seçilen ana kadar durur, kişi kapatamaz. */
export function HomeNotes() {
  const items = useHomeNotes().data?.items ?? [];
  if (!items.length) return null;
  return (
    <Stack component="section" aria-label={t('Duyurular')} spacing={2} sx={{ mb: 3 }}>
      {items.map((n) => (
        <Card key={n.id}>
          <CardContent>
            <Typography variant="h6" component="h2" sx={{ overflowWrap: 'anywhere' }}>
              {n.title}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
              {n.summary}
            </Typography>
            {/* Alçak tutulur: altındaki günün rakamları aşağı itilmesin. */}
            <NoteCover url={n.coverUrl} height={180} />
            <NoteBody body={n.body} />
            {n.tryPath && (
              <Box>
                <Button component={RouterLink} to={n.tryPath} variant="outlined" size="small">
                  {t('Dene')}
                </Button>
              </Box>
            )}
          </CardContent>
        </Card>
      ))}
    </Stack>
  );
}
