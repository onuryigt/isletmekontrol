import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import LockIcon from '@mui/icons-material/LockOutlined';
import ManageAccountsIcon from '@mui/icons-material/ManageAccountsOutlined';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActiveOutlined';
import PhoneIphoneIcon from '@mui/icons-material/PhoneIphoneOutlined';
import PointOfSaleIcon from '@mui/icons-material/PointOfSaleOutlined';
import StorefrontIcon from '@mui/icons-material/StorefrontOutlined';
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
import type { ReactElement } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { Plans } from '../../api/types';
import { BRAND } from '../../config';
import { usePageMeta } from '../../lib/pageMeta';
import { AUDIENCES, faq, FEATURES, type FaqItem, type FeatureIcon, STEPS } from './content';
import { freeMonthsText, lira, lowestPerBranch, tierLabel, usePlans } from './pricing';
import { RegisterSample } from './RegisterSample';
import { brandColors } from '../../design/tokens';
import { Section, SiteLayout } from './SiteLayout';

const ICONS: Record<FeatureIcon, ReactElement> = {
  branches: <StorefrontIcon />,
  staff: <GroupsIcon />,
  sales: <PointOfSaleIcon />,
  cost: <InsightsIcon />,
  target: <NotificationsActiveIcon />,
  mobile: <PhoneIphoneIcon />,
  roles: <ManageAccountsIcon />,
  privacy: <LockIcon />,
};

export const LANDING_DESCRIPTION =
  'Kafe ve restoranınızda sipariş alın, adisyon bölün ve ödemeleri takip edin. Vardiyaları ve şubelerinizi tek yerden yönetin.';

export function trialLine(p: Plans | undefined): string {
  return p ? `${p.trialDays} gün ücretsiz, kart bilgisi istemiyoruz.` : 'Ücretsiz deneyin, kart bilgisi istemiyoruz.';
}

/** Herkese açık ana sayfa. Oturumu olmayan ziyaretçi "/" adresinde bunu görür. */
export function LandingPage() {
  const plans = usePlans();
  const p = plans.data;
  usePageMeta({ title: `${BRAND}: işletme ve şube yönetimi`, description: LANDING_DESCRIPTION, path: '/' });

  return (
    <SiteLayout>
      <Hero p={p} />

      <Section id="ozellikler" title="Bugün şubelerde neler oluyor?" subtitle="Satışları karşılaştırın, vardiyaları planlayın ve günün maliyetini izleyin.">
        <Grid container spacing={2.5}>
          {FEATURES.map((f) => (
            <Grid key={f.title} size={{ xs: 12, sm: 6, md: 3 }}>
              <Box sx={{ pt: 2.5, borderTop: 1, borderColor: 'divider' }}>
                <Avatar sx={{ bgcolor: 'transparent', color: 'primary.main', mb: 2, width: 28, height: 32 }} aria-hidden>
                  {ICONS[f.icon]}
                </Avatar>
                <Typography variant="h6" component="h3" sx={{ fontSize: '1.2rem', mb: 1 }}>
                  {f.title}
                </Typography>
                <Typography color="text.secondary" fontSize={15}>
                  {f.text}
                </Typography>
              </Box>
            </Grid>
          ))}
        </Grid>
      </Section>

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

      <Section id="nasil-baslanir" title="Üç adımda başlayın">
        <Grid container spacing={3}>
          {STEPS.map((s, i) => (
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

      <Section id="fiyat" title="Şubenize göre fiyatlandırma" subtitle="Şube sayınızı seçin, aylık ve yıllık ücretleri karşılaştırın." tinted>
        <PriceTeaser p={p} />
      </Section>

      <Section id="sss" title="Sıkça sorulanlar">
        <Faq items={faq(p)} />
      </Section>

      <Container maxWidth="md">
        <Box sx={{ textAlign: 'center', p: { xs: 4, md: 6 }, borderRadius: '32px', bgcolor: brandColors.graphite, color: 'white' }}>
          <Typography variant="h4" component="h2" sx={{ fontSize: { xs: '1.5rem', md: '2rem' } }}>
            Bugün başlayın
          </Typography>
          <Typography sx={{ mt: 1.5, opacity: 0.9 }}>{trialLine(p)}</Typography>
          <Button component={RouterLink} to="/kayit" variant="contained" color="inherit" size="large" sx={{ mt: 3, borderRadius: 99, color: brandColors.ink, bgcolor: brandColors.mint, '&:hover': { bgcolor: 'white' } }}>
            Ücretsiz hesap açın
          </Button>
        </Box>
      </Container>
    </SiteLayout>
  );
}

function Hero({ p }: { p: Plans | undefined }) {
  return (
    <Box component="section" sx={{ p: { xs: 0.75, md: 1.5 }, pb: 0, textAlign: 'center' }}>
      <Box sx={{
        position: 'relative', isolation: 'isolate', pt: { xs: 12, sm: 16, lg: 18 }, px: { xs: 1.5, sm: 4 },
        '&::before': {
          content: '""', position: 'absolute', inset: 0, bottom: { xs: 95, sm: 78 }, zIndex: -1,
          borderRadius: { xs: '20px', md: '32px' }, backgroundColor: brandColors.graphite,
          backgroundImage: 'linear-gradient(180deg,rgba(7,12,9,.60),rgba(7,12,9,.20) 54%,transparent),url(/kafe.webp)',
          backgroundSize: 'cover', backgroundPosition: { xs: '78% bottom', md: 'center bottom' },
        },
      }}>
        <Typography variant="h1" sx={{
          color: 'white', fontSize: { xs: 'clamp(41px, 12vw, 62px)', sm: 'clamp(48px, 8.7vw, 98px)' }, textWrap: 'balance', fontWeight: 530, letterSpacing: '-.055em', lineHeight: 1.02,
        }}>
          Siparişten<Box component="br" sx={{ display: { xs: 'block', sm: 'none' } }} /> gün sonuna,<br />
          <Box component="em" sx={{ color: brandColors.mint, fontFamily: 'Georgia, "Times New Roman", serif', fontWeight: 400 }}>
            tek ekranda.
          </Box>
        </Typography>
        <Typography sx={{ mt: 2.5, fontSize: { xs: 16, md: 19 }, fontWeight: 450, color: 'white', textWrap: 'balance' }}>
          Kafe ve restoranınız için sipariş, ödeme ve şube yönetimi.
        </Typography>
        <Stack direction="row" useFlexGap flexWrap="wrap" justifyContent="center" gap={1.25} sx={{
          mt: 3.5, '& .MuiButton-root': { borderRadius: 99, minHeight: 50, px: { xs: 1.5, sm: 3 }, fontSize: { xs: 14, sm: 16 }, '@media(max-width: 360px)': { width: '100%' } },
        }}>
          <Button component={RouterLink} to="/kayit" variant="contained" endIcon={<ArrowForwardIcon />}
            sx={{ bgcolor: brandColors.mint, color: brandColors.ink, '&:hover': { bgcolor: 'white' } }}>Ücretsiz deneyin</Button>
          <Button component={RouterLink} to="/fiyatlar" variant="outlined"
            sx={{ color: 'white', bgcolor: 'rgba(0,0,0,.22)', borderColor: 'rgba(255,255,255,.6)', '&:hover': { color: 'white', bgcolor: 'rgba(255,255,255,.12)', borderColor: 'white' } }}>
            Fiyatları görün
          </Button>
        </Stack>
        <Typography variant="body2" sx={{ mt: 1.5, color: 'white' }}>{trialLine(p)}</Typography>
        <Box sx={{
          maxWidth: 830, mx: 'auto', mt: { xs: 4, md: 6 }, p: { xs: '5px', sm: '12px' },
          bgcolor: '#090a09', borderRadius: { xs: '28px', sm: '36px' }, border: '2px solid #626460',
          boxShadow: '0 22px 42px -15px rgba(0,0,0,.36)',
        }}>
          <RegisterSample />
        </Box>
      </Box>
      <Typography color="text.secondary" sx={{ mt: 4, px: 2, textWrap: 'balance' }}>
        Örnek kasayı deneyin. Ürüne dokunarak ekleyin, adisyondan azaltın. Gerçek sipariş oluşmaz.
      </Typography>
    </Box>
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
        Kendi fiyatınızı hesaplayın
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
