import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';

/**
 * Verilenlerden hesapta duran üyelikler. İşlem bitene kadar silinemezler: silme sürüyorsa beklenir
 * ve sonucuna bakılır, sonra başlayan silme bu işlemi bekler. Üyeliğe yabancı anahtarla yazan işlem,
 * kişi o anda hesaptan çıkarılıyorsa hata almasın diye yazmadan önce bunu çağırır.
 */
export async function holdMembers(tx: Tx, ids: string[]): Promise<Set<string>> {
  const unique = [...new Set(ids)].sort();
  if (!unique.length) return new Set();
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM memberships WHERE id IN (${Prisma.join(unique.map((id) => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR KEY SHARE`);
  return new Set(rows.map((r) => r.id));
}
