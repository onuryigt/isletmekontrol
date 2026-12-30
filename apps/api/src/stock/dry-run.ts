import { PrismaService, type Tx } from '../db/prisma.service';

/** Yazmayı sınayıp geri alan işlemin işareti; dışarıya hata olarak çıkmaz. */
class DryRun extends Error {}

/** `write` gerçek kurallarla koşar, sonucu döner, yazdığı her şey geri alınır. */
export async function dryRun<T>(db: PrismaService, ctx: { accountId: string; userId: string }, write: (tx: Tx) => Promise<T>): Promise<T> {
  let out: T;
  try {
    return await db.run(ctx, async (tx) => {
      out = await write(tx);
      throw new DryRun();
    });
  } catch (e) {
    if (!(e instanceof DryRun)) throw e;
    return out!;
  }
}
