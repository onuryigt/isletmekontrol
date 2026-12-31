/**
 * Hazır soruyla eşleşmeyen serbest soruda hangi raporların okunacağı.
 *
 * Modele yalnız soranın o an açabildiği raporların adı ve açıklaması gider, veri gitmez.
 * Modelin yanıtı güvenilmeyen metindir: burada sunulan listeyle kesiştirilir, raporu
 * yine `AiToolsService.run` soranın kendi yetkisiyle okur.
 */
import { normalizeTr, type ToolMeta } from './catalog';
import { MODEL_READABLE } from './conversation-scope';
import { parsePeriod } from './period';
import { FIXED_REVENUE, takeNames, unitName } from './report-questions';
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
  + `{"raporlar":[{"ad":"rapor_adi","donem":"geçen ay","sube":"Şube adı"}]}. Yalnız verilen listedeki adları kullan, en çok ${MAX_REPORTS} rapor seç. İki şubeyi ya da iki dönemi kıyaslayan soruda aynı raporu her biri için ayrı ayrı yaz. `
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

/** Seçilip okunmayan rapor; gerekçesi modele gider ki yanıtta eksik olduğu söylensin. */
export interface SkippedReport {
  rapor: string;
  kapsam?: string;
  neden: string;
}
const REASON_MAX = 300;
export const skipped = (rapor: string, kapsam: string, neden: string): SkippedReport => ({ rapor, ...(kapsam ? { kapsam } : {}), neden: neden.slice(0, REASON_MAX) });
/** Okunmayanların modele giden en uzun hâli; ayrılan kredi de buna göre hesaplanır. */
export const SKIPPED_CHARS = MAX_REPORTS * (REASON_MAX + 2 * PART_MAX + 60);

/**
 * Sorudaki döneme ait en kısa söz ("kasim", "gecen ay"); dönem yoksa ya da tek değilse ''.
 * "Geçen aya göre" dönem değil kıyastır: her rapor okuyamaz, eklenmez; raporun kendi dönemi okunur.
 */
function periodWords(question: string): string {
  const asked = parsePeriod(question)?.spec;
  if (!asked) return '';
  const words = question.split(' ');
  for (let size = 1; size <= Math.min(6, words.length); size++) {
    for (let i = 0; i + size <= words.length; i++) {
      const text = words.slice(i, i + size).join(' ');
      const read = parsePeriod(text);
      if (read && !read.compare && JSON.stringify(read.spec) === JSON.stringify(asked)) return text;
    }
  }
  return '';
}

/** Soru adı geçen şubenin yanında bütün şubeleri de istiyor. */
const WHOLE = /\b(?:sube|isletme)l[ae]r|\b(?:diger|obur|oteki|genel|toplam|ortalama|hepsi|butun|tum)/;

/** Soruda geçen tek şube ya da işletme adı; birden çoksa ya da soru bütün şubeleri de istiyorsa ''. */
function unitWords(question: string, names: string[]): string {
  const { rest, found } = takeNames(question, names.map((n) => unitName(normalizeTr(n))));
  const [only, ...more] = new Map(found.map((f) => [f.name, f.marker ? `${f.name} ${f.marker}si` : f.name])).values();
  return !only || more.length || WHOLE.test(rest) ? '' : only;
}

/**
 * Modelin seçimi. Sunulmayan ve yinelenen raporlar atılır; aynı rapor başka dönem ya da şube için
 * ayrıca okunur. Soruda geçmeyen bir şube adıyla rapor okunmaz: yanlış şubenin rakamı verilmesin.
 * Modelin yazmadığı dönem ve şube soruda açıksa eklenir. `names`: soranın görebildiği şube ve işletmeler.
 */
export function chosenReports(text: string, offered: ToolMeta[], asked: { question: string; earlier: string[]; names: string[] }): { read: ReportChoice[]; skipped: SkippedReport[] } {
  const list = (objectIn(text) as { raporlar?: unknown } | null)?.raporlar;
  if (!Array.isArray(list)) return { read: [], skipped: [] };
  const known = new Map(offered.map((t) => [t.key, t]));
  const all = normalizeTr([asked.question, ...asked.earlier].join(' \n '));
  const unread = new Map<string, SkippedReport>();
  const items: { key: string; period: string; unit: string; scoped: boolean }[] = [];
  for (const item of list.slice(0, 20)) {
    const { ad, donem, sube } = (item ?? {}) as { ad?: unknown; donem?: unknown; sube?: unknown };
    const meta = typeof ad === 'string' ? known.get(ad) : undefined;
    if (!meta) continue;
    const period = part(donem);
    const unit = part(sube);
    if (period === null || unit === null) unread.set(`${meta.key} uzun`, skipped(meta.key, '', 'Dönem ya da şube okunamadı.'));
    else if (!all.includes(normalizeTr(unit))) unread.set(`${meta.key} ad`, skipped(meta.key, '', 'Seçilen şube adı soruda geçmiyor.'));
    // Dönem ve şube almayan rapor hep aynı yanıtı verir.
    else items.push({ key: meta.key, period: meta.period ? period : '', unit: meta.period ? unit : '', scoped: !!meta.period });
  }
  const question = normalizeTr(asked.question);
  const [askedPeriod, askedUnit] = [periodWords(question), unitWords(question, asked.names)];
  const read = new Map<string, ReportChoice>();
  const over = new Map<string, SkippedReport>();
  for (const { key, period, unit, scoped } of items) {
    // Aynı rapor bir kez dönemli ya da şubeli seçildiyse boş bırakılan bilerek boştur.
    const same = items.filter((i) => i.key === key);
    const text = [
      period || (scoped && !same.some((i) => i.period) ? askedPeriod : ''),
      unit || (scoped && !same.some((i) => i.unit) ? askedUnit : ''),
    ].filter(Boolean).join(' ');
    const id = `${key} ${normalizeTr(text)}`;
    if (read.has(id) || over.has(id)) continue;
    if (read.size < MAX_REPORTS) read.set(id, { key, text });
    else over.set(id, skipped(key, text, `Bir soruda en çok ${MAX_REPORTS} rapor okunur.`));
  }
  return { read: [...read.values()], skipped: [...over.values(), ...unread.values()].slice(0, MAX_REPORTS) };
}

/** Rapor okunduğunda ve okunamadığında yanıt yönergesine eklenen sınır. */
export const REPORTS_HINT =
  ' Yanıtını yalnız verilen raporlardaki rakamlara dayandır. Bir değişimin nedenini raporda kanıtı varsa söyle; yoksa kesin neden yazma, hangi bilginin eksik olduğunu belirt. Her raporun dönemi ve kapsamı metninde yazar; soru başka bir dönemi ya da şubeyi soruyorsa bunu açıkça söyle.';
/** Seçilen raporların bir bölümü okunamadığında eklenir. */
export const SKIPPED_HINT = ' "okunmayanlar" listesindeki raporlar okunmadı: rakamlarını tahmin etme, yanıtta eksik olduklarını ve nedenini kısaca söyle.';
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
