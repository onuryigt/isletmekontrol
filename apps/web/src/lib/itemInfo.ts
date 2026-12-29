/** Ürün etiketleri ve işletmenin ek alanları (docs/sozlesme/urun-etiketleri.md, urun-ek-alanlari.md). */
import { currentLocale, tx } from '../i18n';
import { fmtDate } from './format';

export const ITEM_TAGS_INVALIDATE = ['pos-item-tags', 'pos-menu'];
export const ITEM_FIELDS_INVALIDATE = ['pos-item-fields', 'pos-menu'];
/** Sunucunun ürün başına etiket sınırı. */
export const ITEM_TAG_MAX = 10;
export const FIELD_VALUE_MAX = 500;

/** `GET /pos/menu` yanıtındaki açık etiket. */
export interface MenuTag { id: string; name: string; group: string | null; quick: boolean }
export interface ItemTag extends MenuTag { nameI18n: Record<string, string>; groupI18n: Record<string, string>; sortOrder: number; archived: boolean; itemCount: number }
/** `GET /pos/item-tags?businessId=` */
export interface ItemTagsResponse {
  canEdit: boolean;
  languages: string[];
  limits: { tags: number; perItem: number; quick: number };
  tags: ItemTag[];
  presets: { name: string; nameI18n: Record<string, string>; group: string; groupI18n: Record<string, string> }[];
}

export type FieldKind = 'TEXT' | 'NUMBER' | 'DATE' | 'CHOICE';
export const FIELD_KIND_LABEL: Record<FieldKind, string> = { TEXT: tx('Metin'), NUMBER: tx('Sayı'), DATE: tx('Tarih'), CHOICE: tx('Seçmeli') };
/** `GET /pos/menu` yanıtındaki açık alan. */
export interface MenuField { id: string; name: string; kind: FieldKind; options: string[]; sortOrder: number; archived: boolean }
/** `GET /pos/item-fields?businessId=` */
export interface ItemFieldsResponse { canEdit: boolean; limit: number; kinds: FieldKind[]; fields: (MenuField & { itemCount: number })[] }

/** Dilin adı, panelin dilinde ("de" → "Almanca"). */
export function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames([currentLocale()], { type: 'language' }).of(code) ?? code;
    return name.charAt(0).toLocaleUpperCase(currentLocale()) + name.slice(1);
  } catch {
    return code;
  }
}

/** Çevirilerin gönderilecek tam listesi; değişmediyse `null`. */
export function namesPayload(draft: Record<string, string>, initial: Record<string, string>): Record<string, string> | null {
  const clean = (v: Record<string, string>) => Object.entries(v).map(([l, n]) => [l, n.trim()] as const).filter(([, n]) => n).sort(([a], [b]) => a.localeCompare(b));
  const next = clean(draft);
  return JSON.stringify(next) === JSON.stringify(clean(initial)) ? null : Object.fromEntries(next);
}

/** Alanın giriş kutusundaki hâli: sayı virgülle yazılır, öbürleri olduğu gibi. */
export const fieldInput = (kind: FieldKind, value: string | undefined) => (kind === 'NUMBER' ? (value ?? '').replace('.', ',') : (value ?? ''));

/** Girilen değerin gönderilecek hâli: boş `null`, geçersiz `undefined`. */
export function fieldPayload(kind: FieldKind, raw: string): string | null | undefined {
  const text = raw.trim();
  if (!text) return null;
  if (kind !== 'NUMBER') return text;
  const n = text.replace(',', '.');
  return /^-?\d{1,12}(\.\d{1,6})?$/.test(n) ? n : undefined;
}

export const fieldText = (kind: FieldKind, value: string) => (kind === 'DATE' ? fmtDate(value) : fieldInput(kind, value));
