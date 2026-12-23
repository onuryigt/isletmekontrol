/** Rehber yalnız kullanıcı isteğiyle açılır. Her adım kaydedilir, kapatınca aynı adımdan sürdürülebilir. */
import CloseIcon from '@mui/icons-material/Close';
import { alpha, Box, Button, IconButton, Paper, Portal, Stack, Typography, useMediaQuery, useTheme } from '@mui/material';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import type { MyAccess } from '../../api/types';
import { useDs } from '../../design/ds';
import { findTour, tourIsHere, type TourDef, useGuideMutations } from '../../lib/guides';
import type { MenuGroupLike } from '../../lib/navMenu';
import { TOUR_EVENT } from './events';
import { t, useLanguage } from '../../i18n';
import { findTourTarget, localizeTour } from './tourText';

const BALLOON_W = 340;

function useTargetRect(selector: string | undefined, step: number) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  /** Öğenin arandığı ve bulunamadığı adım (isteğe bağlı adım bunun üzerine atlanır). */
  const [missingAt, setMissingAt] = useState<number | null>(null);
  useLayoutEffect(() => {
    setRect(null);
    setMissingAt(null);
    if (!selector) return;
    let el: Element | null = null;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      setRect(r.width || r.height ? r : null);
    };
    // Sayfa geç yüklenebilir (tur başka sayfadan başlatıldıysa): öğe birkaç kez aranır.
    const find = () => {
      // Seçicideki metin öznitelikleri etkin dile çevrilir; bulunamazsa Türkçe seçici denenir.
      el = findTourTarget(selector);
      if (el) {
        el.scrollIntoView?.({ block: 'center', behavior: 'auto' });
        update();
      } else if (tries++ < 10) timer = setTimeout(find, 200);
      else setMissingAt(step);
    };
    find();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [selector, step]);
  // Adıma bağlı: bir önceki adımın sonucu yeni adıma taşınmaz.
  return { rect, missing: missingAt === step };
}

/**
 * Balonun ekrandaki yeri (fiziksel piksel, sol üstten). Soldan sağa düzende
 * balon hedefin sol kenarıyla, sağdan sola düzende sağ kenarıyla hizalanır;
 * ekrandan taşmaz. Hedefin altına sığmazsa üstüne çıkar.
 *
 * Konum `style` ile verilir, `sx` ile DEĞİL: sağdan sola stil eklentisi
 * (`i18n/rtl.ts`) `left`'i `right`'a çevirir; ekran koordinatı ise yönden
 * bağımsızdır, çevrilirse balon ve vurgu hedefin aynasına düşer.
 */
export function balloonPosition(
  rect: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'> | null,
  dir: 'ltr' | 'rtl' = 'ltr',
  viewport: { width: number; height: number } | null = typeof window === 'undefined' ? null : { width: window.innerWidth, height: window.innerHeight },
): { top: number; left: number } | null {
  if (!rect || !viewport) return null;
  const vw = viewport.width;
  const vh = viewport.height;
  const start = dir === 'rtl' ? rect.right - BALLOON_W : rect.left;
  const left = Math.min(Math.max(12, start), Math.max(12, vw - BALLOON_W - 12));
  const below = rect.bottom + 12;
  const top = below + 220 < vh ? below : Math.max(12, rect.top - 232);
  return { top, left };
}

function TourBalloon({ tour, step, onStep, onFinish, onClose, onSkip }: {
  tour: TourDef;
  step: number;
  onStep(n: number): void;
  onFinish(): void;
  onClose(): void;
  onSkip(): void;
}) {
  const ds = useDs();
  const theme = useTheme();
  const shown = localizeTour(tour);
  const s = shown.steps[step]!;
  const { rect, missing } = useTargetRect(s.target, step);
  const { dir: direction } = useLanguage();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const pos = balloonPosition(rect, direction);
  const last = step === tour.steps.length - 1;
  // Geri gidilirken bulunamayan adımın da geriye atlanması için son yön.
  const dir = useRef<1 | -1>(1);
  const go = useCallback(
    (n: number) => {
      dir.current = n < step ? -1 : 1;
      onStep(n);
    },
    [step, onStep],
  );
  const skip = !!s.optional && !!s.target && !rect;
  useEffect(() => {
    if (!s.optional || !missing) return;
    const next = step + dir.current;
    if (next >= tour.steps.length) onFinish();
    else if (next < 0) go(step + 1);
    else onStep(next);
  }, [missing, s.optional, step, tour.steps.length, onFinish, onStep, go]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Sağdan sola düzende "ileri" sola doğrudur: oklar yer değiştirir.
      const forward = direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
      const back = direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
      if (e.key === 'Escape') onClose();
      else if (e.key === forward) (last ? onFinish : () => go(step + 1))();
      else if (e.key === back && step > 0) go(step - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, last, onClose, onFinish, go, direction]);

  // İsteğe bağlı adımın öğesi aranırken balon gösterilmez; bulunamazsa adım atlanır.
  if (skip) return null;

  const scrim = alpha(theme.palette.common.black, theme.palette.mode === 'dark' ? 0.6 : 0.45);
  return (
    <Portal>
      {rect ? (
        <Box
          aria-hidden
          data-testid="tour-highlight"
          // Ekran koordinatı: sağdan sola düzende de çevrilmez (bkz. balloonPosition).
          style={{ top: rect.top - 6, left: rect.left - 6, width: rect.width + 12, height: rect.height + 12 }}
          sx={{
            position: 'fixed',
            borderRadius: 2,
            boxShadow: `0 0 0 9999px ${scrim}`,
            outline: `2px solid ${ds.accent}`,
            zIndex: 1500,
            pointerEvents: 'none',
            transition: 'all .15s ease',
          }}
        />
      ) : (
        <Box aria-hidden sx={{ position: 'fixed', inset: 0, bgcolor: scrim, zIndex: 1500 }} />
      )}
      <Paper
        role="dialog"
        aria-modal="false"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        elevation={8}
        style={pos ? { top: pos.top, left: narrow ? 12 : pos.left } : { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }}
        sx={{
          position: 'fixed',
          zIndex: 1501,
          width: { xs: 'calc(100vw - 24px)', sm: BALLOON_W },
          p: 2,
        }}
      >
        <Stack direction="row" alignItems="flex-start" spacing={1}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary" component="p">
              {shown.title} {t('· Adım {n} / {toplam}', { n: step + 1, toplam: tour.steps.length })}
            </Typography>
            <Typography id="tour-title" component="h2" sx={{ fontWeight: 600, fontSize: 16, mt: 0.25 }}>
              {s.title}
            </Typography>
          </Box>
          <IconButton size="small" onClick={onClose} aria-label={t('Turu kapat')}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Stack>
        <Typography id="tour-text" variant="body2" sx={{ mt: 1, color: 'text.secondary' }}>
          {s.text}
        </Typography>
        <Box sx={{ display: 'flex', gap: 0.5, mt: 1.5 }} aria-hidden>
          {tour.steps.map((_, i) => (
            <Box key={i} sx={{ height: 4, flex: 1, borderRadius: 999, bgcolor: i <= step ? ds.series1 : ds.line }} />
          ))}
        </Box>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.5 }}>
          <Button size="small" onClick={onSkip} sx={{ px: 0.5, minWidth: 0 }} color="inherit">
            {t('Atla')}
          </Button>
          <Box sx={{ flex: 1 }} />
          <Button size="small" variant="outlined" disabled={step === 0} onClick={() => go(step - 1)}>
            {t('Geri')}
          </Button>
          <Button size="small" variant="contained" onClick={last ? onFinish : () => go(step + 1)} autoFocus>
            {last ? t('Bitir') : t('İleri')}
          </Button>
        </Stack>
      </Paper>
    </Portal>
  );
}

export function TourHost({ access, groups }: { access: MyAccess | undefined; groups?: readonly MenuGroupLike[] }) {
  const { pathname, search } = useLocation();
  // Sorgu da adresin parçası: sekmesi menüde ayrı satır olan sayfanın turu (`?sekme=`) yalnız o sekmede açılır.
  const here = pathname + search;
  const navigate = useNavigate();
  const { set } = useGuideMutations();
  const [active, setActive] = useState<{ tour: TourDef; step: number } | null>(null);
  const save = set.mutate;

  const begin = useCallback(
    (tour: TourDef, from = 0) => {
      const step = Math.min(Math.max(0, from), tour.steps.length - 1);
      if (!tourIsHere(tour, here)) navigate(tour.path);
      setActive({ tour, step });
      save({ key: tour.key, status: 'STARTED', step });
    },
    [here, navigate, save],
  );

  useEffect(() => {
    const onTour = (e: Event) => {
      const detail = (e as CustomEvent<{ key: string; step?: number }>).detail;
      const tour = detail?.key ? findTour(access, detail.key, here, groups) : undefined;
      if (tour) begin(tour, detail?.step ?? 0);
    };
    window.addEventListener(TOUR_EVENT, onTour);
    return () => window.removeEventListener(TOUR_EVENT, onTour);
  }, [access, begin, here, groups]);

  // Sayfa değişince yarım kalan tur balonu kapanır (tur başka sayfanın öğelerini göstermesin).
  useEffect(() => {
    setActive((a) => (a && !tourIsHere(a.tour, here) ? null : a));
  }, [here]);

  if (active) {
    const { tour, step } = active;
    const end = (status: 'DONE' | 'SKIPPED') => {
      setActive(null);
      save({ key: tour.key, status, step });
    };
    return (
      <TourBalloon
        tour={tour}
        step={step}
        onStep={(n) => {
          setActive({ tour, step: n });
          save({ key: tour.key, status: 'STARTED', step: n });
        }}
        onFinish={() => end('DONE')}
        onClose={() => setActive(null)}
        onSkip={() => end('SKIPPED')}
      />
    );
  }

  return null;
}
