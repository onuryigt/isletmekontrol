import { useState } from 'react';
import { Box, ButtonBase, Container, Stack, Typography } from '@mui/material';
import { brandColors, darkTokens } from '../../design/tokens';

const displays = [
  {
    id: 'mutfak', title: 'Mutfak ekranı',
    description: 'Barista süt tercihini, mutfak hazırlık süresini görür. Ekip hazırladığı ürünü karttan işaretler.',
    alt: 'Masa 4 için yulaf sütlü latte notu, hazırlanan siparişler ve istasyon seçimi',
  },
  {
    id: 'musteri', title: 'Müşteri ekranı',
    description: 'Misafiriniz ürünlerini ve ödeyeceği tutarı takip eder. Yan tarafta logonuzu, kampanya slaytınızı veya videonuzu gösterin.',
    alt: 'Kahve Evi örneğinde latte ve San Sebastian için 275 TL tutarında adisyon ve ürün görseli',
  },
  {
    id: 'sira', title: 'Sipariş sırası',
    description: 'Gel-al siparişlerini numarayla duyurun. Bekleyen misafirler hangi siparişin sırada, hangisinin hazır olduğunu uzaktan görsün.',
    alt: 'Sıradaki, hazırlanan ve teslimata hazır sipariş numaraları',
  },
];

export function DisplayShowcase() {
  const [index, setIndex] = useState(0);
  const active = displays[index];
  return (
    <Container component="section" id="ekranlar" maxWidth="lg" sx={{ py: { xs: 6, md: 10 } }}>
      <Box sx={{
        position: 'relative', isolation: 'isolate', overflow: 'hidden', borderRadius: '32px',
        bgcolor: brandColors.graphite, color: darkTokens.ink, display: 'grid', alignItems: 'center',
        gridTemplateColumns: { md: '1fr 1.55fr' }, gap: { xs: 4, md: 5 }, p: { xs: 2.5, sm: 5, md: 6 },
        '&::before': {
          content: '""', position: 'absolute', inset: -30, zIndex: -1, background: 'url(/kafe.webp) center/cover',
          filter: 'blur(12px) brightness(.46)',
        },
      }}>
        <Box>
          <Typography variant="h2" sx={{ fontSize: { xs: 34, md: 48 }, letterSpacing: '-.04em', mb: 3, lineHeight: 1.05 }}>
            Tezgâhın iki tarafında da sipariş görünür.
          </Typography>
          <Stack spacing={1} role="group" aria-label="Ekran seçimi">
            {displays.map(({ id, title }, i) => (
              <ButtonBase key={id} onClick={() => setIndex(i)} aria-pressed={i === index} aria-controls="ekran-ornegi" sx={{
                color: i === index ? brandColors.ink : 'white', bgcolor: i === index ? brandColors.mint : 'rgba(255,255,255,.10)',
                borderRadius: '16px', p: 2, minHeight: 54, border: '1px solid rgba(255,255,255,.24)',
                justifyContent: 'flex-start', fontSize: 16, fontWeight: 600, '&:focus-visible': { outline: '2px solid white' },
              }}>{title}</ButtonBase>
            ))}
          </Stack>
          <Typography sx={{ mt: 2.5, minHeight: '6em', fontSize: 16 }} aria-live="polite">{active.description}</Typography>
        </Box>
        <Box id="ekran-ornegi" component="img" src={'/ekran-' + active.id + '.webp'} alt={active.alt} loading="lazy"
          sx={{ width: '100%', aspectRatio: '1250/860', display: 'block', border: '9px solid black',
            borderRadius: '22px', outline: '1px solid rgba(255,255,255,.4)', boxShadow: '0 26px 45px rgba(0,0,0,.36)' }} />
      </Box>
    </Container>
  );
}
