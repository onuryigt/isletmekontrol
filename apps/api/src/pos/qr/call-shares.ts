/** Hesap isteyen misafirin seçtiği pay; `by`: oturum özeti, sunucudan çıkmaz. */
export interface CallShare { by: string; payBy: string; amount: number }
export const sharesOf = (v: unknown): CallShare[] => (Array.isArray(v) ? (v as CallShare[]) : []);
