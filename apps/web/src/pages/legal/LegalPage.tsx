import { Alert, Box, Container, Link, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { BRAND } from '../../config';
import { Logo } from '../auth/AuthShell';
import { LEGAL_VERSION, type LegalText, PRIVACY_NOTICE, TERMS } from './texts';
import { t } from '../../i18n';

/** Herkese açık yasal metin sayfası. Metinler TASLAK; avukat incelemesi gerekiyor. */
export function LegalPage({ doc }: { doc: LegalText }) {
  const other = doc === TERMS ? PRIVACY_NOTICE : TERMS;
  return (
    <Box sx={{ minHeight: '100dvh', bgcolor: 'background.default', py: { xs: 3, sm: 6 } }}>
      <Container maxWidth="md">
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 3 }}>
          <Logo size={32} />
          <Typography variant="h6" component="div">
            {BRAND}
          </Typography>
        </Stack>
        <Alert severity="warning" sx={{ mb: 3 }}>
          <strong>{t('TASLAK.')}</strong>{' '}{t('Bu metin henüz avukat incelemesinden geçmedi; köşeli parantezli yerler şirket bilgileriyle doldurulacak. Yayına alınmadan önce güncellenecek.')}
        </Alert>
        <Typography variant="h4" component="h1" sx={{ mb: 1 }}>
          {doc.title}
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 4 }}>
          {t('Sürüm:')}{' '}{LEGAL_VERSION}
        </Typography>
        <Stack spacing={3}>
          {doc.sections.map((s) => (
            <Box component="section" key={s.heading}>
              <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
                {s.heading}
              </Typography>
              {s.paragraphs.map((p, i) => (
                <Typography key={i} sx={{ mb: 1.5 }}>
                  {p}
                </Typography>
              ))}
            </Box>
          ))}
        </Stack>
        <Typography sx={{ mt: 4 }} color="text.secondary">
          {t('Ayrıca bakın:')}{' '}
          <Link component={RouterLink} to={other.path}>
            {other.title}
          </Link>
        </Typography>
      </Container>
    </Box>
  );
}
