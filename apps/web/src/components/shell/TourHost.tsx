/**
 * Rehber turları: sayfadaki öğeyi işaretleyen balonlar ve sayfa açılınca
 * çıkan kısa öneri kutusu. Balonda Geri, İleri/Bitir; ayrıca "Sonra
 * hatırlat" (bir gün sonra yeniden önerilir) ve "Bir daha gösterme".
 * İlerleme kişiye özeldir ve sunucuda tutulur.
 */
import CloseIcon from '@mui/icons-material/Close';
import TourIcon from '@mui/icons-material/TourOutlined';
import { alpha, Box, Button, IconButton, Paper, Portal, Stack, Typography, useMediaQuery, useTheme } from '@mui/material';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import type { MyAccess } from '../../api/types';
import { useDs } from '../../design/ds';
import { findTour, nextTour, suggestedTour, tourIsHere, type TourDef, useGuideMutations, useGuideProgress, withMenuStops } from '../../lib/guides';
import type { MenuGroupLike } from '../../lib/navMenu';
import { TOUR_EVENT } from './events';
import { t, useLanguage } from '../../i18n';
import { REVEAL_EVENT } from '../ui/FilterRow';
import { findTourTarget, localizeTour } from './tourText';

const BALLOON_W = 340;

export function useTargetRect(selector: string | undefined, step: number) {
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
      const next = r.width || r.height ? r : null;
      // Aynı yerdeyse durum değişmez: izleme boşuna çizim yaptırmaz.
      setRect((p) => (p && next && p.top === next.top && p.left === next.left && p.width === next.width && p.height === next.height ? p : next));
    };
    // Sayfa geç yüklenebilir (tur başka sayfadan başlatıldıysa): öğe birkaç kez aranır.
    const find = () => {
      // Seçicideki metin öznitelikleri etkin dile çevrilir; bulunamazsa Türkçe seçici denenir.
      el = findTourTarget(selector);
      if (el) {
        // Telefonda toplanmış süzgeç satırı açılır: gösterilecek kutu görünür olur.
        el.dispatchEvent(new CustomEvent(REVEAL_EVENT, { bubbles: true }));
        el.scrollIntoView?.({ block: 'center', behavior: 'auto' });
        update();
        timer = setTimeout(watch, 250);
      } else if (tries++ < 10) timer = setTimeout(find, 200);
      else setMissingAt(step);
    };
    // Öğe önceki sayfanınsa ya da liste yeniden çizilirse kalkar: yenisi aranır; yer değiştirirse izlenir.
    const watch = () => {
      if (el?.isConnected) {
        update();
        timer = setTimeout(watch, 250);
        return;
      }
      tries = 0;
      setRect(null);
      find();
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

function TourBalloon({ tour, step, onStep, onFinish, onClose, onSnooze, onDismiss }: {
  tour: TourDef;
  step: number;
  onStep(n: number): void;
  onFinish(): void;
  onClose(): void;
  onSnooze(): void;
  onDismiss(): void;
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
            <Box key={i} sx={{ height: 4, flex: 1, borderRadius: '4px', bgcolor: i <= step ? ds.series1 : ds.line }} />
          ))}
        </Box>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.5 }}>
          <Button size="small" onClick={onSnooze} sx={{ px: 0.5, minWidth: 0 }}>
            {t('Sonra hatırlat')}
          </Button>
          <Button size="small" onClick={onDismiss} sx={{ px: 0.5, minWidth: 0 }} color="inherit">
            {t('Bir daha gösterme')}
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

/** Panele ilk giriş: sahibine ve sonradan eklenen kişiye ayrı söz. */
export function welcomeText(access: MyAccess): string {
  return access.role.isOwner
    ? t('{hesap} hazır. Önce sayfaları tanıyın; ekibinizi ve ürünlerinizi istediğiniz zaman ekleyebilirsiniz.', { hesap: access.account.name })
    : t('{hesap} ekibine eklendiniz. Menüde rolünüzün ({rol}) izin verdiği sayfalar görünür; eksik bir sayfa varsa yöneticinize söyleyin.', { hesap: access.account.name, rol: access.role.name });
}

function SuggestBox({ tour: source, welcome, onStart, onSnooze, onDismiss, onHide }: { tour: TourDef; welcome?: string; onStart(): void; onSnooze(): void; onDismiss(): void; onHide(): void }) {
  const tour = localizeTour(source);
  return (
    <Paper
      role="region"
      aria-label={t('Rehber önerisi')}
      elevation={6}
      sx={{ position: 'fixed', right: { xs: 12, sm: 24 }, bottom: { xs: 12, sm: 88 }, zIndex: 1200, width: { xs: 'calc(100vw - 24px)', sm: 340 }, p: { xs: 1.5, sm: 2 } }}
    >
      <Stack direction="row" spacing={1.25} alignItems="flex-start">
        <TourIcon color="action" sx={{ mt: 0.25 }} />
        <Box sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
          {welcome && (
            <Box sx={{ mb: { xs: 0.75, sm: 1.5 } }}>
              <Typography sx={{ fontWeight: 600, fontSize: 16 }}>{t('Hoş geldiniz')}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>{welcome}</Typography>
            </Box>
          )}
          <Typography sx={{ fontWeight: 600, fontSize: 14.5 }}>{t('Kısa bir tur ister misiniz?')}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
            {tour.title}
            {/* Telefonda kart sayfayı örtmesin: özet yazılmaz, tur zaten adım adım anlatır. */}
            <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>: {tour.summary}</Box>{' '}
            <Box component="span" sx={{ display: { xs: 'inline', sm: 'none' } }} aria-hidden>· </Box>
            {t('{n} adım.', { n: tour.steps.length })}
          </Typography>
        </Box>
        <IconButton size="small" onClick={onHide} aria-label={t('Öneriyi gizle')}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </Stack>
      <Stack direction="row" spacing={0.5} justifyContent="flex-end" flexWrap="wrap" useFlexGap sx={{ mt: { xs: 0.5, sm: 1.5 }, '& > button': { whiteSpace: 'nowrap', paddingInline: 1.25 } }}>
        <Button size="small" color="inherit" onClick={onDismiss}>
          {t('Bir daha gösterme')}
        </Button>
        <Button size="small" onClick={onSnooze}>
          {t('Sonra')}
        </Button>
        <Button size="small" variant="outlined" onClick={onStart}>
          {t('Turu başlat')}
        </Button>
      </Stack>
    </Paper>
  );
}

/** Tur bitince: sıradaki rehber. Kapatılırsa bu bitiş için bir daha çıkmaz. */
function NextBox({ tour: source, onStart, onHide }: { tour: TourDef; onStart(): void; onHide(): void }) {
  const tour = localizeTour(source);
  return (
    <Paper role="region" aria-label={t('Sıradaki rehber')} elevation={6} sx={{ position: 'fixed', right: { xs: 12, sm: 24 }, bottom: { xs: 12, sm: 88 }, zIndex: 1200, width: { xs: 'calc(100vw - 24px)', sm: 340 }, p: 2 }}>
      <Typography variant="caption" color="text.secondary" component="p">
        {t('Rehber tamamlandı. Sıradaki:')}
      </Typography>
      <Typography sx={{ fontWeight: 600, fontSize: 14.5 }}>{tour.title}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
        {tour.summary}
      </Typography>
      <Stack direction="row" spacing={0.5} justifyContent="flex-end" sx={{ mt: 1.5 }}>
        <Button size="small" color="inherit" onClick={onHide}>
          {t('Kapat')}
        </Button>
        <Button size="small" variant="contained" onClick={onStart}>
          {t('Başlat')}
        </Button>
      </Stack>
    </Paper>
  );
}

/** Adımın sayfası: kendi yolu yoksa turunki. */
const stepPath = (tour: TourDef, step: number) => tour.steps[step]?.path ?? tour.path;
const stepIsHere = (tour: TourDef, step: number, here: string) => tourIsHere({ path: stepPath(tour, step) }, here);

/** Menü ekranda mı: telefonda kapalı çekmecedeyken menü durakları gösterilemez. */
const menuShown = () => {
  const el = document.querySelector('[data-nav-group]');
  return !!el && (el.checkVisibility?.({ visibilityProperty: true }) ?? true);
};

export function TourHost({ access, groups }: { access: MyAccess | undefined; groups?: readonly MenuGroupLike[] }) {
  const { pathname, search } = useLocation();
  // Sorgu da adresin parçası: sekmesi menüde ayrı satır olan sayfanın turu (`?sekme=`) yalnız o sekmede açılır.
  const here = pathname + search;
  const navigate = useNavigate();
  const progress = useGuideProgress(!!access);
  const { set } = useGuideMutations();
  const [active, setActive] = useState<{ tour: TourDef; step: number } | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const save = set.mutate;
  /** Az önce biten tur: ardından sıradaki rehber önerilir. */
  const [finished, setFinished] = useState<TourDef | null>(null);

  const begin = useCallback(
    (source: TourDef, from = 0) => {
      const tour = menuShown() ? withMenuStops(source, groups) : source;
      const step = Math.min(Math.max(0, from), tour.steps.length - 1);
      setFinished(null);
      if (!stepIsHere(tour, step, here)) navigate(stepPath(tour, step));
      setActive({ tour, step });
      save({ key: tour.key, status: 'STARTED', step });
    },
    [here, navigate, save, groups],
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
    setActive((a) => (a && !stepIsHere(a.tour, a.step, here) ? null : a));
    setFinished(null);
  }, [here]);

  if (active) {
    const { tour, step } = active;
    const end = (status: 'DONE' | 'SKIPPED' | 'SNOOZED' | 'DISMISSED') => {
      setActive(null);
      // Kısa sayfa tanıtımı kendi başına durur; zinciri yazılmış turlar başlatır.
      if (status === 'DONE' && !tour.intro) setFinished(tour);
      save({ key: tour.key, status, step, remindDays: status === 'SNOOZED' ? 1 : undefined });
    };
    return (
      <TourBalloon
        tour={tour}
        step={step}
        onStep={(n) => {
          setActive({ tour, step: n });
          if (!stepIsHere(tour, n, here)) navigate(stepPath(tour, n));
          save({ key: tour.key, status: 'STARTED', step: n });
        }}
        onFinish={() => end('DONE')}
        onClose={() => end('SKIPPED')}
        onSnooze={() => end('SNOOZED')}
        onDismiss={() => end('DISMISSED')}
      />
    );
  }

  const next = finished && !progress.data?.suggestionsOff ? nextTour(access, finished, progress.data) : undefined;
  if (next) return <NextBox tour={next} onStart={() => begin(next)} onHide={() => setFinished(null)} />;

  const found = suggestedTour(access, here, progress.data);
  if (!found || hidden.has(found.key)) return null;
  const suggestion = menuShown() ? withMenuStops(found, groups) : found;
  const hide = () => setHidden((h) => new Set(h).add(suggestion.key));
  return (
    <SuggestBox
      tour={suggestion}
      // Hiç rehber kaydı yoksa kişi panele ilk kez giriyordur; kutuya verilen her yanıt kayıt bırakır.
      welcome={access && !progress.data?.items.length && !hidden.size ? welcomeText(access) : undefined}
      onStart={() => begin(found)}
      onSnooze={() => {
        hide();
        save({ key: suggestion.key, status: 'SNOOZED', remindDays: 1 });
      }}
      onDismiss={() => {
        // "Bir daha gösterme" bütün sayfalar içindir; turlar Rehberler sayfasında durur ve oradan yeniden açılır.
        hide();
        save({ key: suggestion.key, status: 'DISMISSED' });
        save({ key: '*', status: 'DISMISSED' });
      }}
      onHide={hide}
    />
  );
}
