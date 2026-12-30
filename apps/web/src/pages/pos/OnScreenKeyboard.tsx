import { isTablet, nativeKeyboardOnly } from './keyboardPolicy';
import { useHoldRepeat } from './useHoldRepeat';
/**
 * D1-12: isteğe bağlı ekran klavyesi (dokunmatik kasa). Terminal ayarı
 * Tabletlerde veya `onScreenKeyboard` açıkken bağlanan alanlar sistem klavyesini açmaz
 * (`inputMode="none"`); alana DOKUNULUNCA ekranın altında uygulamanın
 * klavyesi açılır. Klavyeyle ya da barkodla odaklanınca (F2, okutma)
 * açılmaz — barkod alanı klavye açmadan odaklanır (Kardo K kod/D:116).
 * Telefon cihaz klavyesini kullanır. Masaüstünde `hideSoftKeyboard` açık ve ekran klavyesi kapalıysa yalnız sistem
 * klavyesi bastırılır (barkod okuyuculu kasa).
 *
 * Kullanım: alan `useOskField({ value, onChange, layout })` döndürdüğünü
 * `slotProps.htmlInput`'a yayar. Sağlayıcı yoksa hiçbir şey değişmez.
 */
import BackspaceOutlinedIcon from '@mui/icons-material/BackspaceOutlined';
import KeyboardHideOutlinedIcon from '@mui/icons-material/KeyboardHideOutlined';
import KeyboardReturnIcon from '@mui/icons-material/KeyboardReturn';
import { Box, ButtonBase, GlobalStyles, Paper, Portal, useMediaQuery } from '@mui/material';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useLanguage } from './terminalLanguage';
import { useDs } from '../../design/ds';

export type OskLayout = 'text' | 'numeric';

interface Binding {
  value: string;
  onChange(v: string): void;
  /** Seçim aralığını kendisi yöneten alanlara yazılacak karakter, silmede boş dize. */
  onEdit?(character: string): void;
  onEnter?(): void;
  layout: OskLayout;
  label?: string;
  maxLength?: number;
}

interface OskCtx {
  enabled: boolean;
  hideSystem: boolean;
  activeId: string | null;
  open(id: string, get: () => Binding): void;
  close(id?: string): void;
}

const Ctx = createContext<OskCtx | null>(null);

const TEXT_ROWS = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'ı', 'o', 'p', 'ğ', 'ü'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'ş', 'i'],
  ['shift', 'z', 'x', 'c', 'v', 'b', 'n', 'm', 'ö', 'ç', '.', 'back'],
  ['@', '-', 'space', 'enter', 'hide'],
] as const;
const NUM_ROWS = [
  ['7', '8', '9'],
  ['4', '5', '6'],
  ['1', '2', '3'],
  [',', '0', 'back'],
  ['hide', 'enter'],
] as const;

const SHORT_NUM_ROWS = [NUM_ROWS[0], NUM_ROWS[1], NUM_ROWS[2], ['hide', ',', '0', 'back', 'enter']] as const;

/** Tuşu metne uygular (imleç her zaman sonda). */
export function applyOskKey(text: string, key: string, opts: { upper?: boolean; maxLength?: number; layout?: OskLayout } = {}): string {
  if (key === 'back') return text.slice(0, -1);
  const ch = key === 'space' ? ' ' : opts.upper ? key.toLocaleUpperCase('tr-TR') : key;
  if (opts.layout === 'numeric' && ch === ',' && /[.,]/.test(text)) return text;
  if (opts.maxLength && text.length >= opts.maxLength) return text;
  return text + ch;
}

export function OskProvider({ enabled: requested, hideSystem: suppress = false, children }: { enabled: boolean; hideSystem?: boolean; children: ReactNode }) {
  const native = nativeKeyboardOnly();
  const enabled = isTablet() || (requested && !native);
  const hideSystem = suppress && !native;
  const [active, setActive] = useState<{ id: string; get: () => Binding } | null>(null);
  const open = useCallback((id: string, get: () => Binding) => setActive({ id, get }), []);
  const close = useCallback((id?: string) => setActive((a) => (!id || a?.id === id ? null : a)), []);
  useEffect(() => {
    if (!enabled) setActive(null);
  }, [enabled]);
  const value = useMemo<OskCtx>(() => ({ enabled, hideSystem, activeId: active?.id ?? null, open, close }), [enabled, hideSystem, active, open, close]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {enabled && active && <Keyboard key={active.id} get={active.get} onClose={() => close(active.id)} />}
    </Ctx.Provider>
  );
}

let oskSeq = 0;

/** Bir alanı ekran klavyesine bağlar; dönen özellikler `slotProps.htmlInput`'a yayılır. */
export function useOskField(b: Omit<Binding, 'layout'> & { layout?: OskLayout }): { inputMode?: 'none'; onPointerDown?(): void; onClick?(): void; onBlur?(): void; 'aria-haspopup'?: 'true'; 'data-osk'?: string } {
  const ctx = useContext(Ctx);
  const idRef = useRef<string>('');
  if (!idRef.current) idRef.current = `osk-${++oskSeq}`;
  const ref = useRef<Binding>({ layout: 'text', ...b });
  ref.current = { layout: 'text', ...b };
  const id = idRef.current;
  const close = ctx?.close;
  // Alan kaybolunca (pencere kapandı) klavye de kapanır.
  useEffect(() => () => close?.(id), [close, id]);
  if (!ctx) return {};
  if (!ctx.enabled) return ctx.hideSystem ? { inputMode: 'none' } : {};
  return {
    inputMode: 'none',
    'aria-haspopup': 'true',
    'data-osk': ctx.activeId === id ? 'open' : 'closed',
    ...(isTablet() ? { onClick: () => ctx.open(id, () => ref.current) } :
      { onPointerDown: () => ctx.open(id, () => ref.current) }),
    onBlur: () => {
      // Klavye tuşları odağı almaz; odak başka yere gittiyse kapanır.
      setTimeout(() => {
        if (!(document.activeElement instanceof HTMLElement) || document.activeElement.closest('[data-osk-panel]') === null) close?.(id);
      }, 0);
    },
  };
}

/** Sistem klavyesi bastırılsın mı (ekran klavyesi ya da "ekran klavyesini gizle" açık). */
export function useSystemKeyboardHidden(): boolean {
  const c = useContext(Ctx);
  return !!c && (c.enabled || c.hideSystem);
}

/** Ekran klavyesinin açık olup olmadığı (testler ve yerleşim için). */
export function useOskOpen(): boolean {
  return !!useContext(Ctx)?.activeId;
}

function Keyboard({ get, onClose }: { get: () => Binding; onClose(): void }) {
  const ds = useDs();
  const { t: tr } = useLanguage();
  // Portal ilk yerleşimden sonra bağlanabilir. Ölçümü gerçek tuş takımı bağlanınca başlat.
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const node = panel;
    if (!node) return;
    const root = document.documentElement.style;
    const update = () => {
      const { height, top } = node.getBoundingClientRect();
      if (!height) return;
      root.setProperty('--pos-osk-height', Math.ceil(height) + 'px');
      const field = document.querySelector<HTMLElement>('[data-osk="open"]');
      if (!field) return;
      // Scroll the nearest usable containers, stopping once the field clears the keys.
      for (let el = field.parentElement; el; el = el.parentElement) {
        if (el.scrollHeight <= el.clientHeight || !/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
        const bounds = el.getBoundingClientRect();
        const offset = field.getBoundingClientRect().bottom - Math.min(top, bounds.bottom) + 12;
        if (offset > 0) el.scrollTop += offset;
      }
    };
    update();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    observer?.observe(node);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('resize', update);
      observer?.disconnect();
      root.removeProperty('--pos-osk-height');
    };
  }, [panel]);
  const [upper, setUpper] = useState(false);
  const b = get();
  const short = useMediaQuery('(max-height: 420px)');
  const rows = b.layout === 'numeric' ? (short ? SHORT_NUM_ROWS : NUM_ROWS) : TEXT_ROWS;

  const press = (key: string) => {
    const cur = get();
    if (key === 'shift') return setUpper((u) => !u);
    if (key === 'hide') return onClose();
    if (key === 'enter') {
      onClose();
      cur.onEnter?.();
      return;
    }
    if (cur.onEdit) cur.onEdit(applyOskKey('', key, { upper }));
    else cur.onChange(applyOskKey(cur.value, key, { upper, maxLength: cur.maxLength, layout: cur.layout }));
    if (upper) setUpper(false);
  };
  const erase = useHoldRepeat(() => press('back'));

  const label = (k: string) =>
    k === 'back' ? tr('Sil', 'Delete') : k === 'enter' ? tr('Tamam', 'OK') : k === 'hide' ? tr('Klavyeyi kapat', 'Close keyboard') : k === 'shift' ? tr('Büyük harf', 'Uppercase') : k === 'space' ? tr('Boşluk', 'Space') : k === ',' ? tr('Virgül', 'Comma') : upper ? k.toLocaleUpperCase('tr-TR') : k;

  return (
    <Portal>
      {/* Pencereler klavyenin üstünde kalsın: açıkken pencere kabı yukarı hizalanır. */}
      <GlobalStyles styles={{ '.MuiDialog-container': { alignItems: 'flex-start !important', paddingTop: 8 },
        '.MuiDialog-container > .MuiDialog-paper': { maxHeight: 'calc(100dvh - var(--pos-osk-height, 0px) - 52px) !important' },
        '.MuiDialog-container > .MuiDialog-paperFullScreen': { maxHeight: 'calc(100dvh - var(--pos-osk-height, 0px) - 8px) !important' } }} />
      <Paper
        ref={setPanel}
        data-osk-panel
        role="group"
        aria-label={`${tr('Ekran klavyesi', 'On-screen keyboard')}${b.label ? `: ${b.label}` : ''}`}
        elevation={8}
        onPointerDown={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
        sx={{
          position: 'fixed',
          maxHeight: '65dvh',
          overflowY: 'auto',
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 1600,
          bgcolor: ds.surface2,
          borderTop: `1px solid ${ds.line2}`,
          borderRadius: '16px 16px 0 0',
          px: { xs: 0.75, sm: 1.5 },
          pt: 1,
          pb: 'calc(8px + env(safe-area-inset-bottom))',
        }}
      >
        <Box sx={{ mx: 'auto', maxWidth: b.layout === 'numeric' ? 360 : 1040, display: 'grid', gap: 0.75 }}>
          {rows.map((row, i) => (
            <Box key={i} sx={{ display: 'flex', gap: 0.75, justifyContent: 'center' }}>
              {row.map((k) => {
                const wide = k === 'space' ? 5 : k === 'enter' || k === 'hide' ? 2 : k === 'shift' || k === 'back' ? 1.5 : 1;
                const strong = k === 'enter';
                return (
                  <ButtonBase
                    key={k}
                    tabIndex={-1}
                    aria-label={label(k)}
                    aria-pressed={k === 'shift' ? upper : undefined}
                    {...(k === 'back' ? erase : { onClick: () => press(k) })}
                    sx={{
                      flex: wide,
                      minWidth: 0,
                      height: 'clamp(42px, 7dvh, 54px)',
                      touchAction: 'manipulation',
                      borderRadius: '10px',
                      fontSize: 20,
                      fontWeight: 600,
                      bgcolor: strong ? ds.button : k === 'shift' && upper ? ds.accentSoft : ds.surface,
                      color: strong ? ds.buttonText : ds.ink,
                      border: `1px solid ${strong ? ds.button : ds.line}`,
                      '&:active': { transform: 'scale(0.96)' },
                    }}
                  >
                    {k === 'back' ? <BackspaceOutlinedIcon /> : k === 'enter' ? <KeyboardReturnIcon /> : k === 'hide' ? <KeyboardHideOutlinedIcon /> : k === 'shift' ? '⇧' : k === 'space' ? tr('Boşluk', 'Space') : upper ? k.toLocaleUpperCase('tr-TR') : k}
                  </ButtonBase>
                );
              })}
            </Box>
          ))}
        </Box>
      </Paper>
    </Portal>
  );
}

/** Not alanında cihaz tercihi ile otomatik dokunma algısını ayrı tut. */
export function useNoteKeyboardPolicy() {
  const ctx = useContext(Ctx);
  const policy = isTablet() || ctx?.enabled ? 'app' : ctx?.hideSystem ? 'manual' : 'auto';
  return { policy, closeFieldKeyboard: ctx?.close };
}
