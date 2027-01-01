/** Bakılan bütün gruplarda toplam rastlantı payı: çok grup denendikçe tek grubun eşiği sıkılaşır. */
const CHANCE = 0.1;

/**
 * `all` kaydın `hits` tanesi işaretliyken rastgele seçilen `picked` kayıtta en az `got` işaretli çıkması olağan mı
 * (hipergeometrik kuyruk)? `tried`: aynı anda bakılan grup sayısı.
 */
export function byChance(x: { all: number; hits: number; picked: number; got: number }, tried: number): boolean {
  const log = (n: number, k: number) => { let s = 0; for (let i = 1; i <= k; i++) s += Math.log((n - k + i) / i); return s; };
  let sum = 0;
  for (let k = x.got; k <= Math.min(x.hits, x.picked); k++) if (x.picked - k <= x.all - x.hits) sum += Math.exp(log(x.hits, k) + log(x.all - x.hits, x.picked - k) - log(x.all, x.picked));
  return sum > CHANCE / tried;
}
