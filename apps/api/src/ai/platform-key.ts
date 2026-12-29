/**
 * k4-sadakat (5): platform yapay zekâ anahtarının tek kaynağı.
 *
 * Platformun kendi anahtarı (müşterinin kendi anahtarı değil) iki yerde
 * kullanılır: kurulum asistanı (`platform/ai-settings.controller.ts`) ve
 * asistan/belge okuma sürücüsü (`ai/provider.ts`, `AI_DRIVER`). İkisi de
 * anahtarı yalnız bu dosyadaki kurallarla seçer:
 *
 *  1. Platform panelinde mühürlü anahtar (Platform > Yapay zekâ): yönetici
 *     panelden değiştirir, sınar; işlem kaydı tutulur, yeniden başlatma
 *     gerekmez. Asıl kaynak budur.
 *  2. Ortam değişkeni: `AI_DRIVER` ile seçilen sağlayıcı için `AI_API_KEY`;
 *     yalnız OpenAI için eski `POS_ONBOARDING_OPENAI_KEY` (geriye uyum).
 *     Panel hiç kullanılmamışsa ya da sürücünün sağlayıcısı için panelde açık
 *     anahtar yoksa devreye girer.
 *
 * Ortam değişkenleri başka hiçbir yerde okunmaz. Anahtar değeri hiçbir
 * çıktıya, günlüğe ya da hata metnine yazılmaz.
 */

export type PlatformKeySource = 'panel' | 'environment';

export interface PlatformKey {
  key: string;
  source: PlatformKeySource;
}

/** Panelde bir sağlayıcının kaydı (mühür açılmış). */
export interface PanelKey {
  key: string;
  enabled: boolean;
}

/** Panelin durumu: hiç kullanılmadıysa `managed` yanlıştır. */
export interface PanelKeys {
  managed: boolean;
  keys: Partial<Record<string, PanelKey>>;
}

// Panelde ayar değişince sürücünün önbelleği beklemeden yenilenir (aynı süreç).
const panelListeners = new Set<() => Promise<unknown>>();
export function onPanelChange(listener: () => Promise<unknown>): () => void {
  panelListeners.add(listener);
  return () => void panelListeners.delete(listener);
}
/** Kayıt başarıyla bittikten sonra çağrılır; yenileme hatası kaydı bozmaz. */
export async function panelChanged(): Promise<void> {
  await Promise.allSettled([...panelListeners].map((listener) => listener()));
}

/** Ortamdaki platform anahtarı; ortam değişkenlerini okuyan tek yer. */
export function envPlatformKey(provider: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const driver = (env.AI_DRIVER ?? '').trim().toLowerCase();
  const main = (env.AI_API_KEY ?? '').trim();
  if (main && driver === provider) return main;
  const legacy = (env.POS_ONBOARDING_OPENAI_KEY ?? '').trim();
  if (provider === 'openai' && legacy) return legacy;
  return undefined;
}

/**
 * Sürücü için anahtar: panelde o sağlayıcının açık anahtarı varsa o, yoksa
 * ortam. Panelin "kurulum asistanında aç" anahtarı sürücüyü etkilemez; o
 * yalnız kurulum asistanının açık olup olmadığını söyler.
 */
export function driverPlatformKey(provider: string, panel: PanelKeys | null, env: NodeJS.ProcessEnv = process.env): PlatformKey | undefined {
  const item = panel?.managed ? panel.keys[provider] : undefined;
  if (item?.enabled && item.key) return { key: item.key, source: 'panel' };
  const fromEnv = envPlatformKey(provider, env);
  return fromEnv ? { key: fromEnv, source: 'environment' } : undefined;
}

/**
 * Kurulum asistanı için anahtarlar: panel yönetiliyorsa yalnız panel (panelde
 * kapatılan ya da kaldırılan anahtar ortamdan geri gelmez); yönetilmiyorsa
 * ortam. Değerler aynı kurala bağlıdır, ayrı bir okuma yoktur.
 */
export function onboardingPlatformKeys(providers: readonly string[], panel: PanelKeys, env: NodeJS.ProcessEnv = process.env): Partial<Record<string, PanelKey>> {
  if (panel.managed) return panel.keys;
  const out: Partial<Record<string, PanelKey>> = {};
  for (const id of providers) {
    const key = envPlatformKey(id, env);
    if (key) out[id] = { key, enabled: true };
  }
  return out;
}
