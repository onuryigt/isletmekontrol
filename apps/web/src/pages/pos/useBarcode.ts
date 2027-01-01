/**
 * Barkod okuyucu: okuyucular klavye gibi davranır, karakterleri çok hızlı
 * (genelde <35 ms arayla) yazıp Enter'la bitirir. Global tuş tamponu bu
 * hızdaki diziyi yakalar; insan yazısı tampona birikmez.
 */
import { useLayoutEffect, useRef } from 'react';

import { isBoardingPass } from '../../lib/boardingPass';

/** Okuyucunun iki tuşu arasındaki en uzun süre. */
export const SCAN_GAP_MS = 35;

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
  /** Okuma sürüyor mu: son tuş okuyucu hızında geldi. */
  reading(time: number): boolean;
  reset(): void;
}

export function createBarcodeBuffer({ onScan, maxGapMs = SCAN_GAP_MS, minLength = 4 }: BarcodeBufferOptions): BarcodeBuffer {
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
    reading: (time) => !!buf && time - last <= maxGapMs,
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

interface Options {
  /** Her okuma bitince, kod işlenmeden önce: ekran okuyucunun tuşlarını bırakır. */
  onRead?(): void;
  /** Dinleyici bir pencerenin içindedir: üstünde başka pencere yoksa çalışır. */
  inDialog?: boolean;
}

/** Pencere düzeyinde barkod dinleyicisi. `enabled` false iken (pencere açık, kilitli) çalışmaz. */
export function useBarcode(onScan: (code: string) => void, enabled = true, market = false, { onRead, inDialog = false }: Options = {}) {
  const scanRef = useRef(onScan);
  scanRef.current = onScan;
  const readRef = useRef(onRead);
  readRef.current = onRead;
  // Ekranla aynı anda bağlanır: ürünler göründüğü an okutulan barkod kaybolmaz.
  useLayoutEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout>;
    let joined = '';
    const covered = () => document.querySelectorAll('[role="dialog"], [role="menu"]').length > (inDialog ? 1 : 0);
    const buffer = createBarcodeBuffer({ minLength: market ? 1 : 4, onScan: (c) => {
      readRef.current?.();
      if (!market) return scanRef.current(c);
      joined += c;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if ((/^[0-9A-Za-z.-]{3,40}$/.test(joined) || isBoardingPass(joined)) && !document.hidden && !covered()) scanRef.current(joined);
        joined = '';
      }, 150);
    } });
    let spaced = false;
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isEditableTarget(e.target) || covered()) {
        buffer.reset();
        return;
      }
      const time = e.timeStamp || performance.now();
      // Koddaki boşluk, odaktaki düğmeye basmaz.
      if (e.key === ' ' && buffer.reading(time)) { e.preventDefault(); spaced = true; }
      if (buffer.key(e.key, time)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const release = (e: KeyboardEvent) => {
      if (e.key !== ' ' || !spaced) return;
      spaced = false;
      e.preventDefault();
    };
    window.addEventListener('keydown', handler, true);
    window.addEventListener('keyup', release, true);
    return () => { clearTimeout(timer); window.removeEventListener('keydown', handler, true); window.removeEventListener('keyup', release, true); };
  }, [enabled, market, inDialog]);
}
