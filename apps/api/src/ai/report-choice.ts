/**
 * Hazır soruyla eşleşmeyen serbest soruda hangi raporların okunacağı.
 *
 * Modele yalnız soranın o an açabildiği raporların adı ve açıklaması gider, veri gitmez.
 * Modelin yanıtı güvenilmeyen metindir: burada sunulan listeyle kesiştirilir, raporu
 * yine `AiToolsService.run` soranın kendi yetkisiyle okur.
 */
import { normalizeTr, type ToolMeta } from './catalog';
import { MODEL_READABLE } from './conversation-scope';
import { FIXED_REVENUE } from './report-questions';
import type { ToolResult } from './tools';

export const MAX_REPORTS = 3;
const PART_MAX = 60;
/** Bir raporun modele giden en uzun hâli; ayrılan kredi de buna göre hesaplanır. */
export const REPORT_CHARS = 4_000;

export interface ReportChoice {
  key: string;
  /** Sorudaki dönem ve şube sözü ("geçen ay Kadıköy"); raporun kendisi okur, okuyamazsa tahmin etmez. */
  text: string;
}

/** Yalnız modele verilebilen işletme toplamları; dönemi sabit olan ciro araçları da sunulmaz (`revenue_period` hepsini karşılar). */
export const choosable = (available: ToolMeta[]): ToolMeta[] => available.filter((t) => MODEL_READABLE.includes(t.key) && !t.personal && !t.input && !(t.key in FIXED_REVENUE));

export const CHOICE_PROMPT =
  'Bir restoran işletmesinin sorusunu yanıtlamak için okunacak raporları seçersin. Soruyu yanıtlama, yalnız JSON yaz: '
  + `{"raporlar":[{"ad":"rapor_adi","donem":"geçen ay","sube":"Şube adı"}]}. Yalnız verilen listedeki adları kullan, en çok ${MAX_REPORTS} rapor seç. `
  + 'Soru dönem söylüyorsa "donem" alanına Türkçe yaz (bugün, dün, bu hafta, geçen ay, son 7 gün gibi); söylemiyorsa alanı yazma. '
  + 'Soru bir şubenin ya da işletmenin adını söylüyorsa adı soruda geçtiği gibi "sube" alanına yaz; söylemiyorsa alanı yazma. '
  + 'Soru işletmenin verisiyle ilgili değilse ya da uygun rapor yoksa {"raporlar":[]} yaz.';

/** `earlier`: aynı konuşmada kişinin önceki soruları ("peki geçen ay?" gibi sorular için); yanıtlar gitmez. */
export function choiceRequest(offered: ToolMeta[], question: string, earlier: string[] = []) {
  return {
    system: CHOICE_PROMPT,
    messages: [{ role: 'user' as const, content: question }],
    context: { ...(earlier.length ? { oncekiSorular: earlier } : {}), raporListesi: offered.map((t) => ({ ad: t.key, aciklama: t.description, ...(t.period ? { donemli: true } : {}) })) },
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

/** Boşsa '', kullanılamayacak kadar uzunsa null. */
const part = (v: unknown): string | null => {
  const text = typeof v === 'string' ? v.trim() : '';
  return text.length > PART_MAX ? null : text;
};

/**
 * Modelin seçimi. Sunulmayan, yinelenen ve fazladan raporlar atılır; okunamayan yanıtta boş döner.
 * Soruda (`asked`) geçmeyen bir şube adıyla rapor okunmaz: yanlış şubenin rakamı verilmesin.
 */
export function chosenReports(text: string, offered: ToolMeta[], asked: string): ReportChoice[] {
  const list = (objectIn(text) as { raporlar?: unknown } | null)?.raporlar;
  if (!Array.isArray(list)) return [];
  const allowed = new Set(offered.map((t) => t.key));
  const question = normalizeTr(asked);
  const out = new Map<string, ReportChoice>();
  for (const item of list) {
    const { ad, donem, sube } = (item ?? {}) as { ad?: unknown; donem?: unknown; sube?: unknown };
    if (typeof ad !== 'string' || !allowed.has(ad) || out.has(ad)) continue;
    const period = part(donem);
    const unit = part(sube);
    if (period === null || unit === null || !question.includes(normalizeTr(unit))) continue;
    out.set(ad, { key: ad, text: [period, unit].filter(Boolean).join(' ') });
    if (out.size === MAX_REPORTS) break;
  }
  return [...out.values()];
}

/** Rapor okunduğunda ve okunamadığında yanıt yönergesine eklenen sınır. */
export const REPORTS_HINT =
  ' Yanıtını yalnız verilen raporlardaki rakamlara dayandır. Bir değişimin nedenini raporda kanıtı varsa söyle; yoksa kesin neden yazma, hangi bilginin eksik olduğunu belirt.';
export const NO_REPORT_HINT =
  ' Rapor okunmadı: işletmenin rakamı, durumu ya da değişimi hakkında yorum yazma. Soru bunu gerektiriyorsa hangi bilginin eksik olduğunu söyle; genel bir soruysa genel bilgiyle yanıtla.';

/** Raporun modele giden hâli: metin ve tablo; iç kimlikler taşıyan ham çıktı gitmez, uzun tablo satırdan kesilir. */
export function reportContext(r: Pick<ToolResult, 'tool' | 'text' | 'table'>) {
  const text = r.text.slice(0, 1_500);
  if (!r.table) return { tool: r.tool, text, table: null };
  let left = REPORT_CHARS - text.length;
  const rows = r.table.rows.filter((row) => (left -= JSON.stringify(row).length + 1) > 0);
  return { tool: r.tool, text, table: { ...r.table, rows }, ...(rows.length < r.table.rows.length ? { kesildi: `${r.table.rows.length} satırın ilk ${rows.length} satırı` } : {}) };
}
