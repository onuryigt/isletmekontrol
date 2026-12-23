import { Box, Container, Link, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { BRAND, CONTACT_ADDRESS, CONTACT_EMAIL } from '../../config';
import { Logo } from '../auth/AuthShell';
import { hasBlanks, LEGAL_VERSION, type LegalSection, type LegalText, PRIVACY_NOTICE, TERMS } from './texts';
import { t } from '../../i18n';

/** Metin yayımlanana kadar yerinde duran kısa bilgi. Tanıtım sitesindekiyle aynı sözler (`apps/site/kur.cjs`). */
function interimSections(terms: boolean): LegalSection[] {
  return [
    terms
      ? { heading: t('Koşullar şirket kurulunca yayımlanacak'), paragraphs: [t('Roof POS’un şirketi kuruluş aşamasında. Kullanım koşulları şirket kurulunca bu sayfada yayımlanacak.')] }
      : { heading: t('Aydınlatma metni şirket kurulunca yayımlanacak'), paragraphs: [t('Roof POS’un şirketi kuruluş aşamasında. Kişisel verilerle ilgili aydınlatma metni şirket kurulunca bu sayfada yayımlanacak.')] },
    ...(terms ? [] : [{ heading: t('Bize yazarsanız'), paragraphs: [t('E-posta adresinizi yalnız size yanıt vermek için kullanırız.')] }]),
    { heading: t('Deneme ortamı'), paragraphs: [t('Şu an açık olan bir deneme ortamıdır. Ekranları gezmek ve örnek bilgilerle denemek içindir. Gerçek müşteri bilgisi girilmez.')] },
  ];
}

/**
 * Herkese açık yasal metin sayfası. İki metinden birinde doldurulmamış yer varken
 * taslak gösterilmez; boşluklar dolunca asıl metin kendiliğinden gelir.
 */
export function LegalPage({ doc, docs = [TERMS, PRIVACY_NOTICE] }: { doc: LegalText; docs?: LegalText[] }) {
  const terms = doc.path === TERMS.path;
  const other = docs.find((d) => d.path !== doc.path)!;
  const interim = hasBlanks(...docs);
  return (
    <Box sx={{ minHeight: '100dvh', bgcolor: 'background.default', py: { xs: 3, sm: 6 } }}>
      <Container maxWidth="md">
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 3 }}>
          <Logo size={32} />
          <Typography variant="h6" component="div">
            {BRAND}
          </Typography>
        </Stack>
        <Typography variant="h4" component="h1" sx={{ mb: interim ? 4 : 1 }}>
          {doc.title}
        </Typography>
        {!interim && (
          <Typography color="text.secondary" sx={{ mb: 4 }}>
            {t('Sürüm:')}{' '}{LEGAL_VERSION}
          </Typography>
        )}
        <Stack spacing={3}>
          {(interim ? interimSections(terms) : doc.sections).map((s) => (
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
          {interim && (
            <Box component="section">
              <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
                {t('İletişim')}
              </Typography>
              <Link href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</Link>
              <Typography sx={{ mt: 1 }}>{CONTACT_ADDRESS}</Typography>
            </Box>
          )}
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
