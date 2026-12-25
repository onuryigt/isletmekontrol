import { Prisma } from '@prisma/client';

/**
 * Uzun kimlik listesi, sorguya tablo gibi bağlanır:
 * `FROM ${idList(ids)} JOIN tablo t ON t.id = w.id` ya da `UPDATE tablo t … FROM ${idList(ids)} WHERE t.id = w.id`.
 *
 * `t.id = ANY(${ids}::uuid[])` uzun listede kullanılmaz. Aynı bağlantıda altıncı
 * çalıştırmadan sonra PostgreSQL genel plana geçebilir; hesabı ortalama
 * büyüklükte sanıp satırlarını hesaptan okur ve listeyi her satır için yeniden
 * çevirip baştan tarar (5.000 ürün: 13 ms yerine 12 saniye). `unnest` de yetmez:
 * planlayıcı onu 10 satır sayar, tek satırlık hesap tahmininde iç içe döngü seçer.
 * Buradaki işlev 100 satır sayılır; karma birleştirme seçilir, liste bir kez açılır.
 *
 * Kısmi dizinin koşulunu taşıyan sorguda (ör. "bekleyen" satırlar) birleştirme yine iç içe döngüye
 * dönebilir. Orada `(t.id IN (SELECT w.id FROM ${idList(ids)})) IS TRUE` yazılır (bkz. price-versions.service.ts).
 */
export const idList = (ids: string[]) => Prisma.sql`jsonb_to_recordset(${JSON.stringify([...new Set(ids)].map((id) => ({ id })))}::jsonb) AS w(id uuid)`;

/** Prisma koşuluna (`in`) yazılan en uzun kimlik listesi: PostgreSQL bir sorguda 32.767 değer alır, öteki koşullara da yer kalır. */
export const ID_FILTER_LIMIT = 10_000;
/** Bağlı kayıtlarıyla bir seferde açılan satır: bağ (hesap, kayıt) çiftleriyle sorulur, süresi sayının karesiyle uzar. */
export const ROW_CHUNK = 1001;

/** Listeyi en çok `size` kimliklik parçalarla sorar, dönen satırları parça sırasıyla birleştirir. */
export async function inChunks<T>(ids: string[], read: (part: string[]) => Promise<T[]>, size = ID_FILTER_LIMIT): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += size) for (const row of await read(ids.slice(i, i + size))) rows.push(row);
  return rows;
}
