/**
 * u-ai: asistan yanıtında kaynak gösterimi.
 *
 * Serbest soruda modele verilen veri ve belge numaralı kaynak olarak
 * tanıtılır (K1, K2, …) ve modelden dayandığı yeri `[K1]` biçiminde yazması
 * istenir. Yanıt döndükten sonra sunucu imleri denetler: listede olmayan
 * imler silinir (model uyduramaz), atıf alan kaynaklar işaretlenir. Ekran
 * imleri tıklanabilir bağlantıya çevirir ve yanıtın neye dayandığını
 * ("panel verisi", "eklenen belge", "dayanak yok") açıkça gösterir.
 */

export interface AnswerSource {
  label: string;
  path: string;
  /** Numaralı kaynak kimliği (K1…); yalnız serbest soruda. */
  ref?: string;
  /** Model yanıtta bu kaynağa atıf yaptı mı. */
  cited?: boolean;
  /** k4-sadakat (78): kaynak tek bir kayıtsa türü ve kimliği (yol o kaydın ayrıntısını açar). */
  kind?: string;
  id?: string;
}

/** Yanıtın dayanağı: hazır veri, eklenen belge, ikisi ya da hiçbiri (genel bilgi). */
export type Grounding = 'data' | 'document' | 'mixed' | 'none';

export const CITATION_HINT =
  ' Yanıtında dayandığın kaynağı cümlenin sonunda köşeli parantezle, kaynak listesindeki kimlikle yaz (ör. [K1]). ' +
  'Listede olmayan kimlik yazma. Verilen kaynaklarda olmayan bir bilgiyi yazıyorsan bunu açıkça belirt.';

/** Kaynaklara K1, K2… kimliği verir; modele giden kısa liste de döner. */
export function numberSources(sources: { label: string; path: string; kind?: string; id?: string }[]):{ sources: AnswerSource[]; list: { id: string; ad: string }[] } {
  const numbered = sources.map((s, i) => ({ ...s, ref: `K${i + 1}`, cited: false }));
  return { sources: numbered, list: numbered.map((s) => ({ id: s.ref, ad: s.label })) };
}

const MARK = /\s?\[(K\d{1,3}(?:\s*,\s*K\d{1,3})*)\]/gi;

/**
 * Model yanıtındaki imleri denetler. Geçerli imler `[K1]` biçimine
 * getirilir, geçersizleri silinir; atıf alan kaynaklar `cited` olur.
 */
export function applyCitations(text: string, sources: AnswerSource[]): { text: string; sources: AnswerSource[] } {
  const known = new Set(sources.map((s) => s.ref).filter((r): r is string => !!r));
  const used = new Set<string>();
  const out = text.replace(MARK, (_m, group: string) => {
    const refs = group
      .split(',')
      .map((r) => r.trim().toUpperCase())
      .filter((r) => known.has(r));
    if (!refs.length) return '';
    refs.forEach((r) => used.add(r));
    return ' ' + [...new Set(refs)].map((r) => `[${r}]`).join('');
  });
  return { text: out.trim(), sources: sources.map((s) => (s.ref ? { ...s, cited: used.has(s.ref) } : s)) };
}

export function groundingOf(hasData: boolean, hasDocument: boolean): Grounding {
  if (hasData && hasDocument) return 'mixed';
  if (hasData) return 'data';
  if (hasDocument) return 'document';
  return 'none';
}
