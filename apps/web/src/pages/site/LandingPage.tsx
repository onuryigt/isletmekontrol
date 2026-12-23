import { readDemo } from '../../components/DemoNotice';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Avatar,
  Box,
  Button,
  Container,
  Grid,
  Stack,
  Typography,
} from '@mui/material';

import { Link as RouterLink } from 'react-router-dom';

import type { Plans } from '../../api/types';
import { BRAND, publicSite } from '../../config';
import { siteLinks } from '../../lib/roofLinks';
import { usePageMeta } from '../../lib/pageMeta';
import { AUDIENCES, faq, type FaqItem, DEMO_STEPS, STEPS } from './content';
import { freeMonthsText, lira, lowestPerBranch, priceMail, tierLabel, usePlans } from './pricing';
import { RegisterSample } from './RegisterSample';
import { brandColors } from '../../design/tokens';
import { Section, SiteLayout } from './SiteLayout';

import { StorefrontHero } from './StorefrontHero';
import { AiStory } from './AiStory';
import { DisplayShowcase } from './DisplayShowcase';
import { IntegrationGallery } from './IntegrationGallery';
import { MobileShowcase } from './MobileShowcase';
import { ProductDirectory } from './ProductDirectory';

export const LANDING_DESCRIPTION =
  'Kafe ve restoranınızda sipariş alın, adisyon bölün ve ödemeleri takip edin. Vardiyaları ve şubelerinizi tek yerden yönetin.';

export function trialLine(p: Plans | undefined): string {
  return p ? `${p.trialDays} gün ücretsiz, kart bilgisi istemiyoruz.` : 'Ücretsiz deneyin, kart bilgisi istemiyoruz.';
}

/** Herkese açık ana sayfa. Oturumu olmayan ziyaretçi "/" adresinde bunu görür. */
export const sitePages = {
  '/urunler': 'Tüm ürünler',
  '/ozellikler': 'Tüm özellikler',
  '/entegrasyonlar': 'Entegrasyonlar',
  '/ornek-kasa': 'Örnek kasa',
  '/mobil-pos': 'Mobil POS',
  '/yapay-zeka': 'Yapay zekâ ile kurulum',
  '/ekranlar': 'İşletme ekranları',
  '/kimler-icin': 'İşletme türleri',
  '/sss': 'Sıkça sorulan sorular',
} as const;

type SitePath = keyof typeof sitePages;
export const sitePaths = Object.keys(sitePages) as SitePath[];

export function LandingPage({ page }: { page?: SitePath }) {
  const plans = usePlans();
  const p = plans.data;
  usePageMeta({
    title: page ? sitePages[page] : `${BRAND}: işletme ve şube yönetimi`,
    description: LANDING_DESCRIPTION, path: page ?? '/',
  });

  const sections = {
    '/urunler': <ProductDirectory />,
    '/ozellikler': <ProductDirectory />,
    '/entegrasyonlar': <IntegrationGallery />,
    '/mobil-pos': <MobileShowcase />,
    '/yapay-zeka': <AiStory />,
    '/ekranlar': <DisplayShowcase />,
    '/ornek-kasa': (
      <Section id="kasa" title="Bir masayı siz yönetin." subtitle="Menüden ürün seçin, adisyondan çıkarın veya hesabı bölün. Bu örnek kasada gerçek sipariş ve ödeme oluşmaz.">
        <Box sx={{ maxWidth: 920, mx: 'auto' }}>
          <RegisterSample />
        </Box>
      </Section>
    ),
    '/kimler-icin': (
      <Box component="section" aria-labelledby="sektorler" id="kimler-icin" sx={{ py: { xs: 5, md: 10 }, bgcolor: 'background.default' }}>
        <Container maxWidth="lg" sx={{ display: 'grid', gridTemplateColumns: { md: '1fr 1fr' }, gap: { xs: 4, md: 9 }, alignItems: 'center' }}>
          <Box component="img" loading="lazy" src="/servis.webp" alt="Kafede kahve servisi"
            sx={{ width: '100%', aspectRatio: { xs: '3/2', md: '1' }, objectFit: 'cover', borderRadius: '28px' }} />
          <Box>
            <Typography variant="h2" id="sektorler" sx={{ fontSize: { xs: 36, md: 54 }, letterSpacing: '-.04em', mb: 3 }}>
              Kimler için?
            </Typography>
            {AUDIENCES.map((a, index) => (
              <Accordion key={a.title} defaultExpanded={index === 0} disableGutters elevation={0}
                sx={{ bgcolor: 'transparent', borderTop: 1, borderColor: 'divider', '&::before': { display: 'none' } }}>
                <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ minHeight: 66, px: 0 }}>
                  <Typography variant="h6" component="span" sx={{ fontSize: { xs: 18, md: 22 } }}>{a.title}</Typography>
                </AccordionSummary>
                <AccordionDetails sx={{ px: 0, pb: 3 }}>
                  <Typography color="text.secondary" fontSize={16}>{a.text}</Typography>
                </AccordionDetails>
              </Accordion>
            ))}
          </Box>
        </Container>
      </Box>
    ),
    '/sss': (
      <Section id="sss" title="Sıkça sorulanlar">
        <Faq items={faq(p, readDemo())} />
      </Section>
    ),
  };

  if (page) return (
    <SiteLayout>
      <Container maxWidth="lg" sx={{ py: 2 }}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <Button component={RouterLink} to="/">Ana sayfa</Button>
          <Typography aria-hidden color="text.secondary">/</Typography>
          <Typography component="h1" fontWeight={650}>{sitePages[page]}</Typography>
        </Stack>
      </Container>
      {sections[page]}
    </SiteLayout>
  );

  return (
    <SiteLayout>
      <StorefrontHero trial={trialLine(p)} />
      {sections['/ornek-kasa']}
      {sections['/mobil-pos']}
      {sections['/yapay-zeka']}
      {sections['/ekranlar']}
      {sections['/urunler']}
      {sections['/entegrasyonlar']}
      {sections['/kimler-icin']}

      <Section id="nasil-baslanir" title="Üç adımda başlayın">
        <Grid container spacing={3}>
          {(readDemo() ? DEMO_STEPS : STEPS).map((s, i) => (
            <Grid key={s.title} size={{ xs: 12, md: 4 }}>
              <Stack direction="row" spacing={2}>
                <Avatar sx={{ bgcolor: 'primary.main',color:'primary.contrastText',fontWeight: 700 }} aria-hidden>
                  {i + 1}
                </Avatar>
                <Box>
                  <Typography variant="h6" component="h3" sx={{ fontSize: '1.2rem' }}>
                    {s.title}
                  </Typography>
                  <Typography color="text.secondary" fontSize={15} sx={{ mt: 0.5 }}>
                    {s.text}
                  </Typography>
                </Box>
              </Stack>
            </Grid>
          ))}
        </Grid>
      </Section>

      <Section id="fiyat" tinted {...(publicSite.showPrices
        ? { title: 'Şubenize göre fiyatlandırma', subtitle: 'Şube sayınızı seçin, aylık ve yıllık ücretleri karşılaştırın.' }
        : { title: 'Fiyat için bize yazın', subtitle: 'Fiyatları henüz yayımlamadık. Şube sayınızı ve istediğiniz modülleri yazın, yanıtlayalım.' })}>
        {publicSite.showPrices ? <PriceTeaser p={p} /> : (
          <Box sx={{ textAlign: 'center' }}>
            <Button href={priceMail()} variant="contained" size="large" sx={{ borderRadius: 99 }}>Bize yazın</Button>
          </Box>
        )}
      </Section>

      {sections['/sss']}

      {!readDemo() && <Container maxWidth="md" sx={{ mb: 6 }}>
        <Box sx={{ textAlign: 'center', p: { xs: 4, md: 6 }, borderRadius: '32px', bgcolor: brandColors.ink, color: 'white' }}>
          <Typography variant="h4" component="h2" sx={{ fontSize: { xs: '1.5rem', md: '2rem' } }}>
            Bugün başlayın
          </Typography>
          <Typography sx={{ mt: 1.5, opacity: 0.9 }}>{trialLine(p)}</Typography>
          <Button component={RouterLink} to={siteLinks.signup} variant="contained" color="inherit" size="large" sx={{ mt: 3, borderRadius: 99, color: brandColors.ink, bgcolor: brandColors.saffron, '&:hover': { bgcolor: 'white' } }}>
            Ücretsiz hesap açın
          </Button>
        </Box>
      </Container>}
    </SiteLayout>
  );
}

function cheapestTier(p: Plans): string {
  const low = lowestPerBranch(p);
  const t = p.tiers.find((x) => x.monthlyPerBranchKurus === low) ?? p.tiers[p.tiers.length - 1];
  return tierLabel(t).replace(/^./, (c) => c.toLocaleUpperCase('tr'));
}

function PriceTeaser({ p }: { p: Plans | undefined }) {
  const free = p ? freeMonthsText(p) : null;
  return (
    <Box sx={{ textAlign: 'center' }}>
      {p ? (
        <>
          <Typography color="text.secondary">Şube başına aylık, en düşük</Typography>
          <Typography variant="h3" component="p" sx={{ fontWeight: 800, mt: 0.5 }}>
            {lira(lowestPerBranch(p))}
          </Typography>
          <Typography color="text.secondary" sx={{ mt: 1 }}>
            {cheapestTier(p)}. Tek şube aylık {lira(p.tiers[0].monthlyPerBranchKurus)}. Fiyatlara KDV dahil değildir.{free ? ` ${free}.` : ''}
          </Typography>
        </>
      ) : (
        <Typography color="text.secondary">Güncel fiyatlar fiyat sayfasında.</Typography>
      )}
      <Button component={RouterLink} to="/fiyatlar" variant="contained" size="large" sx={{ mt: 3, borderRadius: 99 }}>
        Fiyatları görün
      </Button>
    </Box>
  );
}

export function Faq({ items }: { items: FaqItem[] }) {
  return (
    <Box sx={{ maxWidth: 820, mx: 'auto' }}>
      {items.map((f) => (
        <Accordion key={f.q} disableGutters elevation={0} sx={{ borderTop: 1, borderColor: 'divider', '& .MuiAccordionSummary-root': { minHeight: 64 }, '&::before': { display: 'none' } }}>
          <AccordionSummary expandIcon={<ExpandMoreIcon />}>
            <Typography component="span" fontSize={17} fontWeight={550}>
              {f.q}
            </Typography>
          </AccordionSummary>
          <AccordionDetails>
            <Typography color="text.secondary">{f.a}</Typography>
          </AccordionDetails>
        </Accordion>
      ))}
    </Box>
  );
}
