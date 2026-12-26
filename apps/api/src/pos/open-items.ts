/**
 * Şubede satışa açık ürünler, sayfa sayfa.
 *
 * `prices: { none: { branchId, available: false } }` süzgeci kullanılmaz: yeni dolmuş
 * katalogda PostgreSQL her ürün için şubenin bütün kapalı satırlarını yeniden tarar
 * (10.000 ürün: 7 saniye, sonra 503). Ürünler şube satırıyla okunur, kapalı olan burada ayıklanır.
 */
export const isOpen = (item: { prices: { available: boolean }[] }) => item.prices.every((p) => p.available !== false);

const BATCH = 500;

/** `read`, `after` kimliğinden sonraki en çok `take` ürünü kimlik sırasıyla ve şubenin fiyat satırıyla okur. */
export async function openItems<T extends { id: string; prices: { available: boolean }[] }>(
  read: (after: string | undefined, take: number) => Promise<T[]>, after: string | undefined, take: number,
): Promise<T[]> {
  const out: T[] = [];
  const batch = Math.max(take, BATCH);
  for (;;) {
    const rows = await read(after, batch);
    out.push(...rows.filter(isOpen));
    if (out.length >= take || rows.length < batch) return out.slice(0, take);
    after = rows[rows.length - 1].id;
  }
}
