import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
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
  Card,
  CardContent,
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
import {brandColors} from '../../design/tokens';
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
  'İşletmelerinizi ve şubelerinizi tek yerden yönetin: vardiya, giriş-çıkış, görev ve izin; her kasadan satış, günlük ciro ve personel maliyeti, hedefler ve uyarılar.';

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

      <Section id="ozellikler" title="Şubelerinizde bugün neler oluyor?" subtitle="Satışları karşılaştırın, vardiyaları planlayın ve günün maliyetini izleyin.">
        <Grid container spacing={2.5}>
          {FEATURES.map((f) => (
            <Grid key={f.title} size={{ xs: 12, sm: 6, md: 3 }}>
              <Card sx={{ height: '100%', borderRadius: 3 }}>
                <CardContent>
                  <Avatar sx={{ bgcolor: t=>t.palette.ds.accentSoft, color:'primary.main', mb: 2, width: 44, height: 44, borderRadius:'12px' }} aria-hidden>
                    {ICONS[f.icon]}
                  </Avatar>
                  <Typography variant="h6" component="h3" sx={{ fontSize: '1.05rem', mb: 1 }}>
                    {f.title}
                  </Typography>
                  <Typography color="text.secondary" variant="body2">
                    {f.text}
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      </Section>

      <Section id="kimler-icin" title="Kimler için?" subtitle="Personeli ve birden çok noktası olan, işini telefondan da takip etmek isteyen işletmeler için." tinted>
        <Grid container spacing={2.5}>
          {AUDIENCES.map((a) => (
            <Grid key={a.title} size={{ xs: 12, sm: 6, md: 3 }}>
              <Box sx={{ p: 3, height: '100%', borderRadius: 3, bgcolor: 'background.paper', border: 1, borderColor: 'divider' }}>
                <Typography variant="h6" component="h3" sx={{ fontSize: '1.05rem', mb: 1 }}>
                  {a.title}
                </Typography>
                <Typography color="text.secondary" variant="body2">
                  {a.text}
                </Typography>
              </Box>
            </Grid>
          ))}
        </Grid>
      </Section>

      <Section id="nasil-baslanir" title="Üç adımda başlayın">
        <Grid container spacing={3}>
          {STEPS.map((s, i) => (
            <Grid key={s.title} size={{ xs: 12, md: 4 }}>
              <Stack direction="row" spacing={2}>
                <Avatar sx={{ bgcolor: 'primary.main',color:'primary.contrastText',fontWeight: 700 }} aria-hidden>
                  {i + 1}
                </Avatar>
                <Box>
                  <Typography variant="h6" component="h3" sx={{ fontSize: '1.05rem' }}>
                    {s.title}
                  </Typography>
                  <Typography color="text.secondary" variant="body2" sx={{ mt: 0.5 }}>
                    {s.text}
                  </Typography>
                </Box>
              </Stack>
            </Grid>
          ))}
        </Grid>
      </Section>

      <Section id="fiyat" title="Şube başına, açık fiyat" subtitle="Gizli ücret ya da kurulum bedeli yok. Şube sayısı arttıkça şube başı ücret düşer." tinted>
        <PriceTeaser p={p} />
      </Section>

      <Section id="sss" title="Sıkça sorulanlar">
        <Faq items={faq(p)} />
      </Section>

      <Container maxWidth="md">
        <Box sx={{ textAlign: 'center', p: { xs: 4, md: 6 }, borderRadius: 4, bgcolor: 'primary.main', color: 'primary.contrastText' }}>
          <Typography variant="h4" component="h2" sx={{ fontSize: { xs: '1.5rem', md: '2rem' } }}>
            Bugün başlayın
          </Typography>
          <Typography sx={{ mt: 1.5, opacity: 0.9 }}>{trialLine(p)}</Typography>
          <Button component={RouterLink} to="/kayit" variant="contained" color="inherit" size="large" sx={{ mt: 3, color: 'text.primary', bgcolor: 'background.paper', '&:hover': { bgcolor: 'background.default' } }}>
            Ücretsiz hesap açın
          </Button>
        </Box>
      </Container>
    </SiteLayout>
  );
}

function Hero({ p }: { p: Plans | undefined }) {
  return <Box component="section" sx={{pt:{xs:5,md:10},pb:{xs:6,md:11},bgcolor:'background.default',borderBottom:1,borderColor:'divider'}}>
    <Container maxWidth="lg" sx={{display:'grid',gridTemplateColumns:{xs:'minmax(0,1fr)',md:'minmax(0, 0.82fr) minmax(0,1.18fr)'},gap:{xs:4,md:5},alignItems:'center'}}>
      <Box>
        <Typography variant="h1" component="h1" sx={{fontWeight:650,fontSize:{xs:'clamp(40px,10vw,60px)',md:'clamp(48px,4.6vw,68px)'},lineHeight:1.02,letterSpacing:'-.045em'}}>
          Siparişten<br/>gün sonuna,<br/><Box component="span" sx={{color:'primary.main'}}>tek ekranda.</Box>
        </Typography>
        <Typography color="text.secondary" sx={{mt:2.5,fontSize:{xs:16,md:18},maxWidth:425}}>
          Masadan sipariş alın, adisyonu bölün, kasayı kapatın. Tüm şubelerinizin satışlarını ve vardiyalarını aynı panelden takip edin.
        </Typography>
        <Stack direction="row" useFlexGap flexWrap="wrap" gap={1} sx={{mt:3}}>
          <Button component={RouterLink} to="/kayit" variant="contained" size="large"
            sx={{bgcolor:brandColors.mint,color:brandColors.ink,'&:hover':{bgcolor:brandColors.ink,color:brandColors.mint}}}>Ücretsiz deneyin</Button>
          <Button component={RouterLink} to="/fiyatlar" variant="outlined" size="large">Fiyatları görün</Button>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center" sx={{mt:2,color:'text.secondary'}}>
          <CheckCircleIcon fontSize="small" color="success" aria-hidden />
          <Typography variant="body2">{trialLine(p)}</Typography>
        </Stack>
      </Box>
      <Box>
        <RegisterSample/>
        <Typography align="center" variant="body2" color="text.secondary" sx={{mt:2}}>Ürüne dokunarak ekleyin, adisyondan azaltın. Gerçek sipariş oluşmaz.</Typography>
      </Box>
    </Container>
  </Box>;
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
      <Button component={RouterLink} to="/fiyatlar" variant="contained" size="large" sx={{ mt: 3 }}>
        Kendi fiyatınızı hesaplayın
      </Button>
    </Box>
  );
}

export function Faq({ items }: { items: FaqItem[] }) {
  return (
    <Box sx={{ maxWidth: 820, mx: 'auto' }}>
      {items.map((f) => (
        <Accordion key={f.q} disableGutters variant="outlined" sx={{ '&:not(:last-of-type)': { borderBottom: 0 }, '&::before': { display: 'none' } }}>
          <AccordionSummary expandIcon={<ExpandMoreIcon />}>
            <Typography component="h3" fontWeight={600}>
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
