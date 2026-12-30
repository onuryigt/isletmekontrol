/** Kayıt bağlantısındaki kampanya bilgisi. Yalnız bilinen üç alan, kısaltılmış; kişiyi tanıtan bilgi yazılmaz. */
const FIELDS = ['source', 'medium', 'campaign'] as const;
export type SignupSource = Partial<Record<(typeof FIELDS)[number], string>>;

export function signupSource(value: unknown): SignupSource | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const out: SignupSource = {};
  for (const k of FIELDS) {
    const v = (value as Record<string, unknown>)[k];
    // Denetim karakteri yazılmaz: veritabanı boş baytı kabul etmez.
    const text = typeof v === 'string' ? v.replace(/\p{Cc}/gu, '').trim().slice(0, 80) : '';
    if (text) out[k] = text;
  }
  return Object.keys(out).length ? out : undefined;
}
