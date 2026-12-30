/**
 * Kayıt adresindeki kampanya bilgisi (`utm_source`, `utm_medium`, `utm_campaign`). Yalnız
 * bağlantıdan okunur; tarayıcıda bir şey saklanmaz, başka izleme değeri okunmaz.
 */
export interface SignupSource { source?: string; medium?: string; campaign?: string }

export function signupSourceFrom(search: string): SignupSource | null {
  const q = new URLSearchParams(search);
  const out: SignupSource = {};
  for (const k of ['source', 'medium', 'campaign'] as const) {
    const v = q.get(`utm_${k}`)?.trim().slice(0, 80);
    if (v) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}
