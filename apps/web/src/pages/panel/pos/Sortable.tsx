/**
 * Sürükleyerek sıralama (POS-2): fare ve dokunmatikte tutamaçtan çekilir
 * (pointer olayları; ek kütüphane yok), klavyede tutamaca odaklanıp Boşluk
 * ile alınır, oklarla taşınır, Boşluk ile bırakılır, Escape ile vazgeçilir.
 *
 * Bırakınca `onReorder` yeni sırayla çağrılır. Söz (Promise) dönerse sonuç
 * gelene kadar yeni sıra gösterilir (iyimser); hata olursa eski sıraya döner.
 */
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import { Box, IconButton } from '@mui/material';
import { type KeyboardEvent, type PointerEvent, useEffect, useId, useMemo, useRef, useState } from 'react';

import { srOnly } from '../srOnly';
import { t } from '../../../i18n';


export function SrOnly({ children, id }: { children: string; id?: string }) {
  return (
    <Box component="span" id={id} sx={srOnly}>
      {children}
    </Box>
  );
}

function move<T>(arr: T[], from: number, to: number): T[] {
  const out = arr.slice();
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Kaydırmanın başladığı kenar payı ve her adımda kayan piksel. */
const EDGE = 72;
const STEP = 10;
function scrollParent(el?: HTMLElement): HTMLElement | Window | null {
  for (let p = el?.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement)
    if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  return el ? window : null;
}

export interface SortableOptions<T> {
  items: T[];
  getId(item: T): string;
  getLabel(item: T): string;
  onReorder(ids: string[]): void | Promise<unknown>;
  disabled?: boolean;
}

export function useSortable<T>({ items, getId, getLabel, onReorder, disabled }: SortableOptions<T>) {
  const listId = useId();
  const helpId = useId();
  const [draft, drawDraft] = useState<string[] | null>(null);
  // Çizim beklenmeden okunur: bırakma, son hareketin çiziminden önce gelebilir.
  const latest = useRef<string[] | null>(null);
  const setDraft = (next: string[] | null) => { latest.current = next; drawDraft(next); };
  const [active, setActive] = useState<{ id: string; mode: 'key' | 'pointer' } | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const handles = useRef(new Map<string, HTMLElement>());
  const activeRef = useRef(active);
  activeRef.current = active;
  const ids = useMemo(() => items.map(getId), [items, getId]);
  const byId = useMemo(() => new Map(items.map((i) => [getId(i), i])), [items, getId]);

  const order = draft ? [...draft.filter((id) => byId.has(id)), ...ids.filter((id) => !draft.includes(id))] : ids;
  const ordered = order.map((id) => byId.get(id)!);
  const label = (id: string) => (byId.has(id) ? getLabel(byId.get(id)!) : '');

  // Klavyeyle taşırken satır yer değiştirince odak tutamakta kalsın.
  useEffect(() => {
    if (active?.mode === 'key') handles.current.get(active.id)?.focus();
  }, [draft, active]);

  const commit = (next: string[]) => {
    setActive(null);
    if (same(next, ids)) {
      setDraft(null);
      return;
    }
    setDraft(next);
    setPending(true);
    Promise.resolve()
      .then(() => onReorder(next))
      .catch(() => setMessage(t('Sıralama kaydedilemedi; eski sıraya dönüldü.')))
      .finally(() => {
        setPending(false);
        setDraft(null);
      });
  };

  const shift = (id: string, to: number) => {
    const cur = latest.current ?? ids;
    const from = cur.indexOf(id);
    if (from < 0 || to < 0 || to >= cur.length || from === to) return;
    setDraft(move(cur, from, to));
    setMessage(t('{ad}: {sira}. sıra, toplam {n}.', { ad: label(id), sira: to + 1, n: cur.length }));
  };

  const onKeyDown = (id: string) => (e: KeyboardEvent) => {
    if (disabled || pending) return;
    const picked = active?.id === id && active.mode === 'key';
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!picked) {
        setDraft(ids);
        setActive({ id, mode: 'key' });
        setMessage(t('{ad} alındı, {sira}. sırada. Yukarı ve aşağı oklarla taşıyın; bırakmak için Boşluk, vazgeçmek için Escape.', { ad: label(id), sira: ids.indexOf(id) + 1 }));
      } else {
        const next = draft ?? ids;
        setMessage(t('{ad} {sira}. sıraya bırakıldı.', { ad: label(id), sira: next.indexOf(id) + 1 }));
        commit(next);
      }
      return;
    }
    if (!picked) return;
    const cur = draft ?? ids;
    const at = cur.indexOf(id);
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      shift(id, at - 1);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      shift(id, at + 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      shift(id, 0);
    } else if (e.key === 'End') {
      e.preventDefault();
      shift(id, cur.length - 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setDraft(null);
      setActive(null);
      setMessage(t('Vazgeçildi; {ad} yerinde kaldı.', { ad: label(id) }));
    }
  };

  const onPointerDown = (id: string) => (e: PointerEvent<HTMLElement>) => {
    if (disabled || pending || e.button !== 0) return;
    pointer.current = e.pointerId;
    point.current = { x: e.clientX, y: window.innerHeight / 2 };
    setDraft(ids);
    setActive({ id, mode: 'pointer' });
  };
  const over = (id: string, x: number, y: number) => {
    const hit = document.elementFromPoint?.(x, y)?.closest<HTMLElement>('[data-sort-id]');
    const target = hit?.dataset.sortList === listId ? hit.dataset.sortId : undefined;
    if (target === undefined || target === id) return;
    const cur = latest.current ?? ids;
    shift(id, cur.indexOf(target));
  };
  const overRef = useRef(over);
  overRef.current = over;
  // Uzun listede hedef ekranın dışındaysa: tutamaç kenardayken sayfa kendiliğinden kayar.
  const point = useRef({ x: 0, y: 0 });
  const pointer = useRef(-1);
  const dragging = active?.mode === 'pointer' ? active.id : null;
  useEffect(() => {
    if (dragging === null) return;
    const timer = window.setInterval(() => {
      const { x, y } = point.current;
      const step = y < EDGE ? -STEP : y > window.innerHeight - EDGE ? STEP : 0;
      if (!step) return;
      scrollParent(handles.current.get(dragging))?.scrollBy(0, step);
      overRef.current(dragging, x, y);
    }, 16);
    return () => window.clearInterval(timer);
  }, [dragging]);

  const drop = (keep: boolean) => {
    if (keep) commit(latest.current ?? ids);
    else {
      setDraft(null);
      setActive(null);
    }
  };
  const dropRef = useRef(drop);
  dropRef.current = drop;
  // Sıra değişince tutamacın düğümü sayfada taşınır ve tarayıcı işaretçiyi ondan koparır; olaylar bu yüzden pencerede dinlenir.
  useEffect(() => {
    if (dragging === null) return;
    const mine = (e: globalThis.PointerEvent) => e.pointerId === undefined || e.pointerId === pointer.current;
    const onMove = (e: globalThis.PointerEvent) => {
      if (!mine(e)) return;
      point.current = { x: e.clientX, y: e.clientY };
      overRef.current(dragging, e.clientX, e.clientY);
    };
    const onUp = (e: globalThis.PointerEvent) => { if (mine(e)) dropRef.current(true); };
    const onCancel = (e: globalThis.PointerEvent) => { if (mine(e)) dropRef.current(false); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [dragging]);

  return {
    ordered,
    pending,
    /** Sıralanan satıra (tr, li, div) verilir. */
    rowProps: (item: T) => {
      const id = getId(item);
      return { 'data-sort-list': listId, 'data-sort-id': id, 'data-dragging': active?.id === id ? 'true' : undefined } as Record<string, string | undefined>;
    },
    isActive: (item: T) => active?.id === getId(item),
    handle: (item: T) => {
      const id = getId(item);
      const picked = active?.id === id;
      return (
        <IconButton
          size="small"
          ref={(el: HTMLButtonElement | null) => {
            if (el) handles.current.set(id, el);
            else handles.current.delete(id);
          }}
          aria-label={t('{getLabel}: sırasını değiştir', { getLabel: getLabel(item) })}
          aria-describedby={helpId}
          aria-pressed={picked}
          disabled={disabled || (pending && !picked)}
          onKeyDown={onKeyDown(id)}
          onPointerDown={onPointerDown(id)}
          onBlur={() => {
            if (active?.id !== id || active.mode !== 'key') return;
            // Satır yer değiştirirken odak bir an düşer; gerçekten ayrıldıysa vazgeçilir.
            window.setTimeout(() => {
              const still = activeRef.current?.id === id && activeRef.current.mode === 'key';
              if (still && document.activeElement !== handles.current.get(id)) {
                setDraft(null);
                setActive(null);
              }
            }, 150);
          }}
          sx={{ touchAction: 'none', cursor: picked ? 'grabbing' : 'grab', color: picked ? 'primary.main' : 'text.secondary', minWidth: 44, minHeight: 44 }}
        >
          <DragIndicatorIcon fontSize="small" />
        </IconButton>
      );
    },
    /** Ekran okuyucu yönergesi ve duyurular; listenin yanında bir kez çizilir. */
    live: (
      <>
        <SrOnly id={helpId}>{t('Sıralamak için sürükleyin ya da Boşluk ile alıp oklarla taşıyın.')}</SrOnly>
        <Box role="status" aria-live="assertive" sx={srOnly}>
          {message}
        </Box>
      </>
    ),
  };
}

/** Sürüklenen satırın görünümü (sx'e eklenir). */
export const draggingSx = {
  '&[data-dragging="true"]': { bgcolor: 'action.selected', outline: '2px dashed', outlineColor: 'primary.main', outlineOffset: -2 },
} as const;
