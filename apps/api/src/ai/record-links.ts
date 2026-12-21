/**
 * k4-sadakat (78): asistan kaynağı tek kayda iner.
 *
 * Araçlar sayfa kaynaklarının yanında dayandıkları kayıtları da (kişi, stok
 * ürünü, adisyon, fatura, cari) kimlikleriyle döndürür. Bu dosya o kayıtları
 * panelde ayrıntısını açan bağlantıya çevirir. İki süzgeç vardır:
 *
 *  1. Dayanak: kimliği aracın kendi çıktısında (ham veri) geçmeyen kayıt
 *     düşer. Böylece ne bir hata ne de modelin yazdığı bir kimlik bağlantıya
 *     dönüşebilir; bağlantı yalnız sunucunun okuduğu kayda gider.
 *  2. Yetki: kaydın ayrıntı sayfasını açma izni (modül kapalıysa izin de
 *     yoktur) ve kayıt bir şubeye bağlıysa o şubeyi kapsayan izin aranır.
 *     Yetkisiz kullanıcıya bağlantı verilmez; ekrandaki rota korumasıyla
 *     aynı izinler kullanılır.
 */
import { Access, BranchRef } from '../access/access';
import { LEDGER_READERS } from '../finance/ledger-common';

export type RecordKind = 'person' | 'stockProduct' | 'sale' | 'invoice' | 'party';

/** Aracın dayandığı tek kayıt. */
export interface ToolRecord {
  kind: RecordKind;
  id: string;
  /** Görünen ad (ör. kişinin adı, ürün adı). */
  label: string;
  /** Kayıt bir şubeye bağlıysa: izin o şubeyi kapsamalı. */
  branch?: BranchRef;
}

/** Bağlantısı kurulmuş kayıt kaynağı. Tür adını ekran kendi dilinde yazar. */
export interface RecordSource {
  label: string;
  path: string;
  kind: RecordKind;
  id: string;
}

interface Rule {
  /** Biri yeter. Web'deki rota korumasıyla aynı izinler. */
  perms: readonly string[];
  path: (id: string) => string;
}

const RULES: Record<RecordKind, Rule> = {
  person: { perms: ['MEMBER_VIEW'], path: (id) => `/panel/kisiler/${id}` },
  stockProduct: { perms: ['STOCK_VIEW'], path: (id) => `/panel/stok/urunler/${id}` },
  sale: { perms: ['SALES_VIEW'], path: (id) => `/panel/fisler?fis=${id}` },
  invoice: { perms: LEDGER_READERS, path: (id) => `/panel/finans/faturalar?belge=${id}` },
  party: { perms: LEDGER_READERS, path: (id) => `/panel/finans/cariler/${id}` },
};

/** Bir yanıtta en çok kaç kayıt bağlantısı gösterilir. */
export const RECORD_LIMIT = 8;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ham araç çıktısında geçen bütün kimlikler (iç içe nesne ve dizilerde). */
export function idsIn(value: unknown, out = new Set<string>(), depth = 0): Set<string> {
  if (depth > 8 || value === null || value === undefined) return out;
  if (typeof value === 'string') {
    if (UUID.test(value)) out.add(value.toLowerCase());
  } else if (Array.isArray(value)) {
    for (const v of value) idsIn(v, out, depth + 1);
  } else if (typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) idsIn(v, out, depth + 1);
  }
  return out;
}

/** Kullanıcı bu kaydın ayrıntısını panelde açabilir mi? */
export function canOpenRecord(access: Access, record: Pick<ToolRecord, 'kind' | 'branch'>): boolean {
  const rule = RULES[record.kind];
  if (!rule) return false;
  return rule.perms.some((p) => access.has(p) && (!record.branch || access.coversBranch(p, record.branch)));
}

/**
 * Araç kayıtlarını bağlantıya çevirir: kimliği `grounding` (aracın ham
 * çıktısı) içinde geçmeyen ya da kullanıcının açamadığı kayıt düşer.
 */
export function recordSources(access: Access, records: ToolRecord[] | undefined, grounding: unknown, limit = RECORD_LIMIT): RecordSource[] {
  if (!records?.length) return [];
  const known = idsIn(grounding);
  const seen = new Set<string>();
  const out: RecordSource[] = [];
  for (const r of records) {
    const rule = RULES[r.kind];
    if (!rule || typeof r.id !== 'string' || !UUID.test(r.id)) continue;
    const id = r.id.toLowerCase();
    const key = `${r.kind}:${id}`;
    if (seen.has(key) || !known.has(id) || !canOpenRecord(access, r)) continue;
    seen.add(key);
    out.push({ label: r.label, path: rule.path(id), kind: r.kind, id });
    if (out.length >= limit) break;
  }
  return out;
}
