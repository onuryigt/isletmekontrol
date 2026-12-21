/**
 * Muhasebe programına aktarım: saf kurallar (veritabanı ve sağlayıcıdan bağımsız).
 *
 * Ödeme yöntemi → aktarım tipi → hedef kasa/banka hesabı eşlemesiyle kapalı
 * adisyonun tahsilatları muhasebe kalemlerine çevrilir. Hedef hesap, muhasebe
 * programındaki kasa ya da banka kartının kodudur (ör. "100.01", "102.02").
 */
import { tmsg } from '../../i18n/msg';

export const ACCOUNTING_PROVIDERS = ['NONE', 'FAKE', 'WEGS', 'PARASUT', 'WEFACT'] as const;
export type AccountingProvider = (typeof ACCOUNTING_PROVIDERS)[number];

/** Aktarım tipleri; hedef gerektirenler kasa ya da banka hesabına yazılır. */
export const TRANSFER_TYPES = ['CASH', 'CARD', 'TRANSFER', 'ACCOUNT', 'MEAL_CARD', 'SKIP'] as const;
export type TransferType = (typeof TRANSFER_TYPES)[number];
export const TARGET_KINDS = ['KASA', 'BANKA'] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

/** Cari ödemesi adisyonun carisine, "aktarılmaz" hiçbir yere yazılmaz. */
export const needsTarget = (type: TransferType) => type !== 'ACCOUNT' && type !== 'SKIP';

/** Otomatik iş en çok bu kadar dener; sonra elle aktarım gerekir. */
export const MAX_AUTO_ATTEMPTS = 24;

export interface MappingRule {
  methodKey: string;
  type: TransferType;
  targetKind?: TargetKind | null;
  targetCode?: string | null;
  targetName?: string | null;
}

export interface MethodRow { key: string; name: string }

/** Teslimat (paket) tahsilatlarında ödeme yöntemi kimliği bulunmaz. */
export function methodKey(p: { paymentMethodId?: string | null; source?: string | null; kind: string }) {
  if (p.paymentMethodId) return p.paymentMethodId;
  return p.source === 'DELIVERY' ? 'delivery-' + p.kind : 'kind-' + p.kind;
}

/** Kural geçerli mi? Hedef gerektiren tipte kasa/banka ve kod zorunlu. */
export function ruleProblem(r: MappingRule): string | null {
  if (!TRANSFER_TYPES.includes(r.type)) return tmsg('Aktarım tipi tanınmadı.');
  if (needsTarget(r.type)) {
    if (!r.targetKind || !TARGET_KINDS.includes(r.targetKind)) return tmsg('Hedef olarak kasa ya da banka hesabı seçin.');
    if (!r.targetCode?.trim()) return tmsg('Hedef hesabın muhasebe kodunu girin.');
  }
  return null;
}

/** Eşlemesi olmayan ya da eksik eşlenen yöntemler. */
export function missingMappings(methods: MethodRow[], rules: MappingRule[]): MethodRow[] {
  return methods.filter((m) => {
    const r = rules.find((x) => x.methodKey === m.key);
    return !r || !!ruleProblem(r);
  });
}

/** Otomatik aktarımın açılabilmesi için engeller (boşsa açılabilir). */
export function autoBlockers(input: {
  provider: string;
  missing: MethodRow[];
  lastTestOk: boolean | null | undefined;
}): string[] {
  const out: string[] = [];
  if (input.provider === 'NONE') out.push(tmsg('Önce muhasebe programını seçin.'));
  if (input.missing.length) out.push(tmsg('Eşlenmemiş ödeme yöntemi var: {yontemler}.', { yontemler: input.missing.map((m) => m.name).join(', ') }));
  if (input.provider !== 'NONE' && !input.lastTestOk) out.push(tmsg('Bağlantı testi başarılı olmadan otomatik aktarım açılamaz.'));
  return out;
}

export interface TenderIn {
  methodKey: string;
  name: string;
  amount: number;
  partyId?: string | null;
}

export interface TransferItem {
  type: Exclude<TransferType, 'SKIP'>;
  method: string;
  amount: number;
  targetKind: TargetKind | null;
  targetCode: string | null;
  targetName: string | null;
  partyId: string | null;
}

export type BuildResult =
  | { ok: true; items: TransferItem[]; skipped: { method: string; amount: number }[]; total: number }
  | { ok: false; error: string; missing: string[] };

/**
 * Tahsilatları kalemlere çevirir. `sign` iade belgesinde -1'dir.
 * Aynı yöntem ve hedefe giden tutarlar tek kalemde toplanır.
 */
export function buildItems(tenders: TenderIn[], rules: MappingRule[], sign: 1 | -1 = 1): BuildResult {
  const missing = new Set<string>();
  const items: TransferItem[] = [];
  const skipped: { method: string; amount: number }[] = [];
  for (const t of tenders) {
    if (!t.amount) continue;
    const r = rules.find((x) => x.methodKey === t.methodKey);
    if (!r || ruleProblem(r)) {
      missing.add(t.name);
      continue;
    }
    if (r.type === 'SKIP') {
      skipped.push({ method: t.name, amount: sign * t.amount });
      continue;
    }
    const partyId = r.type === 'ACCOUNT' ? t.partyId ?? null : null;
    if (r.type === 'ACCOUNT' && !partyId) {
      return { ok: false, error: `${t.name}: cari ödemesinde müşteri bulunamadı.`, missing: [] };
    }
    const target = needsTarget(r.type)
      ? { targetKind: r.targetKind ?? null, targetCode: r.targetCode?.trim() ?? null, targetName: r.targetName?.trim() || null }
      : { targetKind: null, targetCode: null, targetName: null };
    const same = items.find((i) => i.type === r.type && i.method === t.name && i.targetCode === target.targetCode && i.partyId === partyId);
    if (same) same.amount += sign * t.amount;
    else items.push({ type: r.type, method: t.name, amount: sign * t.amount, partyId, ...target });
  }
  if (missing.size) {
    const names = [...missing];
    return { ok: false, error: 'Eşlemesi eksik ödeme yöntemi: ' + names.join(', ') + '.', missing: names };
  }
  return { ok: true, items, skipped, total: items.reduce((s, i) => s + i.amount, 0) };
}

/** Otomatik iş bu kaydı yeniden denemeli mi? */
export function shouldRetry(prior: { status: string; attempts: number } | null | undefined, trigger: 'AUTO' | 'MANUAL') {
  if (!prior) return true;
  if (prior.status === 'OK') return false;
  return trigger === 'MANUAL' || prior.attempts < MAX_AUTO_ATTEMPTS;
}

/** Sağlayıcıya giden belgenin tekil anahtarı (sağlayıcı tarafında çift kaydı önler). */
export const transferKey = (ticketId: string, seq: number) => `pos:${ticketId}:${seq}`;
