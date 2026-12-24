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
 */
export const idList = (ids: string[]) => Prisma.sql`jsonb_to_recordset(${JSON.stringify([...new Set(ids)].map((id) => ({ id })))}::jsonb) AS w(id uuid)`;
