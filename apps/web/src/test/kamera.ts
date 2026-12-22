/**
 * Kamera testlerinin sahte cihazı: izin yanıtı, görüntünün başlaması ve kare
 * okuması elle tamamlanır. Böylece kişi tam o anda vazgeçerse ne olduğu sınanır.
 */
import { act } from '@testing-library/react';
import { vi } from 'vitest';

type Okuma = { rawValue: string }[];
interface Bekleyen<T> { tamam(deger: T): Promise<void>; hata(ad?: string): Promise<void> }

function bekleyenler<T>() {
  const liste: Bekleyen<T>[] = [];
  const iste = vi.fn(() => new Promise<T>((coz, reddet) => {
    liste.push({
      tamam: (deger) => act(async () => { coz(deger); await Promise.resolve(); }),
      hata: (ad = 'NotAllowedError') => act(async () => { reddet(Object.assign(new Error(ad), { name: ad })); await Promise.resolve(); }),
    });
  }));
  return { liste, iste };
}

/** İki izli yayın: yalnız ilk izin durdurulması yetmez. */
export function yayin() {
  const izler = [{ stop: vi.fn() }, { stop: vi.fn() }];
  return { izler, getTracks: () => izler, durdu: () => izler.every((iz) => iz.stop.mock.calls.length > 0), acik: () => izler.every((iz) => iz.stop.mock.calls.length === 0) };
}
export type Yayin = ReturnType<typeof yayin>;

export function sahteKamera() {
  const izin = bekleyenler<Yayin>();
  const oynat = bekleyenler<void>();
  const kare = bekleyenler<Okuma>();
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: izin.iste } });
  vi.stubGlobal('BarcodeDetector', class { detect = kare.iste; });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(oynat.iste);
  return { izin, oynat, kare };
}

export function kamerayiKaldir() {
  delete (navigator as { mediaDevices?: unknown }).mediaDevices;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
}

/**
 * jsdom adresi değiştirilemez ve sayfa yenileyemez. Gerçek adresi okuyan,
 * yenileme ile başka yere gitme isteklerini sayan bir vekil konur.
 */
export function adresiIzle(ustune: { origin?: string } = {}) {
  const gercek = document.defaultView!.location;
  const yenile = vi.fn();
  const git = vi.fn();
  vi.stubGlobal('open', git);
  vi.stubGlobal('location', new Proxy({}, {
    get: (_, ad) => {
      if (ad === 'reload') return yenile;
      if (ad === 'assign' || ad === 'replace') return git;
      if (ad in ustune) return ustune[ad as 'origin'];
      const deger = Reflect.get(gercek, ad) as unknown;
      return typeof deger === 'function' ? (deger as () => unknown).bind(gercek) : deger;
    },
    set: (_, ad, deger) => { git(ad, deger); return true; },
  }));
  return { yenile, git };
}
