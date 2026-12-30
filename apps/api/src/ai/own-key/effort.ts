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
//   Düşünmeyi kapatma (`thinking.type`) yalnız aynı sayfada adı geçen modellerde.
// - OpenAI Responses: `reasoning.effort`, https://platform.openai.com/docs/guides/reasoning
//   — yalnız akıl yürüten modeller (gpt-5 ve sonrası, o serisi). none, xhigh ve max
//   yalnız model sayfasında yazıyorsa (30 Aralık 2026'da okundu).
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

/** `off`: düşünmeden yanıtla. `xhigh` ve `max` yalnız hesabın kendi anahtarında seçilir. */
export const EFFORTS = ['off', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

export interface ThinkingSetting {
  /** İstek gövdesine eklenecek alanlar. */
  body: Record<string, unknown>;
  /** Düşünme çıktı sınırına sayıldığı için kullanılacak sınır. */
  maxOutputTokens: number;
  /** Kullanıcıya gösterilecek kısa açıklama. */
  label: string;
}

const BASE: readonly Effort[] = ['low', 'medium', 'high'];

/** Düşünme de çıktıya sayılır: yanıt payının üstüne düşünme payı. */
const THINKING_ROOM: Record<Effort, number> = { off: 0, low: 2048, medium: 8192, high: 16000, xhigh: 32000, max: 64000 };

const CLAUDE_EFFORT = /^claude-(?:fable|mythos)-|^claude-opus-(?:5|4-[5-8])(?:[-.]|$)|^claude-sonnet-(?:5|4-6)(?:[-.]|$)|^claude-haiku-5-5(?:[-.]|$)/;
const CLAUDE_XHIGH = /^claude-(?:fable|mythos)-5(?:[-.]|$)|^claude-opus-(?:5|4-[78])(?:[-.]|$)|^claude-sonnet-5(?:[-.]|$)|^claude-haiku-5-5(?:[-.]|$)/;
/** xhigh yok, max var. */
const CLAUDE_MAX = /^claude-mythos-preview|^claude-(?:opus|sonnet)-4-6(?:[-.]|$)/;
/** Düşünmesi kapatılabilen modeller ve gönderilen değer; öteki modeller 400 döner. */
const CLAUDE_OFF: [RegExp, string][] = [
  [/^claude-(?:opus-5|haiku-5-5)(?:-\d{8})?$/, 'disabled'],
  [/^claude-sonnet-5-5(?:-\d{8})?$/, 'between_tools'],
];
const claudeOff = (id: string) => CLAUDE_OFF.find(([re]) => re.test(id))?.[1];

/** OpenAI: model sayfasında yazan ek düzeyler (sonunda tarih olabilir). */
const OPENAI_MORE: [RegExp, readonly Effort[]][] = [
  [/^gpt-5\.1$/, ['off']],
  [/^gpt-5\.[245]$/, ['off', 'xhigh']],
  [/^gpt-6(?:-luna|-sol|\.1-terra)$/, ['off', 'xhigh', 'max']],
  [/^gpt-6(?:-astra|\.1-sol|\.3-astra)$/, ['xhigh', 'max']],
];
const openaiMore = (id: string) => OPENAI_MORE.find(([re]) => re.test(id.replace(/-\d{4}-\d{2}-\d{2}$/, '')))?.[1] ?? [];
/** Yalnız eldeki düzeyler, küçükten büyüğe. */
const sorted = (levels: readonly Effort[]) => EFFORTS.filter((e) => levels.includes(e));

const OPENAI_REASONING = /^(?:gpt-[5-9]|o[1-9])(?:[-.]|$)/;
const XAI_REASONING = /^grok-4\.(?:3|5|6|7)(?:[-.]|$)/;

/** Gemini: belgedeki tabloda modelin desteklediği düzeyler (21 Aralık 2026). */
const GEMINI_LEVELS: Record<string, readonly Effort[]> = {
  'gemini-4-argon': ['low', 'medium', 'high'],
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
export function nearest(levels: readonly Effort[], effort: Effort): Effort {
  if (levels.includes(effort)) return effort;
  const i = EFFORTS.indexOf(effort);
  return EFFORTS.slice(0, i).reverse().find((e) => levels.includes(e)) ?? EFFORTS.slice(i + 1).find((e) => levels.includes(e)) ?? levels[0]!;
}

/** Modelin gerçekten ayırt ettiği düşünme derinlikleri; sağlayıcının ayarı yoksa boş. */
export function thinkingLevels(provider: OwnKeyProvider, model: string): Effort[] {
  const id = model.trim().toLowerCase();
  switch (provider) {
    case 'claude':
      return !CLAUDE_EFFORT.test(id) ? [] : sorted([...BASE, ...(claudeOff(id) ? ['off' as const] : []), ...(CLAUDE_XHIGH.test(id) ? ['xhigh' as const, 'max' as const] : CLAUDE_MAX.test(id) ? ['max' as const] : [])]);
    case 'openai':
      return OPENAI_REASONING.test(id) ? sorted([...BASE, ...openaiMore(id)]) : [];
    case 'xai':
      return !XAI_REASONING.test(id) ? [] : id.startsWith('grok-4.3') ? ['off', 'low', 'medium'] : /^grok-4\.[67]/.test(id) ? [...BASE, 'xhigh'] : [...BASE];
    case 'gemini':
      return [...(GEMINI_LEVELS[id.replace(/^models\//, '')] ?? [])];
    default:
      return [];
  }
}

/**
 * Kişinin seçebileceği düzeyler. İlk üçü yanıtın uzunluğunu da belirlediği için
 * her modelde vardır. En derin ikisi çok birim harcar: ücreti sağlayıcıya
 * doğrudan ödeyen hesapta (kendi anahtarı) sunulur, platform kredisinde sunulmaz.
 */
export function effortChoices(levels: readonly Effort[], ownKey: boolean): Effort[] {
  return EFFORTS.filter((e) => BASE.includes(e) || (levels.includes(e) && (e === 'off' || ownKey)));
}

export function thinkingFor(provider: OwnKeyProvider, model: string, effort: Effort | undefined): ThinkingSetting | null {
  const levels = thinkingLevels(provider, model);
  if (!effort || !levels.length) return null;
  const value = nearest(levels, effort);
  const body: Record<OwnKeyProvider, Record<string, unknown>> = {
    claude: value === 'off' ? { thinking: { type: claudeOff(model.trim().toLowerCase()) } } : { output_config: { effort: value } },
    openai: { reasoning: { effort: value === 'off' ? 'none' : value } },
    xai: { reasoning_effort: value === 'off' ? 'none' : value },
    gemini: { generationConfig: { thinkingConfig: { thinkingLevel: value.toUpperCase() } } },
  };
  return { body: body[provider], maxOutputTokens: THINKING_ROOM[value], label: `Düşünme çabası: ${value}` };
}
