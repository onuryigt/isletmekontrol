/**
 * Dosyada sütun seçme. Anahtarlar raporun ekran yanıtındaki `columns[].key`
 * değerleridir; virgülle ayrılır, her biri adres kodlamasıyla yazılır
 * (platform adında virgül olabilir).
 */
import { BadRequestException } from '@nestjs/common';

import { tmsg } from '../i18n/msg';

const MAX_COLUMNS = 400;

/**
 * Yalnız verisi (KDV oranı, paket platformu, gün), ayarı ya da izni varken
 * çıkan sütunlar. Kayıtlı abonelikte o dönem çıkmazsa hata değildir, yazılmaz.
 */
const COST = /^(unitCost|cost|treatCost|costBase|grossProfit|margin|coverage|costStatus)$/;
const SOMETIMES: Record<string, RegExp> = {
  ledger: /^(tax_\d+|receiptTax)$/,
  'ledger-receipts': /^((base|tax)_\d+|pay_[A-Z_]+|treat|service|tip|cancelled|taxDelta|receiptBase|receiptTax|unallocated|taxUnknown)$/,
  branches: /^(platform_.+|platformOther|avgBasketAll)$/,
  // Uzun günlük ödeme tablosunda günler satıra, ödeme tipleri sütuna geçer; seçim iki yönde de tanınır.
  matrix: /^(label|day|b_.+|m_.+)$/,
  removed: /^b_\d{4}-\d\d-\d\d$/,
  'days-side': /^d_\d{4}-\d\d-\d\d$/,
  'staff-matrix': /^(c_\d+|other)$/,
  'branch-sell-counts': /^(b_.+|bundleQty|bundleExtra)$/,
  'branch-count-diff': /^b_.+$/,
  'branch-vat': /^b_.+$/,
  'branch-invoices': /^b_.+$/,
  'option-sales': /^b_.+$/,
  'option-groups': /^business$/,
  'sell-counts': COST,
  treats: COST,
  campaigns: /^business$/,
  // Ödeme kesintisi oranı tanımlıyken.
  register: /^(feeRate|fee|netCollected)$/,
  discounts: /^alert$/,
  'staff-hours': /^alert$/,
};

export function columnKeys(raw: string | undefined): string[] {
  if (!raw) return [];
  const keys = raw.split(',').map((k) => {
    try {
      return decodeURIComponent(k).trim();
    } catch {
      throw new BadRequestException('Sütun seçimi okunamadı.');
    }
  });
  if (keys.length > MAX_COLUMNS) throw new BadRequestException(tmsg('En fazla {n} sütun seçilebilir.', { n: MAX_COLUMNS }));
  return [...new Set(keys.filter(Boolean))];
}

/** Seçilen sütunlar istenen sırayla; `absent`: bu dönemde çıkmayan sütunlar. Seçim yoksa hepsi. */
export function pickColumns<C extends { key: string }>(slug: string, columns: C[], keys: string[]): { columns: C[]; absent: string[] } {
  if (!keys.length) return { columns, absent: [] };
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const absent = keys.filter((k) => !byKey.has(k));
  const unknown = absent.find((k) => !SOMETIMES[slug]?.test(k));
  if (unknown) throw new BadRequestException(tmsg('Bilinmeyen sütun: {sutun}', { sutun: unknown.slice(0, 80) }));
  const picked = keys.flatMap((k) => byKey.get(k) ?? []);
  // Seçim tablonun öteki yönündeyken yapılmış: burada karşılığı yok, sütunların hepsi yazılır.
  if (slug === 'matrix' && absent.length && picked.every((c) => c.key === 'total')) return { columns, absent: [] };
  if (!picked.length) throw new BadRequestException('Seçilen sütunların hiçbiri bu raporda yok.');
  return { columns: picked, absent };
}
