// Kullanıcının kendi yapay zekâ anahtarı → sunucu ayarı ve kurulum asistanının model listesi.
// Biçimler ve model adları apps/api'dekilerle aynıdır (platform/ai-settings.controller.ts,
// ai/own-key/providers.ts). Anahtar hiçbir dosyaya ya da çıktıya yazılmaz.
const SAGLAYICILAR = [
  ['claude', 'Claude', /^sk-ant-[a-zA-Z0-9_-]{20,240}$/, [['claude-haiku-5-5', 'Claude Haiku 5.5'], ['claude-opus-5-5', 'Claude Opus 5.5']]],
  // OpenAI modelleri ürünün varsayılan listesinden gelir.
  ['openai', 'OpenAI', /^sk-(?!ant-)[a-zA-Z0-9_-]{20,240}$/, null],
  ['gemini', 'Gemini', /^(?:AIza|AQ\.)[a-zA-Z0-9_-]{20,240}$/, [['gemini-3.5-flash', 'Gemini 3.5 Flash'], ['gemini-3.1-pro-preview', 'Gemini 3.1 Pro (önizleme)']]],
];
// Ücret kullanıcının kendi sağlayıcı hesabından gider; uygulama kredisi kalabalık menüyü yarıda kesmesin.
const ISLEM = ['guide', 'extract'];

/** @returns {{ ad: string, env: Record<string, string>, modeller: object[] } | null} */
export function yapayZeka(anahtar) {
  const s = SAGLAYICILAR.find(([, , bicim]) => bicim.test(anahtar ?? ''));
  if (!s) return null;
  const [id, ad, , modeller] = s;
  return {
    ad,
    env: { AI_DRIVER: id, AI_API_KEY: anahtar, POS_ONBOARDING_AI_ENABLED: 'true' },
    modeller: modeller ? ISLEM.flatMap((feature) =>
      modeller.map(([model, label]) => ({ id: model, feature, label, credits: 1, enabled: true, provider: id }))) : [],
  };
}

// Menü okuma ve rehber metin üretir; ses, görsel, arama ve gömme modelleri listeye girmez.
const DEGIL = /audio|realtime|tts|transcribe|image|search|codex|instruct|embedding|deep-research|computer|live|robotics|veo|imagen|-pro$|-pro-\d{4}/;
const EN_COK = 15;
const UCUZ = /mini|nano|lite|flash|haiku/;
const baslik = (id) => id.replace(/^gpt-/, 'GPT-').replace(/-([a-z]+)/g, (_, k) => ' ' + (UCUZ.test(k) ? k : k[0].toUpperCase() + k.slice(1)));

const LISTE = {
  openai: {
    istek: (k) => ['https://api.openai.com/v1/models', { Authorization: 'Bearer ' + k }],
    // Tarihli kopyalar aynı modeldir. GPT-4 ve öncesi, istenen biçimde yanıt veremez.
    oku: (v) => v.data.filter((m) => /^(?:gpt-(?!3|4$|4-)|o[1-9])/.test(m.id) && !DEGIL.test(m.id) && !/-\d{4}(?:-\d{2}-\d{2})?$|-latest$/.test(m.id))
      .sort((a, b) => (b.created ?? 0) - (a.created ?? 0)).map((m) => [m.id, baslik(m.id)]),
  },
  claude: {
    istek: (k) => ['https://api.anthropic.com/v1/models?limit=100', { 'x-api-key': k, 'anthropic-version': '2023-06-01' }],
    oku: (v) => v.data.filter((m) => /^claude-[a-z0-9]/.test(m.id)).map((m) => [m.id, m.display_name || m.id]),
  },
  gemini: {
    istek: (k) => ['https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { 'x-goog-api-key': k }],
    oku: (v) => v.models.filter((m) => /^models\/gemini-/.test(m.name) && !DEGIL.test(m.name.replace(/-pro$/, '')) && m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => [m.name.slice(7), m.displayName || m.name.slice(7)]).reverse(),
  },
};
const GORSEL = [['low', 'Taslak', 8], ['medium', 'Standart', 24], ['high', 'Yüksek kalite', 60]]
  .map(([k, ad, credits]) => ({ id: 'gpt-image-1.5:' + k, feature: 'style', label: 'GPT Image 1.5 · ' + ad, credits, enabled: true, provider: 'openai' }));

/**
 * Anahtarın eriştiği modeller, kurulum asistanının seçim listesi olarak. Okunamazsa sabit liste kalır.
 * @param {(model: string) => boolean} ortaFiyatli
 * @returns {Promise<object[]>}
 */
export async function modelListesi(ai, ortaFiyatli = () => false, getir = fetch) {
  const id = ai.env.AI_DRIVER;
  try {
    const [adres, headers] = LISTE[id].istek(ai.env.AI_API_KEY);
    const r = await getir(adres, { headers, redirect: 'error', signal: AbortSignal.timeout(6000) });
    if (!r.ok) return ai.modeller;
    const modeller = LISTE[id].oku(await r.json()).filter(([m]) => /^[a-zA-Z0-9_.-]{1,64}$/.test(m)).slice(0, EN_COK);
    if (!modeller.length) return ai.modeller;
    // Ekran ilk modeli hazır seçer: en yeni, orta fiyatlı olan. Pahalısını kişi kendi seçer.
    const ilk = modeller.findIndex(([m]) => ortaFiyatli(m));
    if (ilk > 0) modeller.unshift(...modeller.splice(ilk, 1));
    return ISLEM.flatMap((feature) => modeller.map(([model, label]) => (
      { id: model, feature, label: String(label).slice(0, 80), credits: 1, enabled: true, provider: id })))
      .concat(id === 'openai' ? GORSEL : []);
  } catch { return ai.modeller; }
}
