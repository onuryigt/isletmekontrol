/**
 * Alt kayıtları (fiyat, barkod, seçim grubu bağı…) ürün kimliğine göre eşler.
 *
 * Bütün katalog okunurken bunlar `include` ile istenmez: Prisma her ürün için
 * bir (hesap, ürün) çifti yazar ve PostgreSQL 7 bin dolayında üründen sonra
 * sorguyu "stack depth limit exceeded" diye reddeder. Alt kayıtlar şubeye, işletmeye
 * ya da ürün kimliği listesine göre tek sorguda okunur, burada eşlenir. `item: {…}`
 * süzgeci de kullanılmaz: istatistiği henüz güncellenmemiş tabloda saniyeler sürer.
 */
export function byItem<T extends { itemId: string }>(rows: T[]): (itemId: string) => T[] {
  const map = new Map<string, T[]>();
  for (const r of rows) {
    const list = map.get(r.itemId);
    if (list) list.push(r);
    else map.set(r.itemId, [r]);
  }
  return (itemId) => map.get(itemId) ?? [];
}
