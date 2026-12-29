/**
 * OpenAI modellerinin liste fiyatından önerilen kredi. Kredi HQ'da elle
 * değiştirilebilir; bu yalnız pahalı modelin ucuz model kadar kredi düşmesini
 * önleyen öneridir. Listede olmayan modelde öneri verilmez, kredi elle girilir.
 *
 * Değer: 1 milyon çıktı biriminin ABD doları fiyatı (28 Aralık 2026).
 * Güncel modeller https://developers.openai.com/api/docs/pricing sayfasından;
 * o sayfada artık görünmeyen eski modeller https://llm-track.com/model-prices/openai.
 */
const OUTPUT_USD: Record<string, number> = {
  'gpt-6.3-astra': 40, 'gpt-6.2-astra': 40, 'gpt-6-astra': 50,
  'gpt-6.2-sol': 10, 'gpt-6.1-sol': 10, 'gpt-6-sol': 10,
  'gpt-6.1-terra': 5, 'gpt-6-luna': 0.5,
  'gpt-5.6-sol': 30, 'gpt-5.6-terra': 12, 'gpt-5.6-luna': 1.2,
  'gpt-5.5': 30, 'gpt-5.5-pro': 180, 'gpt-5.4': 15, 'gpt-5.4-pro': 180, 'gpt-5.4-mini': 4.5, 'gpt-5.4-nano': 1.25,
  'gpt-5.2': 14, 'gpt-5.2-pro': 168, 'gpt-5.1': 10, 'gpt-5': 10, 'gpt-5-pro': 120, 'gpt-5-mini': 2, 'gpt-5-nano': 0.4,
  'gpt-4.1': 8, 'gpt-4.1-mini': 1.6, 'gpt-4.1-nano': 0.4, 'gpt-4o': 10, 'gpt-4o-mini': 0.6,
  'gpt-4-turbo': 30, 'gpt-4': 60, 'gpt-3.5-turbo': 1.5,
  'o1': 60, 'o1-pro': 600, 'o3': 8, 'o3-mini': 4.4, 'o3-pro': 80, 'o4-mini': 4.4,
};

export interface SuggestedCredits {
  /** İşlem başına kredi. */
  guide: number;
  /** Fotoğraf ya da metin başına kredi. */
  extract: number;
  /** Kullanıma göre hesaplanan kredinin çarpanı. */
  assistant: number;
}

/** Ölçü: GPT-4.1 mini rehberde 1, menü okumada 4 kredi; asistanda 10 dolarlık model ×1. */
export function suggestedCredits(model: string): SuggestedCredits | null {
  const id = model.toLowerCase().replace(/-\d{4}-\d{2}-\d{2}$/, '');
  const usd = Object.hasOwn(OUTPUT_USD, id) ? OUTPUT_USD[id]! : null;
  if (usd === null) return null;
  const ratio = usd / OUTPUT_USD['gpt-4.1-mini']!;
  return {
    guide: Math.max(1, Math.round(ratio)),
    extract: Math.max(1, Math.round(4 * ratio)),
    assistant: Math.min(100, Math.max(0.5, Math.round((usd / 10) * 2) / 2)),
  };
}
