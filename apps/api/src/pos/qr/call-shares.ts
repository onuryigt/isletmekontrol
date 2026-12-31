/** Hesap isteyen misafirin son isteği; `amount`: seçtiyse payı. `by`: misafirin özeti, sunucudan çıkmaz. */
export interface CallShare { by: string; payBy: string; amount?: number; people?: number }
export const sharesOf = (v: unknown): CallShare[] => (Array.isArray(v) ? (v as CallShare[]) : []);
/** Kasada kişi kişi yazılanlar; kimse payını söylemediyse boş kalır, çağrının kendi seçimi yazar. */
export const shownShares = (v: unknown) => {
  const all = sharesOf(v);
  return all.some((s) => s.amount) ? all.map(({ payBy, amount, people }) => ({ payBy, ...(amount ? { amount } : {}), ...(people ? { people } : {}) })) : [];
};
