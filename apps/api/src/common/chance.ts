/** Bakılan bütün gruplarda toplam rastlantı payı: çok grup denendikçe tek grubun eşiği sıkılaşır. */
export const CHANCE = 0.1;

/** `n` kaydın `k` tanesi kaç ayrı biçimde seçilir (doğal logaritması). */
const log = (n: number, k: number) => { let s = 0; for (let i = 1; i <= k; i++) s += Math.log((n - k + i) / i); return s; };

/** `n` ziyaretin rastgele `k` tanesinde yapılan işin son `since` ziyarette hiç yapılmama olasılığı. */
export const absentChance = (n: number, k: number, since: number) => (k > n - since ? 0 : Math.exp(log(n - since, k) - log(n, k)));

/**
 * İlk grubun değerleri ikinciden belirgin büyük mü (sıra toplamı sınaması, eşitler düzeltilmiş, tek yönlü %5)?
 */
export function clearlyHigher(first: number[], second: number[]): boolean {
  const all = [...first, ...second].sort((a, b) => a - b), n = all.length, rank = new Map<number, number>();
  let ties = 0;
  for (let i = 0; i < n;) {
    let j = i;
    while (j < n && all[j] === all[i]) j++;
    rank.set(all[i], (i + 1 + j) / 2);
    ties += (j - i) ** 3 - (j - i);
    i = j;
  }
  const u = first.reduce((a, v) => a + rank.get(v)!, 0) - (first.length * (first.length + 1)) / 2;
  const spread = Math.sqrt(((first.length * second.length) / 12) * (n + 1 - ties / (n * (n - 1))));
  return spread > 0 && (u - (first.length * second.length) / 2) / spread >= 1.645;
}

/**
 * `all` kaydın `hits` tanesi işaretliyken rastgele seçilen `picked` kayıtta en az `got` işaretli çıkması olağan mı
 * (hipergeometrik kuyruk)? `tried`: aynı anda bakılan grup sayısı.
 */
export function byChance(x: { all: number; hits: number; picked: number; got: number }, tried: number): boolean {
  let sum = 0;
  for (let k = x.got; k <= Math.min(x.hits, x.picked); k++) if (x.picked - k <= x.all - x.hits) sum += Math.exp(log(x.hits, k) + log(x.all - x.hits, x.picked - k) - log(x.all, x.picked));
  return sum > CHANCE / tried;
}
