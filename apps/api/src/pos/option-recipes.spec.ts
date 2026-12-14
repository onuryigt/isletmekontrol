import { Access } from '../access/access';
import type { PrismaService } from '../db/prisma.service';
import { PosOptionRecipesService } from './option-recipes.service';

describe('seçenek detayında hesap ve işletme sınırı', () => {
  const access = new Access({
    accountId: 'hesap', userId: 'üye', roleId: 'rol', membershipId: 'üyelik', isOwner: false,
    permissions: [{ permission: 'POS_MANAGE', scope: 'BUSINESS' }], unitBusinessIds: ['işletme'], unitBranches: [],
  });

  function setup() {
    const group = jest.fn(({ where }) => {
      if (where.accountId !== 'hesap') throw new Error('Hesap sınırı eksik.');
      if (where.id === 'yabancı') return null;
      return { id: where.id, businessId: where.id === 'izinli' ? 'işletme' : 'diğer', options: [] };
    });
    const slot = jest.fn(({ where }) => {
      if (where.accountId !== 'hesap') throw new Error('Hesap sınırı eksik.');
      return null;
    });
    const tx = { posOptionGroup: { findUnique: group }, posSetMenuSlot: { findUnique: slot } };
    const db = { run: (ctx: Access, fn: (t: typeof tx) => unknown) => {
      expect(ctx).toBe(access);
      return Promise.resolve().then(() => fn(tx));
    } };
    return new PosOptionRecipesService(db as unknown as PrismaService);
  }

  it('doğrudan adres yalnız izinli işletmeyi döndürür', async () => {
    const service = setup();
    await expect(service.owner(access, 'izinli')).resolves.toEqual({ kind: 'group', businessId: 'işletme' });
    for (const id of ['yabancı', 'yetkisiz']) await expect(service.owner(access, id)).rejects.toMatchObject({ status: 404 });
  });

  it.each([['yabancı', 404], ['yetkisiz', 403]] as const)('%s grubun malzemelerini okuyamaz, değiştiremez veya topluca yazamaz', async (id, status) => {
    const service = setup();
    await expect(service.recipes(access, id)).rejects.toMatchObject({ status });
    await expect(service.setOptionRecipe(access, id, 'seçenek', { lines: [] })).rejects.toMatchObject({ status });
    await expect(service.applyToAll(access, id, { productId: 'ürün', quantity: 1, unitId: 'birim' })).rejects.toMatchObject({ status });
  });
});
