import { readDemo } from '../../components/DemoNotice';
import { useState } from 'react';
import { Box, Button, ButtonBase, Dialog, DialogContent, DialogTitle, IconButton, Stack, Typography } from '@mui/material';
import ArrowForward from '@mui/icons-material/ArrowForwardRounded';
import Close from '@mui/icons-material/CloseRounded';
import ZoomIn from '@mui/icons-material/ZoomInRounded';
import { Link } from 'react-router-dom';
import { siteLinks } from '../../lib/roofLinks';
import { brandColors, storefrontShade } from '../../design/tokens';

export function StorefrontHero({ trial }: { trial: string }) {
  const [zoom, setZoom] = useState(false);
  return (
    <Box component="section" sx={{
      position: 'relative', isolation: 'isolate', overflow: 'hidden', m: { xs: .75, md: 1.5 },
      bgcolor: brandColors.ink, color: 'white', borderRadius: { xs: '22px', md: '34px' },
      display: 'flex', flexDirection: { xs: 'column', md: 'row' }, alignItems: 'center',
      minHeight: { md: 'max(580px, 55vw)' },
    }}>
      <Box sx={{
        textAlign: { xs: 'center', md: 'left' }, pt: { xs: '98px', md: '70px' },
        px: { xs: 2.5, md: 0 }, ml: { md: '5%' }, width: { md: '34%' }, zIndex: 1,
      }}>
        <Typography component="h1" variant="h1" sx={{
          fontWeight: 530, fontSize: { xs: 'clamp(42px, 12vw, 68px)', md: '5.42vw' },
          lineHeight: 1.02, letterSpacing: '-.055em', textWrap: 'balance',
        }}>
          Siparişten<br />gün sonuna,<br />
          <Box component="em" sx={{ color: brandColors.saffron, fontFamily: 'Georgia, "Times New Roman", serif', fontWeight: 400 }}>
            tek ekranda.
          </Box>
        </Typography>
        <Typography sx={{ mt: 2.5, fontSize: { xs: 16, md: 'clamp(16px, 1.32vw, 23px)' }, textWrap: 'pretty',
          maxWidth: '36ch', mx: { xs: 'auto', md: 0 }, color: 'rgba(255,255,255,.92)' }}>
          Restoran ve kafeniz için POS sistemi. Siparişi masada alın, mutfağa iletin ve hesabı paylaşın.
        </Typography>
        <Stack direction="row" useFlexGap flexWrap="wrap" justifyContent={{ xs: 'center', md: 'flex-start' }} gap={1} sx={{
          mt: 3.5, '& .MuiButton-root': { minHeight: 48, borderRadius: 99, px: { xs: 1.5, lg: 2.5 }, fontSize: { xs: 14, lg: 16 } },
        }}>
          {!readDemo() && <Button component={Link} to={siteLinks.signup} variant="contained" endIcon={<ArrowForward />}
            sx={{ bgcolor: brandColors.saffron, color: brandColors.ink, '&:hover': { bgcolor: 'white' } }}>Ücretsiz deneyin</Button>}
          <Button component={Link} to="/#kasa" variant="outlined" sx={{ bgcolor: 'rgba(255,255,255,.1)', color: 'white',
            borderColor: 'rgba(255,255,255,.5)', backdropFilter: 'blur(14px)',
            '&:hover': { color: 'white', bgcolor: 'rgba(255,255,255,.2)', borderColor: 'white' } }}>Kasayı keşfet</Button>
        </Stack>
        {!readDemo() && <Typography variant="body2" sx={{ mt: 1.75, color: 'rgba(255,255,255,.85)' }}>{trial}</Typography>}
      </Box>
      {/* Screen and background share one coordinate system, even when the photograph is cropped. */}
      <Box sx={{
        position: { xs: 'relative', md: 'absolute' }, width: { xs: '170%', sm: '145%', md: '100%' },
        aspectRatio: '3 / 2', flexShrink: 0, top: { md: '50%' }, left: { xs: '-24%', sm: '-20%', md: 0 },
        transform: { md: 'translateY(-50%)' }, mt: { xs: '-11%', md: 0 },
        '&::after': { content: '""', position: 'absolute', inset: 0, pointerEvents: 'none', background: storefrontShade,
          display: { md: 'none' } },
      }}>
        <Box component="img" alt="" src="/terminal-kafe.webp" fetchPriority="high" sx={{ position: 'absolute', width: '100%' }} />
        <ButtonBase onClick={() => setZoom(true)} aria-label="POS ekranını büyüt" sx={{
          position: 'absolute', top: '29.4%', left: '40.4%', width: '49.2%', height: '40%', borderRadius: '4px',
          overflow: 'hidden', '&:focus-visible': { outline: '3px solid ' + brandColors.saffron },
          '&:hover svg, &:focus-visible svg': { color: brandColors.saffron },
        }}>
          <Box component="img" src="/pos-adisyon.webp" alt="Ürün fotoğrafları, açık adisyon ve ödeme tuşları bulunan kasa ekranı"
            sx={{ width: '100%', height: '100%' }} />
          <ZoomIn sx={{ position: 'absolute', left: 8, bottom: 8, fontSize: 24, color: 'white' }} />
        </ButtonBase>
      </Box>
      <Dialog open={zoom} onClose={() => setZoom(false)} maxWidth="xl" aria-labelledby="pos-shot-title">
        <DialogTitle id="pos-shot-title" sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          Satış ekranı
          <IconButton onClick={() => setZoom(false)} aria-label="Görseli kapat"><Close /></IconButton>
        </DialogTitle>
        <DialogContent sx={{ p: 0 }}>
          <Box component="img" src="/pos-adisyon.webp" alt="Satış terminalinde adisyon ve ürünler" sx={{ display: 'block', maxWidth: '100%' }} />
        </DialogContent>
      </Dialog>
    </Box>
  );
}
