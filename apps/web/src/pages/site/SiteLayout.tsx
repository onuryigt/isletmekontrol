import { readDemo } from '../../components/DemoNotice';
import TvOutlined from '@mui/icons-material/TvOutlined';
import ExtensionOutlined from '@mui/icons-material/ExtensionOutlined';
import AppsRounded from '@mui/icons-material/AppsRounded';
import ArrowUpwardRounded from '@mui/icons-material/ArrowUpwardRounded';
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import CloseRounded from '@mui/icons-material/CloseRounded';
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded';
import HubOutlined from '@mui/icons-material/HubOutlined';
import MenuRounded from '@mui/icons-material/MenuRounded';
import PhoneIphoneOutlined from '@mui/icons-material/PhoneIphoneOutlined';
import PointOfSaleOutlined from '@mui/icons-material/PointOfSaleOutlined';
import StorefrontOutlined from '@mui/icons-material/StorefrontOutlined';
import {
  alpha, Box, Button, ClickAwayListener, Container, IconButton, Link, Stack, Typography, useMediaQuery,
} from '@mui/material';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';

import { BRAND, publicSite } from '../../config';
import { brandColors, darkTokens } from '../../design/tokens';
import { roofStorefront, siteLinks } from '../../lib/roofLinks';
import { useSession } from '../../lib/session';
import { Logo } from '../auth/AuthShell';
import { PRIVACY_NOTICE, TERMS } from '../legal/texts';

const PRODUCTS = [
  { label: 'Tüm ürünler', to: '/urunler', icon: StorefrontOutlined, detail: 'İşletmeniz için araçları keşfedin.' },
  { label: roofStorefront ? 'Örnek kasa' : 'Kasa', to: '/ornek-kasa', icon: PointOfSaleOutlined, detail: 'Örnek bir adisyon oluşturun.' },
  { label: 'Mobil POS', to: '/mobil-pos', icon: PhoneIphoneOutlined, detail: 'Masadan sipariş alın.' },
  { label: 'Yapay zekâ', to: '/yapay-zeka', icon: AutoAwesomeOutlined, detail: 'Örnek menüyü tarayın.' },
  { label: 'İşletme ekranları', to: '/ekranlar', icon: TvOutlined, detail: 'Mutfak, müşteri ve sıra ekranları.' },
  { label: 'Ek modüller', to: '/ek-moduller', icon: ExtensionOutlined, detail: publicSite.showPrices ? 'Modül ücretlerini karşılaştırın.' : 'Modüller ne işe yarar.' },
  { label: 'Entegrasyonlar', to: '/entegrasyonlar', icon: HubOutlined, detail: 'Kasa bağlantılarını inceleyin.' },
  { label: 'Tüm özellikler', to: '/ozellikler', icon: AppsRounded, detail: 'Yönetim araçlarını tanıyın.' },
];

const NAV = [
  { label: 'Kimler için?', to: '/kimler-icin' },
  { label: 'Fiyatlar', to: '/fiyatlar' },
  { label: 'Sıkça sorulan sorular', to: '/sss' },
];

function Wordmark() {
  return (
    <Stack direction="row" spacing={1.25} alignItems="center" component={RouterLink} to="/"
      sx={{ color: 'inherit', textDecoration: 'none', width: 'fit-content' }} aria-label={`${BRAND} ana sayfa`}>
      <Logo size={32} />
      <Typography variant="h6" component="span" sx={{ fontSize: { xs: 17, sm: 20 }, letterSpacing: '-.035em', lineHeight: 1.1 }}>
        {BRAND}
      </Typography>
    </Stack>
  );
}

function CashRegisterLink() {
  return (
    <Button component={RouterLink} to={siteLinks.cashRegister} color="inherit" sx={{ whiteSpace: 'nowrap' }}>
      Kasayı aç
    </Button>
  );
}

function AccountLinks({ signedIn, desktop = false }: { signedIn: boolean; desktop?: boolean }) {
  return (
    <Stack direction="row" gap={1} flexWrap="wrap" sx={{
      justifySelf: 'end',
      ...(roofStorefront && !desktop && { '& > a': { flexGrow: 1 } }),
    }}>
      {roofStorefront && desktop && <CashRegisterLink />}
      {!signedIn && (
        <Button component={RouterLink} to={siteLinks.login} color="inherit">
          {roofStorefront ? 'Panel girişi' : 'Giriş yap'}
        </Button>
      )}
      {(signedIn || !readDemo()) && <Button component={RouterLink} to={signedIn ? siteLinks.panel : siteLinks.signup} variant="contained"
        sx={{ bgcolor: brandColors.saffron, color: brandColors.ink, px: 2.5, '&:hover': { bgcolor: 'white' } }}>
        {signedIn ? 'Panele git' : 'Ücretsiz deneyin'}
      </Button>}
    </Stack>
  );
}

function Navigation({ signedIn }: { signedIn: boolean }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // Ana sitede üçüncü düğmeyi tek satırda tutacak kadar yer olunca tam menüyü göster.
  const desktop = useMediaQuery((theme) => theme.breakpoints.up(roofStorefront ? 1060 : 'md'));
  const close = () => setOpen(false);
  const links = NAV.map(({ label, to }) => (
    <Button key={to} component={RouterLink} to={to} color="inherit">
      {desktop && to === '/sss' ? 'Sorular' : label}
    </Button>
  ));

  return (
    <ClickAwayListener onClickAway={close}>
      <Container component="header" maxWidth="lg"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open) {
            close();
            trigger.current?.focus();
          }
        }}
        onClick={(event) => { if ((event.target as Element).closest('a')) close(); }}
        onBlur={(event) => {
          // Safari dokunma sırasında bağlantı etkinleşmeden önce odağı boşaltabilir.
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close();
        }}
        sx={{
          position: 'fixed', insetInline: 0, top: { xs: 'calc(12px + var(--rp-demo-height, 0px))', md: 'calc(22px + var(--rp-demo-height, 0px))' }, zIndex: 'appBar', color: 'white',
          '& .MuiButton-root, & .MuiIconButton-root': { borderRadius: 99, minHeight: 44 },
          '& .MuiButton-text:hover, & .MuiIconButton-root:hover': { bgcolor: alpha(darkTokens.ink, .12) },
          '& :focus-visible': { outlineColor: brandColors.saffron },
        }}>
        <Box sx={{
          position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          pl: { xs: 1.75, md: 2.5 }, pr: { xs: 1, md: 1.5 }, py: { xs: .75, md: 1.25 },
          borderRadius: '40px', border: 1, borderColor: alpha(darkTokens.ink, .2),
          isolation: 'isolate',
          '&::before': {
            content: '""', position: 'absolute', inset: 0, zIndex: -1, borderRadius: 'inherit',
            bgcolor: alpha(brandColors.ink, .76), backdropFilter: 'blur(22px)',
          },
          boxShadow: `0 6px 30px ${alpha(brandColors.ink, .10)}`,
        }}>
          <Wordmark />
          <Stack component="nav" aria-label={desktop ? 'Ana menü' : 'Mobil menü'} direction="row">
            {roofStorefront && !desktop && <CashRegisterLink />}
            {desktop ? (
              <Button ref={trigger} color="inherit" aria-expanded={open} aria-controls={open ? 'site-links' : undefined}
                endIcon={<ExpandMoreRounded sx={{ transform: open ? 'rotate(180deg)' : undefined }} />}
                onClick={() => setOpen(!open)}>
                Ürünler
              </Button>
            ) : (
              <IconButton ref={trigger} color="inherit" aria-label={open ? 'Menüyü kapat' : 'Menüyü aç'}
                aria-expanded={open} aria-controls={open ? 'site-links' : undefined} onClick={() => setOpen(!open)}>
                {open ? <CloseRounded /> : <MenuRounded />}
              </IconButton>
            )}
            {open && (
              <Stack id="site-links" sx={{
                position: 'absolute', top: 'calc(100% + 10px)', insetInline: 0, mx: 'auto', width: '100%', maxWidth: 680,
                maxHeight: 'calc(var(--rp-screen-height, 100dvh) - 120px)', overflow: 'auto', overscrollBehavior: 'contain',
                p: { xs: 1.25, md: 2 }, borderRadius: '24px', bgcolor: alpha(darkTokens.bg, .88),
                backdropFilter: 'blur(28px) saturate(140%)',
                border: 1, borderColor: darkTokens.line2, boxShadow: `0 18px 54px ${alpha(brandColors.ink, .24)}`,
              }}>
                {roofStorefront && !desktop && (
                  <Box sx={{ mb: 1 }}><AccountLinks signedIn={signedIn} /></Box>
                )}
                <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 1 }}>
                  {PRODUCTS.map(({ label, to, icon: Icon, detail }) => (
                    <Link component={RouterLink} key={to} to={to} underline="none" color="inherit"
                      sx={{ display: 'flex', alignItems: 'center', gap: { xs: 0.75, md: 1.75 }, p: { xs: 1, md: 2 }, minHeight: 60,
                        flexDirection: { xs: 'column', sm: 'row' }, justifyContent: { xs: 'center', sm: 'flex-start' },
                        textAlign: { xs: 'center', sm: 'left' }, bgcolor: alpha(darkTokens.ink, .06),
                        borderRadius: '14px', '&:hover': { bgcolor: darkTokens.surface2 } }}>
                      <Icon sx={{ color: brandColors.saffron }} />
                      <Box component="span">
                        <Typography component="span" fontWeight={600} sx={{ fontSize: { xs: 13, md: 15 } }}>{label}</Typography>
                        {desktop && <Typography component="span" display="block" variant="body2" color={darkTokens.ink2}>{detail}</Typography>}
                      </Box>
                    </Link>
                  ))}
                </Box>
                {!desktop && (
                  <Stack alignItems="flex-start" sx={{ pt: 1, mt: 1, borderTop: 1, borderColor: darkTokens.line2 }}>
                    {links}
                    {!roofStorefront && <Box sx={{ mt: 1 }}><AccountLinks signedIn={signedIn} /></Box>}
                  </Stack>
                )}
              </Stack>
            )}
            {desktop && links}
          </Stack>
          {desktop && <AccountLinks signedIn={signedIn} desktop />}
        </Box>
      </Container>
    </ClickAwayListener>
  );
}

function Footer() {
  const groups = [
    { title: 'Ürünler', links: PRODUCTS },
    { title: 'Keşfedin', links: NAV },
    { title: 'Hesap', links: [
      { label: roofStorefront ? 'Panel girişi' : 'Giriş yap', to: siteLinks.login },
      ...(roofStorefront ? [{ label: 'Kasayı aç', to: siteLinks.cashRegister }] : []),
      ...(!readDemo() ? [{ label: 'Ücretsiz deneyin', to: siteLinks.signup }] : []),
    ] },
  ];
  return (
    <Box component="footer" sx={{ bgcolor: brandColors.ink, color: 'white', pt: { xs: 5, md: 9 }, pb: 3 }}>
      <Container component="nav" aria-label="Alt menü" maxWidth="lg"
        sx={{ '& .MuiLink-root': { color: darkTokens.ink2, '&:hover': { color: brandColors.saffron } } }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: '2fr repeat(3, 1fr)' }, gap: 4, pb: 5 }}>
          <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}><Wordmark /></Box>
          {groups.map(({ title, links }) => (
            <Stack key={title} gap={1.25} alignItems="flex-start" sx={{ gridRow: { xs: links === PRODUCTS ? 'span 2' : 'auto', md: 'auto' } }}>
              <Typography fontWeight={600} mb={.75}>{title}</Typography>
              {links.map(({ to, label }) => (
                <Link key={to} component={RouterLink} to={to} variant="body2" underline="hover">{label}</Link>
              ))}
            </Stack>
          ))}
        </Box>
        <Stack direction="row" gap={2} alignItems="center" flexWrap="wrap" sx={{ pt: 3, borderTop: 1, borderColor: darkTokens.line }}>
          <Typography variant="body2" color={darkTokens.ink3} mr="auto">© {new Date().getFullYear()} {BRAND}</Typography>
          {[TERMS, PRIVACY_NOTICE].map(({ title, path }) => (
            <Link key={path} component={RouterLink} to={path} variant="body2" underline="hover">{title}</Link>
          ))}
          <IconButton component={RouterLink} to="#" aria-label="Sayfa başına dön" color="inherit"
            sx={{ border: 1, borderColor: darkTokens.line2, borderRadius: '50%', '&:hover': { color: brandColors.saffron } }}>
            <ArrowUpwardRounded fontSize="small" />
          </IconButton>
        </Stack>
      </Container>
    </Box>
  );
}

export function SiteLayout({ children }: { children: ReactNode }) {
  const { token } = useSession();
  const { pathname, hash, key } = useLocation();

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const el = document.getElementById(hash.slice(1));
      if (el) el.scrollIntoView?.({ behavior: 'instant', block: 'start' });
      else window.scrollTo?.(0, 0);
    });
    return () => cancelAnimationFrame(frame);
  }, [pathname, hash, key]);

  return (
    <Box sx={{ minHeight: 'var(--rp-screen-height, 100dvh)', display: 'flex', flexDirection: 'column', bgcolor: 'background.paper' }}>
      <Navigation key={key} signedIn={!!token} />
      <Box component="main" sx={{ flexGrow: 1, '& section[id]': { scrollMarginTop: { xs: 84, md: 108 } }, pt: pathname === '/' ? 0 : { xs: 10, md: 13 } }}>
        {children}
      </Box>
      <Footer />
    </Box>
  );
}

/** Sayfa bölümü: başlık, kısa açıklama ve içerik. `id` menüdeki çapalar için. */
export function Section({ id, title, subtitle, children, tinted }: { id?: string; title: string; subtitle?: string; children: ReactNode; tinted?: boolean }) {
  return (
    <Box component="section" id={id} aria-labelledby={id ? `${id}-baslik` : undefined} sx={{ py: { xs: 6, md: 9 }, bgcolor: tinted ? 'background.default' : undefined, scrollMarginTop: 108 }}>
      <Container maxWidth="lg">
        <Box sx={{ textAlign: 'center', maxWidth: 720, mx: 'auto', mb: { xs: 4, md: 6 } }}>
          <Typography variant="h4" component="h2" id={id ? `${id}-baslik` : undefined} sx={{ fontSize: { xs: '2rem', md: '3rem' }, letterSpacing: '-.04em', lineHeight: 1.05 }}>
            {title}
          </Typography>
          {subtitle && (
            <Typography color="text.secondary" sx={{ mt: 1.5, fontSize: { md: '1.1rem' } }}>
              {subtitle}
            </Typography>
          )}
        </Box>
        {children}
      </Container>
    </Box>
  );
}
