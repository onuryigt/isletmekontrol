// Asistandaki "çaba" seçicisinin sağlayıcıya giden karşılığı.
//
// Eskiden seçici yalnız yanıt uzunluğunu ve yönergeyi değiştiriyordu. Sağlayıcının
// belgelediği bir düşünme çabası ayarı olan modellerde artık o ayar da gönderilir;
// belgede olmayan modellerde istek eskisi gibi kalır (sağlayıcı bilinmeyen alanı
// reddedebilir, bu yüzden tahminle alan eklenmez).
//
// Kaynaklar (21 Aralık 2026'da okundu):
// - Anthropic Messages: `output_config.effort` (low | medium | high | xhigh | max),
//   https://platform.claude.com/docs/en/build-with-claude/effort — düşünme de çıktı
//   sınırına sayıldığı için sınır yükseltilir; yanıt uzunluğunu yönerge belirler.
// - OpenAI Responses: `reasoning.effort`, https://platform.openai.com/docs/guides/reasoning
//   — yalnız akıl yürüten modeller (gpt-5 ve sonrası, o serisi).
// - xAI Chat Completions: `reasoning_effort`, https://docs.x.ai/docs/guides/reasoning
//   — grok-4.3 / 4.5 / 4.6 / 4.7; grok-4.3 "high" kabul etmez, en çok "medium".
// - Gemini generateContent: `generationConfig.thinkingConfig.thinkingLevel`
//   (MINIMAL | LOW | MEDIUM | HIGH | XHIGH), https://ai.google.dev/api/generate-content
//   ("Gemini 3 ve sonrası için; daha eski modelde hata"). Model başına geçerli düzeyler
//   https://ai.google.dev/gemini-api/docs/thinking "Controlling thinking" tablosundan;
//   yalnız o tabloda adı geçen modellere gönderilir, düzey yoksa en yakın desteklenene
//   inilir. Tablodaki gemini-2.5-flash-lite başvurudaki "eski modelde hata" notuyla
//   çeliştiği için dışarıda bırakıldı. Görüntü modelleri sohbet için kullanılmadığından
//   tabloya alınmadı.

import type { OwnKeyProvider } from './providers';

export type Effort = 'low' | 'medium' | 'high';

export interface ThinkingSetting {
  /** İstek gövdesine eklenecek alanlar. */
  body: Record<string, unknown>;
  /** Düşünme çıktı sınırına sayıldığı için kullanılacak sınır. */
  maxOutputTokens: number;
  /** Kullanıcıya gösterilecek kısa açıklama. */
  label: string;
}

const ALL: readonly Effort[] = ['low', 'medium', 'high'];

/** Düşünme de çıktıya sayılır: yanıt payının üstüne düşünme payı. */
const THINKING_ROOM: Record<Effort, number> = { low: 2048, medium: 8192, high: 16000 };

const CLAUDE_EFFORT = /^claude-(?:fable|mythos)-|^claude-opus-(?:5|4-[5-8])(?:[-.]|$)|^claude-sonnet-(?:5|4-6)(?:[-.]|$)|^claude-haiku-5-5(?:[-.]|$)/;
const OPENAI_REASONING = /^(?:gpt-[5-9]|o[1-9])(?:[-.]|$)/;
const XAI_REASONING = /^grok-4\.(?:3|5|6|7)(?:[-.]|$)/;

/** Gemini: belgedeki tabloda modelin desteklediği düzeyler (21 Aralık 2026). */
const GEMINI_LEVELS: Record<string, readonly Effort[]> = {
  'gemini-4-carbon': ['low', 'medium', 'high'],
  'gemini-4-neon': ['low', 'medium', 'high'],
  'gemini-helium': ['low', 'medium', 'high'],
  'gemini-4-hydrogen': ['low', 'medium', 'high'],
  'gemini-3.8-flash': ['low', 'medium', 'high'],
  'gemini-3.6-flash': ['low', 'medium', 'high'],
  'gemini-3.5-flash-lite': ['low', 'medium', 'high'],
  'gemini-3.1-pro-preview': ['low', 'medium', 'high'],
  'gemini-3.1-flash-lite': ['low', 'medium', 'high'],
  'gemini-3-flash-preview': ['low', 'medium', 'high'],
  'gemini-3-pro-preview': ['low', 'high'],
  'gemini-robotics-er-2-preview': ['low', 'medium', 'high'],
};

/** Desteklenmeyen düzeyde bir aşağısı, o da yoksa bir yukarısı. */
function nearest(levels: readonly Effort[], effort: Effort): Effort {
  if (levels.includes(effort)) return effort;
  const i = ALL.indexOf(effort);
  return ALL.slice(0, i).reverse().find((e) => levels.includes(e)) ?? ALL.slice(i + 1).find((e) => levels.includes(e)) ?? levels[0]!;
}

/** Modelin gerçekten ayırt ettiği düşünme derinlikleri; sağlayıcının ayarı yoksa boş. */
export function thinkingLevels(provider: OwnKeyProvider, model: string): Effort[] {
  const id = model.trim().toLowerCase();
  switch (provider) {
    case 'claude':
      return CLAUDE_EFFORT.test(id) ? [...ALL] : [];
    case 'openai':
      return OPENAI_REASONING.test(id) ? [...ALL] : [];
    case 'xai':
      return !XAI_REASONING.test(id) ? [] : id.startsWith('grok-4.3') ? ['low', 'medium'] : [...ALL];
    case 'gemini':
      return [...(GEMINI_LEVELS[id.replace(/^models\//, '')] ?? [])];
    default:
      return [];
  }
}

export function thinkingFor(provider: OwnKeyProvider, model: string, effort: Effort | undefined): ThinkingSetting | null {
  const levels = thinkingLevels(provider, model);
  if (!effort || !levels.length) return null;
  const value = nearest(levels, effort);
  const body: Record<OwnKeyProvider, Record<string, unknown>> = {
    claude: { output_config: { effort: value } },
    openai: { reasoning: { effort: value } },
    xai: { reasoning_effort: value },
    gemini: { generationConfig: { thinkingConfig: { thinkingLevel: value.toUpperCase() } } },
  };
  return { body: body[provider], maxOutputTokens: THINKING_ROOM[effort], label: `Düşünme çabası: ${value}` };
}
