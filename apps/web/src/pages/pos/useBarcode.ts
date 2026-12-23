/**
 * Barkod okuyucu: okuyucular klavye gibi davranır, karakterleri çok hızlı
 * (genelde <35 ms arayla) yazıp Enter'la bitirir. Global tuş tamponu bu
 * hızdaki diziyi yakalar; insan yazısı tampona birikmez.
 */
import { useLayoutEffect, useRef } from 'react';

export interface BarcodeBufferOptions {
  onScan(code: string): void;
  /** İki karakter arasındaki en uzun süre (ms). */
  maxGapMs?: number;
  /** En kısa barkod. */
  minLength?: number;
}

export interface BarcodeBuffer {
  /** Tuşu işler; Enter bir okuma bitirdiyse true döner (varsayılan davranış engellenmeli). */
  key(key: string, time: number): boolean;
  reset(): void;
}

export function createBarcodeBuffer({ onScan, maxGapMs = 35, minLength = 4 }: BarcodeBufferOptions): BarcodeBuffer {
  let buf = '';
  let last = 0;
  return {
    key(key, time) {
      if (key === 'Enter') {
        const code = buf;
        const fast = time - last <= maxGapMs * 3;
        buf = '';
        if (code.length >= minLength && fast) {
          onScan(code);
          return true;
        }
        return false;
      }
      if (key.length !== 1) return false; // Shift, Alt vb. tamponu bozmaz
      if (!buf || time - last > maxGapMs) buf = key;
      else buf += key;
      last = time;
      return false;
    },
    reset() {
      buf = '';
      last = 0;
    },
  };
}

/** Odak bir yazı alanındaysa okuyucu oraya yazar; global tampon karışmaz. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    return !['button', 'checkbox', 'radio', 'submit', 'reset'].includes(type);
  }
  return false;
}

/** Pencere düzeyinde barkod dinleyicisi. `enabled` false iken (pencere açık, kilitli) çalışmaz. */
export function useBarcode(onScan: (code: string) => void, enabled = true, market = false) {
  const scanRef = useRef(onScan);
  scanRef.current = onScan;
  // Ekranla aynı anda bağlanır: ürünler göründüğü an okutulan barkod kaybolmaz.
  useLayoutEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout>;
    let joined = '';
    const buffer = createBarcodeBuffer({ minLength: market ? 1 : 4, onScan: (c) => {
      if (!market) return scanRef.current(c);
      joined += c;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (/^[0-9A-Za-z.-]{3,40}$/.test(joined) && !document.hidden && !document.querySelector('[role="dialog"], [role="menu"]')) scanRef.current(joined);
        joined = '';
      }, 150);
    } });
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isEditableTarget(e.target) || document.querySelector('[role="dialog"], [role="menu"]')) {
        buffer.reset();
        return;
      }
      if (buffer.key(e.key, e.timeStamp || performance.now())) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', handler, true);
    return () => { clearTimeout(timer); window.removeEventListener('keydown', handler, true); };
  }, [enabled, market]);
}
