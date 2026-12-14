/**
 * POS-4b: uzun basış ve sağ tık. Dokunmatikte (ve kalemde) ≈500 ms basılı
 * tutmak, farede sağ tık (`contextmenu`) aynı menüyü açar. Parmak kayarsa
 * (kaydırma) ya da erken kalkarsa iptal olur. Uzun basıştan sonra gelen
 * tıklama yutulur (menü açılınca alttaki öğe ayrıca seçilmesin).
 * Klavye karşılığı: odaklı öğede menü tuşu ya da Shift+F10.
 */
import { type KeyboardEvent, type MouseEvent, type PointerEvent, useCallback, useEffect, useRef } from 'react';

export const LONG_PRESS_MS = 500;
/** Bu kadar pikselden çok kayan parmak kaydırıyor sayılır. */
export const LONG_PRESS_SLOP = 10;

export interface LongPressHandlers {
  onPointerDown(e: PointerEvent): void;
  onPointerMove(e: PointerEvent): void;
  onPointerUp(e: PointerEvent): void;
  onPointerCancel(e: PointerEvent): void;
  onPointerLeave(e: PointerEvent): void;
  onContextMenu(e: MouseEvent): void;
  onClickCapture(e: MouseEvent): void;
  onKeyDown(e: KeyboardEvent): void;
}

/** `open` false dönerse (ör. kalem gönderiliyor) hiçbir şey yutulmaz. */
export function useLongPress(open: () => boolean | void, opts: { ms?: number; disabled?: boolean } = {}): LongPressHandlers {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const openRef = useRef(open);
  openRef.current = open;
  const disabled = !!opts.disabled;
  const ms = opts.ms ?? LONG_PRESS_MS;

  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    start.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);

  const fire = useCallback(() => {
    const r = openRef.current();
    fired.current = r !== false;
  }, []);

  return {
    onPointerDown: (e) => {
      fired.current = false;
      // Fare sağ tıkla açar; uzun basış dokunmatik ve kalem içindir.
      if (disabled || e.pointerType === 'mouse' || e.button > 0) return;
      cancel();
      start.current = { x: e.clientX, y: e.clientY };
      timer.current = setTimeout(() => {
        timer.current = undefined;
        start.current = null;
        fire();
      }, ms);
    },
    onPointerMove: (e) => {
      const s = start.current;
      if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > LONG_PRESS_SLOP) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onContextMenu: (e) => {
      if (disabled) return;
      e.preventDefault();
      // Dokunmatikte uzun basış tarayıcının contextmenu olayını da üretir: bir kez açılsın.
      if (fired.current) return;
      const touch = start.current !== null;
      cancel();
      const r = openRef.current();
      // Basılı parmağın kalkışındaki tıklama yutulsun; fare sağ tıkı tıklama üretmez.
      if (touch) fired.current = r !== false;
    },
    onClickCapture: (e) => {
      if (!fired.current) return;
      fired.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
    onKeyDown: (e) => {
      if (disabled) return;
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
        e.preventDefault();
        e.stopPropagation();
        openRef.current();
      }
    },
  };
}

// ---- Masa kartı: uzun basış / sağ tık menüsü + sürükle-bırak ----

export interface CardDrag {
  /** Bu kart sürüklenebilir mi (dolu, tek adisyon, yetki var). */
  canDrag: boolean;
  onDragStart(x: number, y: number): void;
  onDragMove(x: number, y: number): void;
  onDrop(x: number, y: number): void;
  onDragCancel(): void;
}

/** Fare bu kadar kayınca sürükleme başlar. */
export const DRAG_SLOP = 6;

/**
 * Masa kartının işaretçi hareketleri: fare sol tuşla kaydırınca sürükler,
 * sağ tık menüyü açar. Dokunmatikte ≈500 ms basılı tutunca kart "tutulur":
 * parmak kalkarsa menü açılır, kayarsa sürüklenir; tutulmadan kayan parmak
 * kaydırmadır (iptal). Klavye: menü tuşu / Shift+F10 menüyü açar.
 */
export function useCardGesture(onMenu: (() => void) | undefined, drag?: CardDrag) {
  type S = { id: number; type: string; x: number; y: number; ready: boolean; dragging: boolean };
  const s = useRef<S | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fired = useRef(false);
  const menuRef = useRef(onMenu);
  menuRef.current = onMenu;
  const dragRef = useRef(drag);
  dragRef.current = drag;

  const clear = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    s.current = null;
  }, []);

  // Tutulan kartta parmak kayınca sayfa kaymasın (pasif olmayan dinleyici).
  useEffect(() => {
    const stop = (e: TouchEvent) => {
      if (s.current?.ready && e.cancelable) e.preventDefault();
    };
    window.addEventListener('touchmove', stop, { passive: false });
    return () => {
      window.removeEventListener('touchmove', stop);
      clear();
    };
  }, [clear]);

  const active = !!onMenu || !!drag?.canDrag;
  return {
    onPointerDown: (e: PointerEvent) => {
      fired.current = false;
      if (!active || e.button > 0) return;
      clear();
      const mouse = e.pointerType === 'mouse';
      s.current = { id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY, ready: mouse, dragging: false };
      if (!mouse) {
        timer.current = setTimeout(() => {
          timer.current = undefined;
          if (!s.current) return;
          s.current.ready = true;
          (navigator as Navigator & { vibrate?(ms: number): boolean }).vibrate?.(15);
        }, LONG_PRESS_MS);
      }
    },
    onPointerMove: (e: PointerEvent) => {
      const st = s.current;
      if (!st || e.pointerId !== st.id) return;
      const d = dragRef.current;
      if (!st.dragging) {
        const dist = Math.hypot(e.clientX - st.x, e.clientY - st.y);
        if (!st.ready) {
          if (dist > LONG_PRESS_SLOP) clear();
          return;
        }
        if (!d?.canDrag || dist <= DRAG_SLOP) return;
        st.dragging = true;
        try {
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        } catch {
          /* yakalama yok: olaylar yine gelir */
        }
        d.onDragStart(e.clientX, e.clientY);
      }
      d?.onDragMove(e.clientX, e.clientY);
    },
    onPointerUp: (e: PointerEvent) => {
      const st = s.current;
      if (!st || e.pointerId !== st.id) return;
      clear();
      if (st.dragging) {
        fired.current = true;
        dragRef.current?.onDrop(e.clientX, e.clientY);
      } else if (st.type !== 'mouse' && st.ready && menuRef.current) {
        fired.current = true;
        menuRef.current();
      }
    },
    onPointerCancel: () => {
      const st = s.current;
      clear();
      if (st?.dragging) dragRef.current?.onDragCancel();
    },
    onContextMenu: (e: MouseEvent) => {
      if (!active) return;
      e.preventDefault();
      // Dokunmatik uzun basış: menü parmak kalkınca açılır (kayarsa sürükleme).
      if (s.current && s.current.type !== 'mouse') {
        s.current.ready = true;
        return;
      }
      menuRef.current?.();
    },
    onClickCapture: (e: MouseEvent) => {
      if (!fired.current) return;
      fired.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (!menuRef.current) return;
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
        e.preventDefault();
        e.stopPropagation();
        menuRef.current();
      }
    },
  };
}
