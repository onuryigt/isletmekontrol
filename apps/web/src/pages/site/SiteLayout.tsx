import MenuIcon from '@mui/icons-material/Menu';
import {
  alpha,
  AppBar,
  Box,
  Button,
  Container,
  Divider,
  Drawer,
  IconButton,
  Link,
  List,
  ListItemButton,
  ListItemText,
  Stack,
  Toolbar,
  Typography,
} from '@mui/material';
import { type ReactNode, useEffect, useState } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';

import { brandColors } from '../../design/tokens';
import { BRAND } from '../../config';
import { useSession } from '../../lib/session';
import { Logo } from '../auth/AuthShell';
import { PRIVACY_NOTICE, TERMS } from '../legal/texts';

const NAV = [
  { label: 'Özellikler', to: '/#ozellikler' },
  { label: 'Kimler için', to: '/#kimler-icin' },
  { label: 'Fiyatlar', to: '/fiyatlar' },
  { label: 'Sorular', to: '/#sss' },
];

/** Herkese açık tanıtım sayfalarının üst menüsü ve alt bilgisi. */
export function SiteLayout({ children }: { children: ReactNode }) {
  const { token } = useSession();
  const [open, setOpen] = useState(false);
  const { pathname, hash } = useLocation();

  const home = pathname === '/';

  // Menüdeki "/#ozellikler" gibi bağlantılar ilgili bölüme kaydırır; çapasız sayfa başından açılır.
  useEffect(() => {
    const id = decodeURIComponent(hash.replace(/^#/, ''));
    const frame = requestAnimationFrame(() => {
      const el = id ? document.getElementById(id) : null;
      if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
      else if (!id && typeof window.scrollTo === 'function') window.scrollTo(0, 0);
    });
    return () => cancelAnimationFrame(frame);
  }, [pathname, hash]);

  return (
    <Box sx={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', bgcolor: 'background.paper' }}>
      <AppBar position={home ? 'absolute' : 'sticky'} sx={home ? {
        top: { xs: 10, md: 24 }, color: 'white', bgcolor: 'transparent', boxShadow: 'none', border: 'none',
        '& .MuiButton-root': { borderRadius: 99, px: 2, minHeight: 44 },
        '& .MuiButton-contained': { bgcolor: 'white', color: brandColors.graphite, '&:hover': { bgcolor: brandColors.mint } },
        '& .MuiButton-text:hover, & .MuiIconButton-root:hover': { bgcolor: 'rgba(255,255,255,.14)' },
      } : { borderBottom: 1, borderColor: 'divider', bgcolor: (t) => alpha(t.palette.background.paper, 0.92), backdropFilter: 'blur(8px)' }}>
        <Container maxWidth="lg">
          <Toolbar disableGutters sx={{ gap: 2, ...(home && {
            px: { xs: 1, sm: 2 }, display: { lg: 'grid' }, gridTemplateColumns: '1fr auto 1fr',
          }) }}>
            <Stack direction="row" spacing={1.25} alignItems="center" component={RouterLink} to="/" sx={{ color: 'inherit', textDecoration: 'none', flexGrow: 1 }} aria-label={`${BRAND} ana sayfa`}>
              <Logo size={32} />
              <Typography variant="h6" component="span" sx={{ fontSize: home ? 20 : 16, lineHeight: 1.1 }}>
                {BRAND}
              </Typography>
            </Stack>
            <Stack component="nav" aria-label="Ana menü" direction="row" spacing={0.5} sx={{ display: { xs: 'none', md: 'flex' } }}>
              {NAV.map((n) => (
                <Button key={n.to} component={RouterLink} to={n.to} color="inherit">
                  {n.label}
                </Button>
              ))}
            </Stack>
            <Stack direction="row" spacing={1} sx={{ justifySelf: 'end', display: { xs: 'none', sm: 'flex' } }}>
              {token ? (
                <Button component={RouterLink} to="/panel" variant="contained">
                  Panele git
                </Button>
              ) : (
                <>
                  <Button component={RouterLink} to="/giris" color="inherit">
                    Giriş yap
                  </Button>
                  <Button component={RouterLink} to="/kayit" variant="contained">
                    Ücretsiz deneyin
                  </Button>
                </>
              )}
            </Stack>
            <IconButton color="inherit" aria-label="Menüyü aç" onClick={() => setOpen(true)} sx={{ display: { md: 'none' } }}>
              <MenuIcon />
            </IconButton>
          </Toolbar>
        </Container>
      </AppBar>

      <Drawer anchor="right" open={open} onClose={() => setOpen(false)}>
        <Box sx={{ width: 260 }} role="presentation" onClick={() => setOpen(false)}>
          <List component="nav" aria-label="Mobil menü">
            {NAV.map((n) => (
              <ListItemButton key={n.to} component={RouterLink} to={n.to}>
                <ListItemText primary={n.label} />
              </ListItemButton>
            ))}
            <Divider sx={{ my: 1 }} />
            {token ? (
              <ListItemButton component={RouterLink} to="/panel">
                <ListItemText primary="Panele git" />
              </ListItemButton>
            ) : (
              <>
                <ListItemButton component={RouterLink} to="/giris">
                  <ListItemText primary="Giriş yap" />
                </ListItemButton>
                <ListItemButton component={RouterLink} to="/kayit">
                  <ListItemText primary="Ücretsiz deneyin" primaryTypographyProps={{ color: 'primary', fontWeight: 600 }} />
                </ListItemButton>
              </>
            )}
          </List>
        </Box>
      </Drawer>

      <Box component="main" sx={{ flexGrow: 1 }}>
        {children}
      </Box>

      <Box component="footer" sx={{ borderTop: 1, borderColor: 'divider', bgcolor: 'background.default', py: 4, mt: 6 }}>
        <Container maxWidth="lg">
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ sm: 'center' }}>
            <Typography color="text.secondary" variant="body2">
              © {new Date().getFullYear()} {BRAND}
            </Typography>
            <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap component="nav" aria-label="Alt menü">
              <Link component={RouterLink} to="/fiyatlar" color="text.secondary" variant="body2">
                Fiyatlar
              </Link>
              <Link component={RouterLink} to={TERMS.path} color="text.secondary" variant="body2">
                {TERMS.title}
              </Link>
              <Link component={RouterLink} to={PRIVACY_NOTICE.path} color="text.secondary" variant="body2">
                {PRIVACY_NOTICE.title}
              </Link>
              <Link component={RouterLink} to="/giris" color="text.secondary" variant="body2">
                Giriş yap
              </Link>
            </Stack>
          </Stack>
        </Container>
      </Box>
    </Box>
  );
}

/** Sayfa bölümü: başlık, kısa açıklama ve içerik. `id` menüdeki çapalar için. */
export function Section({ id, title, subtitle, children, tinted }: { id?: string; title: string; subtitle?: string; children: ReactNode; tinted?: boolean }) {
  return (
    <Box component="section" id={id} aria-labelledby={id ? `${id}-baslik` : undefined} sx={{ py: { xs: 6, md: 9 }, bgcolor: tinted ? 'background.default' : undefined, scrollMarginTop: 64 }}>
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
