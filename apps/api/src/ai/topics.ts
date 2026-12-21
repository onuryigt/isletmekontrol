/**
 * s-ai: asistan konuşmalarının konu sekmeleri (saf mantık).
 *
 * Konu, hazır sorunun kategorisinden ya da ilk sorudaki anahtar sözcüklerden
 * kendiliğinden verilir; kişi sonradan değiştirebilir. Konular hazır soru
 * kategorileriyle aynıdır, eşleşmeyen konuşma "Genel"e düşer.
 */
import { CATEGORY_LABEL, normalizeTr, toolMeta, ToolCategory } from './catalog';

export type ConversationTopic = ToolCategory | 'GENERAL';

export const TOPICS: ConversationTopic[] = ['SALES', 'FINANCE', 'STAFF', 'OPERATIONS', 'GENERAL'];

export const TOPIC_LABEL: Record<ConversationTopic, string> = { ...CATEGORY_LABEL, GENERAL: 'Genel' };

export const isTopic = (v: unknown): v is ConversationTopic => typeof v === 'string' && (TOPICS as string[]).includes(v);

/** Sadeleştirilmiş sözcük kökleri; en çok kök tutan konu kazanır. */
const KEYWORDS: Record<ToolCategory, string[]> = {
  SALES: ['satis', 'ciro', 'adisyon', 'urun', 'menu', 'siparis', 'masa', 'kuver', 'sepet', 'indirim', 'kampanya', 'paket'],
  FINANCE: ['fatura', 'gider', 'gelir', 'kasa', 'banka', 'cari', 'tahsilat', 'odeme', 'borc', 'alacak', 'kdv', 'vergi', 'cek', 'senet', 'maliyet'],
  STAFF: ['personel', 'vardiya', 'mesai', 'izin', 'gec', 'maas', 'puantaj', 'calisan', 'bordro', 'prim'],
  OPERATIONS: ['stok', 'depo', 'sayim', 'recete', 'uretim', 'sevkiyat', 'tedarik', 'satin alma', 'fire', 'sube', 'denetim'],
};

/** Soru metninden (ve eşleşen hazır sorudan) konu. */
export function topicOf(text: string, toolKey?: string | null): ConversationTopic {
  const meta = toolKey ? toolMeta(toolKey) : undefined;
  if (meta) return meta.category;
  const n = ` ${normalizeTr(text)} `;
  let best: { topic: ToolCategory; score: number } | null = null;
  for (const topic of Object.keys(KEYWORDS) as ToolCategory[]) {
    const score = KEYWORDS[topic].filter((w) => n.includes(` ${w}`)).length;
    if (score > 0 && (!best || score > best.score)) best = { topic, score };
  }
  return best?.topic ?? 'GENERAL';
}
