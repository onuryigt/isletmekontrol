/**
 * Bağlama adımının küçük çizimi: kişi asistanın ekranında neyi arayacağını
 * görür. Ekran görüntüsü değildir; düğme adları sağlayıcının İngilizce
 * ekranındaki gibidir. Anlatım yanındaki yazıda olduğu için okuyucudan gizlidir.
 */
import { Box, Stack } from '@mui/material';
import type { ReactNode } from 'react';

import { t } from '../../../i18n';

export type Sketch =
  | { kind: 'menu'; items: string[]; pick: number }
  | { kind: 'add'; button: string; option: string }
  | { kind: 'form'; fields?: [string, string][]; check?: string; button?: string }
  | { kind: 'consent' }
  | { kind: 'chat'; mark: string };

const Bar = ({ w }: { w: string }) => <Box sx={{ height: 6, width: w, borderRadius: 1, bgcolor: 'action.selected' }} />;
const Pick = ({ children, filled = false }: { children: ReactNode; filled?: boolean }) => (
  <Box sx={{ alignSelf: 'flex-start', maxWidth: '100%', px: 0.75, py: 0.25, borderRadius: 1, border: 2, borderColor: 'primary.main', fontWeight: 700, ...(filled ? { bgcolor: 'primary.main', color: 'primary.contrastText' } : {}) }}>{children}</Box>
);
const Tick = ({ on, children }: { on: boolean; children: ReactNode }) => (
  <Stack direction="row" useFlexGap spacing={0.75} alignItems="center">
    <Box sx={{ width: 12, height: 12, flexShrink: 0, borderRadius: 0.5, border: 2, borderColor: on ? 'primary.main' : 'divider', bgcolor: on ? 'primary.main' : undefined }} />
    <Box sx={{ minWidth: 0 }}>{children}</Box>
  </Stack>
);

function Body({ s }: { s: Sketch }) {
  if (s.kind === 'menu') {
    return (
      <Stack direction="row" useFlexGap spacing={1} sx={{ flex: 1 }}>
        <Stack spacing={0.5} sx={{ borderInlineEnd: 1, borderColor: 'divider', paddingInlineEnd: 1 }}>
          {s.items.map((x, i) => (i === s.pick ? <Pick key={x}>{x}</Pick> : <Box key={x} sx={{ px: 0.75, color: 'text.secondary' }}>{x}</Box>))}
        </Stack>
        <Stack spacing={0.75} sx={{ flex: 1, pt: 0.5 }}><Bar w="70%" /><Bar w="100%" /><Bar w="85%" /></Stack>
      </Stack>
    );
  }
  if (s.kind === 'add') {
    return (
      <Stack spacing={0.5}>
        <Box sx={{ alignSelf: 'flex-end' }}><Pick filled>{s.button}</Pick></Box>
        <Stack spacing={0.75} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 0.75 }}><Bar w="60%" /><Pick>{s.option}</Pick></Stack>
      </Stack>
    );
  }
  if (s.kind === 'form') {
    return (
      <Stack spacing={0.5}>
        {s.fields?.map(([label, value]) => (
          <Stack key={label} direction="row" spacing={0.75} alignItems="center">
            <Box sx={{ width: '45%', color: 'text.secondary' }}>{label}</Box>
            <Box sx={{ flex: 1, minWidth: 0, border: 1, borderColor: 'divider', borderRadius: 0.5, px: 0.5 }}>{value}</Box>
          </Stack>
        ))}
        {s.check && <Tick on>{s.check}</Tick>}
        {s.button && <Box sx={{ alignSelf: 'flex-end' }}><Pick filled>{s.button}</Pick></Box>}
      </Stack>
    );
  }
  if (s.kind === 'consent') {
    return (
      <Stack spacing={0.5}>
        <Box sx={{ fontWeight: 700 }}>Roof POS</Box>
        <Tick on>{t('Satış ve ürünler')}</Tick>
        <Tick on>{t('Gelir ve gider')}</Tick>
        <Tick on={false}>{t('Yazma')}</Tick>
        <Box sx={{ alignSelf: 'flex-end' }}><Pick filled>{t('Onayla ve bağlan')}</Pick></Box>
      </Stack>
    );
  }
  return (
    <Stack spacing={0.75}>
      <Box sx={{ alignSelf: 'flex-end', maxWidth: '90%', bgcolor: 'action.selected', borderRadius: 1, px: 0.75, py: 0.5 }}>{t('Dünkü ciro ne kadardı?')}</Box>
      <Bar w="75%" />
      <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 0.5, display: 'flex' }}><Pick><bdi dir="ltr">{s.mark}</bdi></Pick></Box>
    </Stack>
  );
}

export function GuideSketch({ sketch }: { sketch: Sketch }) {
  // Sağlayıcının ekranı İngilizce: Arapça panelde de soldan sağa çizilir; bizim onay ekranımız panelin yönünü izler.
  const latin = sketch.kind !== 'consent' && sketch.kind !== 'chat';
  return (
    <Box aria-hidden data-sketch={sketch.kind} dir={latin ? 'ltr' : undefined} sx={{ width: 220, maxWidth: '100%', flexShrink: 0, border: 1, borderColor: 'divider', borderRadius: 2, overflow: 'hidden', bgcolor: 'background.default', fontSize: 11, lineHeight: 1.4 }}>
      <Stack direction="row" useFlexGap spacing={0.5} sx={{ px: 1, py: 0.5, borderBottom: 1, borderColor: 'divider' }}>
        {[0, 1, 2].map((i) => <Box key={i} sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: 'action.disabled' }} />)}
      </Stack>
      <Box sx={{ p: 1 }}><Body s={sketch} /></Box>
    </Box>
  );
}
