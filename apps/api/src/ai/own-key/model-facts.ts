/**
 * Sağlayıcıların yayımladığı liste fiyatları ve kapatılan modeller.
 *
 * Fiyat: 1 milyon girdi ve çıktı biriminin ABD doları karşılığı. Uzun istekte
 * ayrı fiyat varsa `over` eşiği ve o fiyatı yazar. Listede olmayan modelde fiyat
 * tahmin edilmez, boş kalır. Kaynaklar (30 Aralık 2026'da okundu):
 * - https://platform.claude.com/docs/en/about-claude/pricing
 * - https://developers.openai.com/api/docs/pricing, kapatılanlar /api/docs/deprecations
 * - https://docs.grok.com/developers/models
 * - https://ai.google.dev/gemini-api/docs/pricing (3.8 Flash: 1 Ocak 2027'de başlayan fiyat)
 */
import type { OwnKeyProvider } from './providers';

export const PRICES_READ_ON = '2026-12-30';

export const PRICE_URL: Record<OwnKeyProvider, string> = {
  claude: 'https://platform.claude.com/docs/en/about-claude/pricing',
  openai: 'https://developers.openai.com/api/docs/pricing',
  xai: 'https://docs.x.ai/developers/models',
  gemini: 'https://ai.google.dev/gemini-api/docs/pricing',
};

export interface ModelPrice {
  inputUsd: number;
  outputUsd: number;
  /** Girdi bu birimi aşınca isteğin tamamına uygulanan fiyat. */
  over?: { units: number; inputUsd: number; outputUsd: number };
}

const p = (inputUsd: number, outputUsd: number, over?: [number, number, number]): ModelPrice => ({
  inputUsd,
  outputUsd,
  ...(over ? { over: { units: over[0], inputUsd: over[1], outputUsd: over[2] } } : {}),
});

const PRICES: Record<OwnKeyProvider, Record<string, ModelPrice>> = {
  claude: {
    'claude-fable-5-2': p(8, 40),
    'claude-fable-5-1': p(10, 50),
    'claude-opus-5-6': p(4, 20),
    'claude-opus-5-5': p(4, 20),
    'claude-opus-5': p(5, 25),
    'claude-sonnet-5-6': p(2, 10),
    'claude-sonnet-5-5': p(2, 10),
    'claude-sonnet-5': p(2, 10),
    'claude-haiku-5-5': p(0.1, 0.5, [100_000, 0.5, 2.5]),
    'claude-haiku-4-5': p(1, 5),
  },
  openai: {
    'gpt-6.3-astra': p(8, 40),
    'gpt-6.2-astra': p(8, 40),
    'gpt-6.2-sol': p(2, 10),
    'gpt-6.1-sol': p(2, 10),
    'gpt-6-sol': p(2, 10),
    'gpt-6.1-terra': p(1, 5),
    'gpt-6-luna': p(0.1, 0.5),
    'gpt-5.6-sol': p(5, 30),
    'gpt-5.6-terra': p(2, 12),
    'gpt-5.6-luna': p(0.2, 1.2),
    'gpt-5.5': p(5, 30, [272_000, 10, 45]),
    'gpt-5.4': p(2.5, 15, [272_000, 5, 22.5]),
    'gpt-5.4-mini': p(0.75, 4.5),
    'gpt-5.2': p(1.75, 14),
    'gpt-5.1': p(1.25, 10),
  },
  xai: {
    'grok-4.7': p(2, 6, [200_000, 4, 12]),
    'grok-4.6': p(2, 6, [200_000, 4, 12]),
    'grok-4.5': p(2, 6, [200_000, 4, 12]),
    'grok-4.3': p(1.25, 2.5, [200_000, 2.5, 5]),
  },
  gemini: {
    'gemini-3.1-pro-preview': p(2, 12, [200_000, 4, 18]),
    'gemini-3.8-flash': p(1.5, 7.5),
    'gemini-3.6-flash': p(1.5, 7.5),
    'gemini-3.5-flash-lite': p(0.3, 2.5),
    'gemini-3.1-flash-lite': p(0.25, 1.5),
  },
};

/** Sağlayıcının kapanış günü duyurduğu modeller; `replacement` sağlayıcının önerdiğidir. */
const CLOSING: Record<string, { on: string; replacement: string }> = {
  'gpt-5': { on: '2026-12-11', replacement: 'gpt-6.2-sol' },
  'gpt-5-mini': { on: '2026-12-11', replacement: 'gpt-6.1-terra' },
  'gpt-5-nano': { on: '2026-12-11', replacement: 'gpt-6-luna' },
  'gpt-5.1': { on: '2027-04-01', replacement: 'gpt-6.2-sol' },
  'gpt-5.4-nano': { on: '2027-04-01', replacement: 'gpt-6-luna' },
};

/** Tarihli sürüm (`gpt-5-2025-08-07`, `claude-haiku-4-5-20251001`) aynı modeldir. */
const plain = (model: string) => model.trim().toLowerCase().replace(/-(?:\d{4}-\d{2}-\d{2}|\d{8})$/, '');

export const modelPrice = (provider: OwnKeyProvider, model: string): ModelPrice | null => {
  const id = plain(model);
  return Object.hasOwn(PRICES[provider], id) ? PRICES[provider][id]! : null;
};

/** Girdisi bu uzunlukta olan isteğin fiyatı. */
export const requestPrice = (price: ModelPrice, input: number): { inputUsd: number; outputUsd: number } => (price.over && input > price.over.units ? price.over : price);

/** Sağlayıcının listesindeki en yüksek girdi ve çıktı fiyatı. */
export function topPrice(provider: OwnKeyProvider): { inputUsd: number; outputUsd: number } {
  const all = Object.values(PRICES[provider]).flatMap((x) => [x, ...(x.over ? [x.over] : [])]);
  return { inputUsd: Math.max(...all.map((x) => x.inputUsd)), outputUsd: Math.max(...all.map((x) => x.outputUsd)) };
}

export interface ModelClosing {
  model: string;
  /** Kapanış günü (YYYY-AA-GG). */
  on: string;
  closed: boolean;
  replacement: string;
}

export function modelClosing(provider: OwnKeyProvider, model: string, now: Date): ModelClosing | null {
  const id = plain(model);
  if (provider !== 'openai' || !Object.hasOwn(CLOSING, id)) return null;
  const c = CLOSING[id]!;
  return { model, on: c.on, closed: now.toISOString().slice(0, 10) >= c.on, replacement: c.replacement };
}
