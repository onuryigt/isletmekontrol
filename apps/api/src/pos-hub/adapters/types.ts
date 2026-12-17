/**
 * Kasa adaptörleri (34. aşama). Bir adaptör, bir kasa firmasının
 * API'sinden satışları bizim ortak biçimimize (`NormalizedSale`) çevirerek
 * çeker. Veritabanına dokunmaz: ne çekileceğini durum (`state`) ve
 * `known` geri çağrısıyla bilir, sonucu çağırana döndürür. Yeni bir kasa
 * markası eklemek için bu arayüzü uygulayan bir dosya yazıp
 * `adapters/index.ts`'e eklemek yeter.
 */
import type { NormalizedPriceChange, NormalizedSale } from '../../sales/normalized';

export type Json = Record<string, unknown>;

export interface PulledDayClose {
  businessDate: string;
  zNo: string | null;
  /** Kuruş. */
  total: number;
  receiptCount: number | null;
  cashTotal: number | null;
  cardTotal: number | null;
}

export interface PullContext<C, S> {
  sourceId: string;
  branchId: string;
  timeZone: string;
  /** Gün sonu mutabakatının şube yerel saatindeki dakika sınırı. */
  dayShift?: number;
  config: C;
  secret: S;
  state: Json | null;
  now: Date;
  fetch: typeof fetch;
  /** Bu kaynakta kayıtlı fişler: dış kimlik → son yazılma anı. */
  known(externalIds: string[]): Promise<Map<string, Date>>;
}

export interface PullResult<S> {
  sales: NormalizedSale[];
  /** Ürün fiyatı değişiklikleri, kasa veriyorsa (38. aşama). */
  priceChanges?: NormalizedPriceChange[];
  dayCloses: PulledDayClose[];
  state: Json;
  /** Değiştiyse (ör. yenilenen erişim jetonu) yeniden şifrelenip saklanır. */
  secret?: S;
  /** false: daha çekilecek veri var; bir sonraki çalışma kısa süre sonra. */
  done: boolean;
  /** Kasa firmasına yapılan istek sayısı (kredi harcayan API'ler için). */
  requests: number;
}

export interface TestResult {
  message: string;
  /** Kasa firmasındaki şubeler (merkez anahtarında seçim için). */
  branches?: { id: string; name: string }[];
  requests: number;
}

export type AdapterErrorCode = 'AUTH' | 'CREDITS' | 'PACKAGE' | 'RATE_LIMIT' | 'NETWORK' | 'BAD_RESPONSE' | 'CONFIG';

/** Kasa firmasından gelen, kullanıcıya gösterilebilir hata. */
export class AdapterError extends Error {
  constructor(
    message: string,
    readonly code: AdapterErrorCode,
    /** Bu kadar saniye sonra tekrar denenmeli (429). */
    readonly retryAfterSec?: number,
  ) {
    super(message);
  }
}

export interface PullAdapter<C = Json, S = Json> {
  key: string;
  label: string;
  /** Yöneticiye gösterilen kısa not (ör. istek başına kredi harcar). */
  note: string;
  parseConfig(input: unknown): C;
  parseSecret(input: unknown, previous?: S | null): S;
  /** Ekranda gösterilecek ipucu (ör. "••••a1b2"). Sırrın kendisi asla dönmez. */
  secretHint(secret: S): string | null;
  /** Gizli olmayan ayarlar, ekranda gösterilmek üzere. */
  publicConfig(config: C): Json;
  test(ctx: PullContext<C, S>): Promise<TestResult & { secret?: S }>;
  pull(ctx: PullContext<C, S>): Promise<PullResult<S>>;
}
