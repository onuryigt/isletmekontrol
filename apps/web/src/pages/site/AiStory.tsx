import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded';
import CheckRounded from '@mui/icons-material/CheckRounded';
import DocumentScannerOutlined from '@mui/icons-material/DocumentScannerOutlined';
import ReplayRounded from '@mui/icons-material/ReplayRounded';
import { Box, Button, Container, Stack, Typography, alpha } from '@mui/material';
import { useState } from 'react';

import { brandColors, darkTokens as dark, lightTokens as light } from '../../design/tokens';

const drinks = [
  { name: 'Latte', price: '90', position: '33.333% 0%' },
  { name: 'Çay', price: '35', position: '0% 0%' },
  { name: 'Limonata', price: '80', position: '66.667% 0%' },
];
const prices = drinks.map((drink) => drink.price);
const { saffron } = brandColors;
const glassLine = '1px solid ' + alpha(dark.ink, 0.16);
const steps = ['Menü fotoğrafı', 'Fiyatları düzenleyin', 'Örnek menünüz hazır'];
const validPrice = (value: string) => /^\d{1,5}([,.]\d{1,2})?$/.test(value) && Number(value.replace(',', '.')) > 0;

function ScanFrame() {
  return (
    <Box aria-hidden sx={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      {['2px 0 0 2px', '2px 2px 0 0', '0 0 2px 2px', '0 2px 2px 0'].map((borderWidth, i) => (
        <Box key={borderWidth} sx={{
          position: 'absolute', [i < 2 ? 'top' : 'bottom']: 0, [i % 2 ? 'right' : 'left']: 0,
          width: 24, height: 24, border: 'solid ' + saffron, borderWidth,
          borderRadius: ['12px 0 0', '0 12px 0 0', '0 0 0 12px', '0 0 12px'][i],
        }} />
      ))}
      <Box sx={{
        position: 'absolute', top: '20%', left: 0, right: 0, height: 2, bgcolor: saffron,
        boxShadow: '0 0 12px 2px ' + alpha(saffron, 0.75),
        '@media (prefers-reduced-motion: no-preference)': { animation: 'menuScan 2s ease-in-out 2 alternate' },
        '@keyframes menuScan': { from: { top: '20%' }, to: { top: '95%' } },
      }} />
    </Box>
  );
}

/** A local walkthrough with prefilled sample data. No files or AI credits are used. */
function MenuDemo() {
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState(prices);
  const photo = step === 0;
  const editing = step === 1;
  const invalid = editing && !draft.every(validPrice);

  function advance() {
    if (invalid) return;
    if (step === 2) setDraft(prices);
    setStep((step + 1) % steps.length);
  }

  return (
    <Box role="group" aria-label="Örnek menü kurulumu" sx={{
      width: '100%', maxWidth: 490, justifySelf: 'center', borderRadius: '28px',
      p: { xs: 1.75, sm: 3 }, bgcolor: alpha(dark.ink, 0.055), border: glassLine,
      boxShadow: '0 24px 56px ' + alpha(dark.bg, 0.5), backdropFilter: 'blur(16px)',
    }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2.5 }}>
        {step === 2 ? <CheckRounded sx={{ color: saffron }} /> : <AutoAwesomeRounded sx={{ color: saffron }} />}
        <Typography aria-live="polite" fontWeight={650}>{steps[step]}</Typography>
        <Box sx={{ flex: 1 }} />
        <Typography variant="body2" sx={{ color: dark.ink2 }}>0{step + 1} / 03</Typography>
      </Stack>
      <Box sx={{ position: 'relative', p: { xs: 1, sm: 1.5 } }}>
        <Box sx={{
          bgcolor: photo ? light.surface2 : alpha(dark.bg, 0.7), color: photo ? light.ink : dark.ink,
          borderRadius: '14px', p: { xs: 1.25, sm: 2.5 }, transform: photo ? 'rotate(-2deg)' : 'none',
          '@media (prefers-reduced-motion: no-preference)': { transition: 'transform .3s, background-color .3s' },
        }}>
          <Box sx={{
            textAlign: 'center', fontFamily: photo ? 'Georgia, serif' : 'inherit',
            fontSize: 21, fontWeight: 650, letterSpacing: '.02em', mb: 1,
          }}>İçecekler</Box>
          {drinks.map(({ name, position }, i) => (
            <Stack key={name} direction="row" alignItems="center" spacing={{ xs: 0.75, sm: 1.5 }} sx={{
              py: 1.25, borderTop: photo ? '1px solid ' + light.line : glassLine,
              fontWeight: 600, fontSize: { xs: 14, sm: 16 }, fontVariantNumeric: 'tabular-nums',
            }}>
              <Box sx={{
                width: { xs: 40, sm: 58 }, aspectRatio: '1', borderRadius: photo ? '50%' : '12px',
                backgroundImage: 'url(/demo-menu.webp)', backgroundSize: '400% 200%', backgroundPosition: position,
              }} />
              <span>{name}</span>
              <Box sx={{ flex: 1, borderBottom: photo ? '2px dotted ' + light.line2 : 0 }} />
              {editing ? (
                <Box component="input" aria-label={name + ' fiyatı (TL)'} inputMode="decimal"
                  value={draft[i]} aria-invalid={!validPrice(draft[i])}
                  onChange={(event) => setDraft(draft.map((price, index) => index === i ? event.target.value : price))}
                  sx={{
                    font: 'inherit', fontSize: 16, width: { xs: 68, sm: 98 }, textAlign: 'right',
                    borderRadius: '10px', border: '1px solid ' + dark.controlLine, p: 1,
                    bgcolor: dark.surface2, color: dark.ink, '&:focus': { outline: '2px solid ' + saffron },
                    '&[aria-invalid=true]': { borderColor: dark.crit },
                  }} />
              ) : <span>{Number(draft[i].replace(',', '.')).toLocaleString('tr-TR')}</span>}
              <span>₺</span>
            </Stack>
          ))}
        </Box>
        {photo && <ScanFrame />}
      </Box>
      {invalid && <Typography role="alert" variant="body2" sx={{ color: dark.crit, mt: 1 }}>
        Geçerli bir fiyat girin. Örneğin 90,50 ₺.
      </Typography>}
      <Button fullWidth variant="contained" aria-disabled={invalid} onClick={advance}
        startIcon={photo ? <DocumentScannerOutlined /> : editing ? <CheckRounded /> : <ReplayRounded />}
        sx={{
          mt: 2.5, minHeight: 48, borderRadius: '14px', bgcolor: saffron, color: dark.buttonText,
          '&:hover': { bgcolor: dark.accent }, '&[aria-disabled=true]': { opacity: 0.55, cursor: 'default' },
          '&:focus-visible': { outline: '2px solid ' + dark.ink, outlineOffset: 3 },
        }}>
        {photo ? 'Örnek menüyü tara' : editing ? 'Taslağı onayla' : 'Yeniden dene'}
      </Button>
    </Box>
  );
}

export function AiStory() {
  return (
    <Box component="section" id="yapay-zeka" aria-labelledby="ai-story-title" sx={{
      bgcolor: dark.bg, color: dark.ink, py: { xs: 7, md: 13 }, scrollMarginTop: 80,
      backgroundImage: 'radial-gradient(ellipse at 72% 55%, ' + alpha(saffron, 0.16) + ', transparent 52%)',
    }}>
      <Container maxWidth="lg" sx={{
        display: 'grid', alignItems: 'center', gridTemplateColumns: { md: '1fr 1fr' }, gap: { xs: 4, md: 8 },
      }}>
        <Box>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ color: saffron, mb: 2.5 }}>
            <AutoAwesomeRounded fontSize="small" />
            <Typography fontWeight={650}>Yapay zekâ ile kurulum</Typography>
          </Stack>
          <Typography id="ai-story-title" component="h2" variant="h2" sx={{
            fontSize: { xs: 38, sm: 52, md: 60 }, lineHeight: 1.06, letterSpacing: '-.04em', textWrap: 'balance',
          }}>
            Menünüzü çekin. <Box component="span" sx={{ color: saffron }}>Taslağı inceleyin.</Box>
          </Typography>
          <Typography sx={{ mt: 3, color: dark.ink2, fontSize: { xs: 17, md: 19 }, lineHeight: 1.6, maxWidth: 465 }}>
            Yapay zekâ menü fotoğrafından ürün adlarını ve fiyatları çıkarır. Siz taslağı kontrol eder, gerekli değişiklikleri yapıp onaylarsınız.
          </Typography>
          <Typography variant="body2" sx={{ mt: 2, color: dark.ink3 }}>
            Bu örnekte değişiklikler kaydedilmez. Gerçek tarama için yapay zekâ kredisi ve şube izni gerekir.
          </Typography>
        </Box>
        <MenuDemo />
      </Container>
    </Box>
  );
}
