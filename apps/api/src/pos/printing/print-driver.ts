/**
 * POS-6: sunucu tarafı yazdırma sürücüsü (`PosPrinter.connection = CLOUD`).
 * Ağ ve USB yazıcılar şubedeki köprüden basılır (bridge*.ts); bulut
 * yazıcılar bu arayüzle. Gerçek bulut sürücüsü yok (kasa ajanına ESC/POS
 * çıkışı eklenecek, docs/pos-plan.md "gerçek entegrasyona kalanlar").
 *
 * `PRINT_DRIVER`:
 *  - `fake` (geliştirme ve test varsayılanı): hiçbir şey basmaz; içerik zaten
 *    işte metin olarak saklıdır ve panelde ön izlenir. Kip yazıcının
 *    ayarından (`settings.fakeMode`): success (varsayılan), paper_out,
 *    offline, timeout, cover_open, flaky (ilk `settings.fakeFailFirst` deneme
 *    — varsayılan 2 — `settings.fakeFailCode` ile düşer, sonra basar).
 *    Üretimde kullanılamaz (fiş basılmadan "basıldı" görünürdü).
 *  - `none` (üretim varsayılanı): her iş NO_PRINTER ile düşer.
 */
import type { PrintErrorCode } from './print-types';

export interface DriverJob {
  id: string;
  attempt: number;
  kind: string;
  content: string;
  document: unknown;
  copies: number;
}

export interface DriverPrinter {
  id: string;
  name: string;
  connection: string;
  deviceType: string;
  columns: number;
  settings: unknown;
}

export type DriverResult = { ok: true } | { ok: false; code: PrintErrorCode; message: string };

export interface PrintDriver {
  readonly name: string;
  print(job: DriverJob, printer: DriverPrinter): Promise<DriverResult>;
}

export const FAKE_MODES = ['success', 'paper_out', 'offline', 'timeout', 'cover_open', 'flaky'] as const;
export type FakeMode = (typeof FAKE_MODES)[number];

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export class FakePrintDriver implements PrintDriver {
  readonly name = 'fake';
  /** Testte son basılanlar (yalnız kimlik; içerik işte saklı). */
  readonly printed: string[] = [];

  async print(job: DriverJob, printer: DriverPrinter): Promise<DriverResult> {
    const s = asRecord(printer.settings);
    const mode = (FAKE_MODES as readonly string[]).includes(String(s.fakeMode)) ? (s.fakeMode as FakeMode) : 'success';
    switch (mode) {
      case 'paper_out':
        return {
          ok: false,
          code: 'PAPER_OUT',
          message: 'Yazıcıda kağıt bitti (sahte sürücü).',
        };
      case 'offline':
        return {
          ok: false,
          code: 'OFFLINE',
          message: 'Yazıcıya ulaşılamıyor (sahte sürücü).',
        };
      case 'cover_open':
        return {
          ok: false,
          code: 'COVER_OPEN',
          message: 'Yazıcının kapağı açık (sahte sürücü).',
        };
      case 'timeout':
        return {
          ok: false,
          code: 'TIMEOUT',
          message: 'Yazıcı yanıt vermedi (sahte sürücü).',
        };
      case 'flaky': {
        const n = Number(s.fakeFailFirst ?? 2);
        if (job.attempt <= (Number.isFinite(n) ? n : 2)) {
          const code = (typeof s.fakeFailCode === 'string' ? s.fakeFailCode : 'OFFLINE') as PrintErrorCode;
          return {
            ok: false,
            code,
            message: `Sahte sürücü ${job.attempt}. denemede düştü.`,
          };
        }
        break;
      }
      default:
        break;
    }
    this.printed.push(job.id);
    return { ok: true };
  }
}

export class DisabledPrintDriver implements PrintDriver {
  readonly name = 'none';
  async print(): Promise<DriverResult> {
    return {
      ok: false,
      code: 'NO_PRINTER',
      message: 'Sunucu yazdırma sürücüsü kapalı (PRINT_DRIVER=none). Yazıcıyı ağ/USB olarak köprüye bağlayın.',
    };
  }
}

export function printDriverFromEnv(env: NodeJS.ProcessEnv = process.env): PrintDriver {
  const production = env.NODE_ENV === 'production';
  const driver = env.PRINT_DRIVER || (production ? 'none' : 'fake');
  switch (driver) {
    case 'none':
      return new DisabledPrintDriver();
    case 'fake':
      if (production) throw new Error('PRINT_DRIVER=fake üretimde kullanılamaz (fiş basılmadan "basıldı" görünürdü).');
      return new FakePrintDriver();
    default:
      throw new Error(`Bilinmeyen PRINT_DRIVER: ${driver} (fake ya da none olmalı).`);
  }
}
