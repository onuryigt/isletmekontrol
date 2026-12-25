/** Kısaltır; kesim emojinin ortasına gelirse yarım karakter bırakmaz (veritabanı yarım karakteri saklamaz). */
export const shorten = (text: string, max: number) => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
