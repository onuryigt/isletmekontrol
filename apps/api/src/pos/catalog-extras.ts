/**
 * POS-1b: satış kataloğu ekleri için saf yardımcılar ve küçük veri
 * yardımcıları — çok dilli ad, barkod (ek barkod, iç barkod üretimi,
 * işletmede tekillik), ürün görselinin diskte saklanması ve Excel ile fiyat
 * satırlarının okunması.
 */
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

import type { Tx } from '../db/prisma.service';
import { uploadRoot } from '../workforce/task-photo-storage';
import { tmsg } from '../i18n/msg';

// ---------------------------------------------------------------------------
// Çok dilli ad
// ---------------------------------------------------------------------------

/** Türkçe asıl addır (`name`); bunlar ek dillerdir. */
export const I18N_LANGS = ['en', 'ru', 'uz', 'pl', 'ro', 'sr', 'nl', 'de', 'fr', 'ar'] as const;
/** Sonradan eklenen diller: eski ekran bunları bilmez ve göndermez (bkz. `mergeI18n`). */
const LATER_LANGS = ['de', 'fr', 'ar'] as const;
export type I18nLang = (typeof I18N_LANGS)[number];
export type I18nNames = Partial<Record<I18nLang, string>>;

export class I18nError extends Error {}

/**
 * Gelen dil sözlüğünü temizler: bilinmeyen dil hata, boş metin o dili siler,
 * her ad 1–`max` karakter. Hiç dil kalmazsa `null` (sütun boş kalır).
 */
export function normalizeI18n(input: unknown, max = 120): I18nNames | null {
  if (input === null || input === undefined) return null;
  if (typeof input !== 'object' || Array.isArray(input)) throw new I18nError(tmsg('Diğer dillerdeki adlar { "en": "..." } biçiminde olmalı.'));
  const out: I18nNames = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!(I18N_LANGS as readonly string[]).includes(k)) throw new I18nError(tmsg('Desteklenmeyen dil: {lang}', { lang: k }));
    if (v === null || v === undefined) continue;
    if (typeof v !== 'string') throw new I18nError(tmsg('Ad metin olmalı.'));
    const t = v.trim();
    if (!t) continue;
    if (t.length > max) throw new I18nError(tmsg('Ad en çok {max} karakter olabilir.', { max }));
    out[k as I18nLang] = t;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Kayıtlı metinlerin üstüne gelen dil sözlüğü. Gelen sözlük tam listedir; yalnız
 * sonradan eklenen bir dil sözlükte hiç yoksa kayıtlı metni kalır, çünkü onu
 * bilmeyen eski ekran da göndermez. Boş metin ya da `null` o dili siler;
 * sözlüğün kendisi `null` ise bütün diller silinir.
 */
export function mergeI18n(saved: unknown, input: unknown, max = 120): I18nNames | null {
  const next = normalizeI18n(input, max);
  if (input === null || input === undefined) return next;
  const old = i18nOf(saved);
  const out: I18nNames = { ...next };
  for (const l of LATER_LANGS) if (old[l] && (input as Record<string, unknown>)[l] === undefined) out[l] = old[l];
  return Object.keys(out).length ? out : null;
}

/**
 * Birleştirilecek kayıtlı çeviriler; satır işlem bitene kadar kilitlidir. Böylece
 * eski ekranın kaydı, o sırada yazılan Almanca adı eski haliyle ezmez. Satırı
 * yazan güncellemenin hemen önünde çağrılır: kilit sırası değişmez.
 */
export async function lockedTexts(tx: Tx, table: 'pos_menu_items' | 'pos_menu_categories' | 'pos_option_groups' | 'pos_set_menu_slots', id: string) {
  const [r] = await tx.$queryRaw<{ row: Record<string, unknown> }[]>`
    SELECT to_jsonb(t) AS row FROM ${Prisma.raw(table)} t WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
  return { name: r?.row.name_i18n, prompt: r?.row.prompt_i18n, description: r?.row.description_i18n };
}

/** Veritabanındaki JSON'u (boş olabilir) sözlüğe çevirir. */
export function i18nOf(v: unknown): I18nNames {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: I18nNames = {};
  for (const l of I18N_LANGS) {
    const s = (v as Record<string, unknown>)[l];
    if (typeof s === 'string' && s) out[l] = s;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Barkod
// ---------------------------------------------------------------------------

export const BARCODE_RE = /^[0-9A-Za-z\-.]{3,40}$/;
export const MAX_EXTRA_BARCODES = 20;

/** EAN-13 kontrol hanesi (ilk 12 hane). */
export function ean13CheckDigit(first12: string): number {
  if (!/^\d{12}$/.test(first12)) throw new Error('12 hane gerekli.');
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

export function isValidEan13(code: string): boolean {
  return /^\d{13}$/.test(code) && ean13CheckDigit(code.slice(0, 12)) === Number(code[12]);
}

/**
 * Mağaza içi EAN-13: "20" ile başlar (GS1'in işletme içi kullanıma ayırdığı
 * aralık; tartılı etiketlerin 27–29'uyla çakışmaz), 10 rastgele hane ve
 * kontrol hanesi. Kardo'nun "S" ile başlayan iç barkodunun aksine her
 * okuyucu ve etiket yazıcısı tanır.
 */
export function internalBarcode(rand: (max: number) => number = randomInt): string {
  let body = '20';
  for (let i = 0; i < 10; i++) body += String(rand(10));
  return body + String(ean13CheckDigit(body));
}

export function shortBarcode(rand: (max: number) => number = randomInt): string {
  return 'S' + String(rand(1_000_000_000)).padStart(9, '0');
}

/** Barkodu kim kullanıyor: ürünün asıl barkodu, ek barkodu ya da porsiyon barkodu. */
export async function barcodeOwner(tx: Tx, businessId: string, barcode: string, exceptItemId: string | null): Promise<string | null> {
  const not = exceptItemId ? { id: { not: exceptItemId } } : {};
  const main = await tx.posMenuItem.findFirst({ where: { businessId, archivedAt: null, barcode, ...not }, select: { name: true } });
  if (main) return `"${main.name}" ürününde`;
  const extra = await tx.posMenuItemBarcode.findFirst({ where: { businessId, barcode, item: { archivedAt: null }, ...(exceptItemId ? { itemId: { not: exceptItemId } } : {}) }, select: { item: { select: { name: true } } } });
  if (extra) return `"${extra.item.name}" ürününde (ek barkod)`;
  const portion = await tx.posOption.findFirst({ where: { archivedAt: null, barcode, group: { businessId } }, select: { name: true } });
  if (portion) return `"${portion.name}" porsiyonunda`;
  return null;
}

export const barcodeTaken = (barcode: string, where: string) =>
  new ConflictException({ statusCode: 409, code: 'BARCODE_TAKEN', barcode, message: tmsg('{barcode} barkodu {where} kullanılıyor; bir barkod tek ürünü gösterir.', { barcode, where }) });

/** Barkodlar (asıl + ek) işletmede boşta mı; değilse 409 BARCODE_TAKEN. */
export async function assertBarcodesFree(tx: Tx, businessId: string, exceptItemId: string | null, codes: string[]) {
  const seen = new Set<string>();
  for (const c of codes) {
    if (seen.has(c)) throw barcodeTaken(c, 'bu üründe iki kez');
    seen.add(c);
    const owner = await barcodeOwner(tx, businessId, c, exceptItemId);
    if (owner) throw barcodeTaken(c, owner);
  }
}

/** Ek barkod listesini temizler (boşlukları atar, boşları ve tekrarları çıkarır). */
export function cleanBarcodes(list: string[] | undefined | null): string[] {
  return [...new Set((list ?? []).map((b) => b.trim()).filter(Boolean))];
}

/** Ek barkodların okunma sırası: yazıldığı sıra; ekleme anı aynı olan eski satırlarda barkoda göre. */
export const BARCODE_ORDER: Prisma.PosMenuItemBarcodeOrderByWithRelationInput[] = [{ createdAt: 'asc' }, { barcode: 'asc' }];

/** Bir ürünün ek barkod satırları: birer milisaniye arayla damgalanır ki yazıldığı sıra okunurken korunsun. */
export function barcodeRows<T extends object>(row: T, codes: string[], now = Date.now()): (T & { barcode: string; createdAt: Date })[] {
  return codes.map((barcode, i) => ({ ...row, barcode, createdAt: new Date(now + i) }));
}

// ---------------------------------------------------------------------------
// Ürün görseli
// ---------------------------------------------------------------------------

/** En büyük ürün görseli: 2 MB (panel yüklemeden önce küçültür). */
export const MAX_ITEM_IMAGE_BYTES = 2 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE_KEY_RE = /^pos-items\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/i;

export const imageKeyFor = (accountId: string, fileId: string, ext: string) => {
  for (const id of [accountId, fileId]) if (!UUID_RE.test(id)) throw new Error('Geçersiz kimlik.');
  if (!/^(jpg|png|webp)$/.test(ext)) throw new Error('Geçersiz uzantı.');
  return `pos-items/${accountId}/${fileId}.${ext}`;
};

/**
 * Görselin adresi (API köküne göre). Ürün görselleri menüde müşteriye de
 * gösterilir; adres tahmin edilemeyen dosya kimliğini taşır, oturum istemez
 * (satış terminali `<img>` ile başlık gönderemez).
 */
export const imageUrlOf = (key: string | null) => (key ? `/pos/images/${key.slice('pos-items/'.length)}` : null);

export function imagePath(key: string): string {
  if (!IMAGE_KEY_RE.test(key)) throw new Error('Geçersiz dosya anahtarı.');
  const root = uploadRoot();
  const full = resolve(root, key);
  if (!full.startsWith(root + sep)) throw new Error('Geçersiz dosya anahtarı.');
  return full;
}

export async function saveImage(key: string, data: Buffer) {
  const full = imagePath(key);
  await mkdir(resolve(full, '..'), { recursive: true, mode: 0o750 });
  await writeFile(full, data, { flag: 'wx', mode: 0o640 });
}

export const readImage = (key: string) => readFile(imagePath(key));

export async function removeImage(key: string | null) {
  if (!key) return;
  try {
    await rm(imagePath(key), { force: true });
  } catch {
    /* Silinemeyen eski dosya satışı etkilemez. */
  }
}

// ---------------------------------------------------------------------------
// Excel ile fiyat: hücre okuma
// ---------------------------------------------------------------------------

/**
 * "45,50", "45.50", "1.250,00", "₺ 45", 45.5 → kuruş. Okunamazsa `null`;
 * boşsa `undefined` (o sütun değişmez).
 */
export function priceCellToKurus(v: unknown): number | null | undefined {
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null;
  if (typeof v !== 'string') return null;
  let t = v.replace(/[₺\s]|TL/gi, '');
  if (!t) return undefined;
  if (!/^\d[\d.,]*$/.test(t)) return null;
  const lastComma = t.lastIndexOf(',');
  const lastDot = t.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // Hangisi sondaysa ondalık ayracıdır; diğeri binlik.
    t = lastComma > lastDot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  } else if (lastComma >= 0) {
    t = t.replace(',', '.');
  } else if (lastDot >= 0 && /^\d{1,3}(\.\d{3})+$/.test(t)) {
    t = t.replace(/\./g, ''); // "1.250" binlik
  }
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const n = Math.round(Number(t) * 100);
  return n <= 100_000_000 ? n : null;
}

/** "10", "%10", "10,0", 10, 0.1 (Excel yüzde hücresi) → on binde. Boşsa `undefined`, okunamazsa `null`. */
export function taxCellToBp(v: unknown): number | null | undefined {
  if (v === null || v === undefined) return undefined;
  let n: number;
  if (typeof v === 'number') n = v > 0 && v < 1 ? v * 100 : v;
  else if (typeof v === 'string') {
    const t = v.replace(/[%\s]/g, '').replace(',', '.');
    if (!t) return undefined;
    if (!/^\d+(\.\d+)?$/.test(t)) return null;
    n = Number(t);
  } else return null;
  const bp = Math.round(n * 100);
  return Number.isFinite(bp) && bp >= 0 && bp <= 10_000 ? bp : null;
}
