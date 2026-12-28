// Kullanıcının kendi yapay zekâ anahtarı → sunucu ayarı ve kurulum asistanının model listesi.
// Biçimler ve model adları apps/api'dekilerle aynıdır (platform/ai-settings.controller.ts,
// ai/own-key/providers.ts). Anahtar hiçbir dosyaya ya da çıktıya yazılmaz.
const SAGLAYICILAR = [
  ['claude', 'Claude', /^sk-ant-[a-zA-Z0-9_-]{20,240}$/, [['claude-haiku-5-5', 'Claude Haiku 5.5'], ['claude-opus-5-5', 'Claude Opus 5.5']]],
  // OpenAI modelleri ürünün varsayılan listesinden gelir.
  ['openai', 'OpenAI', /^sk-(?!ant-)[a-zA-Z0-9_-]{20,240}$/, null],
  ['gemini', 'Gemini', /^(?:AIza|AQ\.)[a-zA-Z0-9_-]{20,240}$/, [['gemini-3.5-flash', 'Gemini 3.5 Flash'], ['gemini-3.1-pro-preview', 'Gemini 3.1 Pro (önizleme)']]],
];
const KREDI = { guide: [1, 3], extract: [4, 10] };

/** @returns {{ ad: string, env: Record<string, string>, modeller: object[] } | null} */
export function yapayZeka(anahtar) {
  const s = SAGLAYICILAR.find(([, , bicim]) => bicim.test(anahtar ?? ''));
  if (!s) return null;
  const [id, ad, , modeller] = s;
  return {
    ad,
    env: { AI_DRIVER: id, AI_API_KEY: anahtar, POS_ONBOARDING_AI_ENABLED: 'true' },
    modeller: modeller ? Object.entries(KREDI).flatMap(([feature, kredi]) =>
      modeller.map(([model, label], i) => ({ id: model, feature, label, credits: kredi[i], enabled: true, provider: id }))) : [],
  };
}
