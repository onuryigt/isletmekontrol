import { useState } from 'react';
import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import RestaurantMenuRounded from '@mui/icons-material/RestaurantMenuRounded';
import EditNoteRounded from '@mui/icons-material/EditNoteRounded';
import TableRestaurantOutlined from '@mui/icons-material/TableRestaurantOutlined';
import { alpha, Box, ButtonBase, Container, Stack, Typography } from '@mui/material';

import { brandColors, lightTokens as colors } from '../../design/tokens';

const screens = [
  {
    id: 'siparis',
    title: 'Masada sipariş',
    Icon: RestaurantMenuRounded,
    text: 'Fotoğraflı menüden ürünleri seçip siparişi mutfağa gönderin.',
    alt: 'Salon 2 masası için San Sebastian ve latte seçilmiş mobil sipariş ekranı',
  },
  {
    id: 'not',
    title: 'Ürün notları',
    Icon: EditNoteRounded,
    text: '“Çok şekerli” gibi özel istekleri doğrudan ilgili ürüne ekleyin.',
    alt: 'Latte için “Çok şekerli” notunun yazıldığı ekran',
  },
  {
    id: 'masa',
    title: 'Masa takibi',
    Icon: TableRestaurantOutlined,
    text: 'Salon ve bahçe arasında geçiş yapın, boş masaları ve açık adisyonları görün.',
    alt: 'Salondaki boş masaları ve açık adisyonların toplamını gösteren masa planı',
  },
];

function Phones({ selected }: { selected: number }) {
  return (
    <Box id="mobil-ekran" aria-live="polite" sx={{
      position: 'relative', width: '100%', maxWidth: 560, aspectRatio: '1 / 1.16', mx: 'auto',
      '&::before': {
        content: '""', position: 'absolute', inset: '10% 0', borderRadius: '50%',
        bgcolor: colors.accentSoft,
      },
    }}>
      {screens.map(({ id, alt }, index) => {
        const front = selected === index;
        const back = (selected + 1) % screens.length === index;
        const dark = id === 'not';
        return (
          <Box key={id} aria-hidden={!front} sx={{
            position: 'absolute', top: '3%', left: '7%', width: '45%', p: '1.25%',
            bgcolor: brandColors.graphite, borderRadius: '15% / 6.6%',
            boxShadow: `0 0 0 1px ${colors.controlLine}, 0 0 0 2px ${colors.line2},
              0 0 0 3px ${colors.ink2}, 0 22px 35px -10px ${alpha(brandColors.ink, 0.28)}`,
            zIndex: front ? 2 : back ? 1 : 0,
            opacity: front || back ? 1 : 0,
            transform: front ? 'rotate(-3deg)' : 'translate(89%, 7%) rotate(6deg) scale(.92)',
            '@media (prefers-reduced-motion: no-preference)': {
              transition: 'transform .45s ease, opacity .3s ease',
            },
          }}>
            <Box sx={{
              overflow: 'hidden', borderRadius: '13% / 5.8%',
              bgcolor: dark ? brandColors.graphite : colors.surface,
              display: 'flex', flexDirection: 'column', alignItems: 'center',
            }}>
              <Box sx={{ width: '26%', height: 'auto', aspectRatio: '5 / 1', borderRadius: 99, my: '3%', bgcolor: 'common.black' }} />
              <Box component="img" src={`/site-mobile-${id}.webp`} alt={alt} loading="lazy"
                sx={{ width: '100%', aspectRatio: '390 / 852', display: 'block' }} />
              <Box sx={{ width: '34%', aspectRatio: '26 / 1', borderRadius: 99, my: '3%', bgcolor: dark ? colors.surface : colors.ink }} />
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

export function MobileShowcase() {
  const [selected, setSelected] = useState(0);
  return (
    <Box component="section" id="mobil" aria-labelledby="mobil-baslik"
      sx={{ bgcolor: colors.surface2, color: colors.ink, py: { xs: 7, md: 12 }, scrollMarginTop: 72 }}>
      <Container maxWidth="lg" sx={{
        display: 'grid', gridTemplateColumns: { md: '1.1fr 1fr' },
        alignItems: 'center', gap: { xs: 4, md: 7, lg: 11 },
      }}>
        <Box sx={{ gridColumn: { md: 2 }, maxWidth: 560, mx: 'auto' }}>
          <Typography sx={{ color: colors.accent, fontWeight: 600, mb: 1.5 }}>Mobil kasa</Typography>
          <Typography variant="h2" id="mobil-baslik" sx={{
            fontSize: { xs: 36, md: 46, lg: 54 }, letterSpacing: '-.04em', textWrap: 'balance', mb: 4,
          }}>
            Masadan ayrılmadan sipariş alın.
          </Typography>
          <Stack role="group" aria-label="Mobil kasa ekranları" spacing={1.25}>
            {screens.map(({ id, title, Icon, text }, index) => {
              const active = selected === index;
              return (
                <ButtonBase key={id} aria-pressed={active} aria-controls="mobil-ekran" onClick={() => setSelected(index)}
                  sx={{
                    textAlign: 'left', justifyContent: 'start', gap: 2, p: { xs: 1.5, md: 2.25 },
                    borderRadius: '20px', border: 1, borderColor: active ? colors.accent : colors.line,
                    bgcolor: colors.surface, '&:hover': { borderColor: colors.accent },
                    boxShadow: active ? `0 8px 22px ${alpha(brandColors.ink, 0.06)}` : 'none',
                  }}>
                  <Box component="span" sx={{
                    display: 'grid', placeItems: 'center', width: 44, height: 44, flexShrink: 0,
                    borderRadius: '14px', bgcolor: active ? brandColors.mint : colors.bg, color: brandColors.ink,
                  }}>
                    <Icon />
                  </Box>
                  <Box component="span" sx={{ flex: 1 }}>
                    <Typography component="span" variant="h6" sx={{ fontSize: 18, display: 'block', mb: .5 }}>{title}</Typography>
                    <Typography component="span" sx={{ color: colors.ink2 }}>{text}</Typography>
                  </Box>
                  <ArrowForwardRounded sx={{ color: active ? colors.accent : colors.controlLine, display: { xs: 'none', sm: 'block' } }} />
                </ButtonBase>
              );
            })}
          </Stack>
        </Box>
        <Box sx={{ gridColumn: 1, gridRow: { md: 1 }, maxWidth: { xs: 440, md: '100%' }, width: '100%', mx: 'auto' }}>
          <Phones selected={selected} />
        </Box>
      </Container>
    </Box>
  );
}
