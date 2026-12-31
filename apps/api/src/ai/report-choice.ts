/**
 * Hazır soruyla eşleşmeyen serbest soruda hangi raporların okunacağı.
 *
 * Modele yalnız soranın o an açabildiği raporların adı ve açıklaması gider, veri gitmez.
 * Modelin yanıtı güvenilmeyen metindir: burada sunulan listeyle kesiştirilir, raporu
 * yine `AiToolsService.run` soranın kendi yetkisiyle okur.
 */
import type { ToolMeta } from './catalog';

export const MAX_REPORTS = 3;
const PERIOD_MAX = 60;

export interface ReportChoice {
  key: string;
  /** Sorudaki dönem sözü ("geçen ay"); raporun kendisi okur, okuyamazsa tahmin etmez. */
  period?: string;
}

/** Kişi adı taşıyan ya da tek kayıt arayan araç modele hiç sunulmaz. */
export const choosable = (available: ToolMeta[]): ToolMeta[] => available.filter((t) => !t.personal && !t.input);

const CHOICE_PROMPT =
  'Bir restoran işletmesinin sorusunu yanıtlamak için okunacak raporları seçersin. Soruyu yanıtlama, yalnız JSON yaz: '
  + `{"raporlar":[{"ad":"rapor_adi","donem":"geçen ay"}]}. Yalnız verilen listedeki adları kullan, en çok ${MAX_REPORTS} rapor seç. `
  + 'Soru dönem söylüyorsa "donem" alanına Türkçe yaz (bugün, dün, bu hafta, geçen ay, son 7 gün gibi); söylemiyorsa alanı yazma. '
  + 'Soru işletmenin verisiyle ilgili değilse ya da uygun rapor yoksa {"raporlar":[]} yaz.';

export function choiceRequest(offered: ToolMeta[], question: string) {
  return {
    system: CHOICE_PROMPT,
    messages: [{ role: 'user' as const, content: question }],
    context: { raporListesi: offered.map((t) => ({ ad: t.key, soru: t.question, aciklama: t.description, ...(t.period ? { donemli: true } : {}) })) },
    maxOutputTokens: 600,
  };
}

function objectIn(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Modelin seçimi; sunulmayan, yinelenen ve fazladan raporlar atılır, okunamayan yanıtta boş döner. */
export function chosenReports(text: string, offered: ToolMeta[]): ReportChoice[] {
  const list = (objectIn(text) as { raporlar?: unknown } | null)?.raporlar;
  if (!Array.isArray(list)) return [];
  const allowed = new Set(offered.map((t) => t.key));
  const out = new Map<string, ReportChoice>();
  for (const item of list) {
    const { ad, donem } = (item ?? {}) as { ad?: unknown; donem?: unknown };
    if (typeof ad !== 'string' || !allowed.has(ad) || out.has(ad)) continue;
    const period = typeof donem === 'string' ? donem.trim() : '';
    out.set(ad, { key: ad, ...(period && period.length <= PERIOD_MAX ? { period } : {}) });
    if (out.size === MAX_REPORTS) break;
  }
  return [...out.values()];
}
