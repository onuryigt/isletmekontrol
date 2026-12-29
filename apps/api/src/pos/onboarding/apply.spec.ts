import 'reflect-metadata';
import { ConflictException, ForbiddenException, ValidationPipe } from '@nestjs/common';
import type { Access } from '../../access/access';
import type { Tx } from '../../db/prisma.service';
import { defaults } from '../delivery/settings';
import { applyMenu, ApplyMenuDto } from './apply.controller';

const row = { name: 'Kaşarlı Pide', category: 'Pideler', description: 'Kaşarlı', price: 25000, taxRateBp: 1000 };
const dto: ApplyMenuDto = { confirmed: true, items: [row, { ...row, name: 'Kıymalı', category: ' PİDELER ', taxRateBp: 100, description: '' }] };
const access = { accountId: 'tenant', coversBusiness: () => true, coversBranch: () => true } as unknown as Access;
function fixture() {
  const db = {
    branch: { findFirst: jest.fn().mockResolvedValue({ id: 'br', businessId: 'biz', business: {} }) },
    membership: { findUnique: jest.fn().mockResolvedValue(null) },
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([]),
    posDeliverySettings: { findFirst: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
    posMenuCategory: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn() },
    posMenuItem: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn() },
    posSetupBatch: { create: jest.fn().mockResolvedValue({ id: 'yukleme' }) },
    auditLog: { create: jest.fn() },
  };
  return { db, tx: db as unknown as Tx };
}

describe('Onaylı menü kurulumu', () => {
  it('açık onay, zorunlu oran ve kuruş denetimi', async () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    const parse = (value: unknown) => pipe.transform(value, { type: 'body', metatype: ApplyMenuDto });
    await expect(parse(dto)).resolves.toMatchObject(dto);
    for (const d of [{ ...dto, confirmed: false }, { ...dto, confirmed: 'true' }, { ...dto, items: [] },
      ...[{ name: '  ' }, { taxRateBp: undefined }, { price: 1.5 }, { category: '' }, { businessId: 'other' }]
        .map(fields => ({ ...dto, items: [{ ...row, ...fields }] }))]) {
      await expect(parse(d)).rejects.toThrow();
    }
  });

  it('şube tek başına işletme kataloğunu düzenleyemez', async () => {
    const { tx, db } = fixture();
    for (const prop of ['coversBusiness', 'coversBranch']) {
      await expect(applyMenu(tx, { ...access, [prop]: () => false } as unknown as Access, 'br', dto)).rejects.toThrow(ForbiddenException);
    }
    expect(db.posMenuItem.findMany).not.toHaveBeenCalled();
  });

  it('tek kategori oluşturur, fiyat ve KDV oranını korur, QR yayınına dokunmaz', async () => {
    const { tx, db } = fixture();
    const result = await applyMenu(tx, access, 'br', dto);
    const cats = db.posMenuCategory.createMany.mock.calls[0][0].data;
    const entries = db.posMenuItem.createMany.mock.calls[0][0].data;
    const settings = db.posDeliverySettings.upsert.mock.calls[0][0].create;
    expect(cats).toHaveLength(1);
    expect(entries[0]).toMatchObject({ menuCategoryId: cats[0].id, name: row.name, price: row.price, taxRateBp: 1000 });
    expect(entries[1]).toMatchObject({ menuCategoryId: cats[0].id, taxRateBp: 100 });
    expect(result.items).toEqual([
      { id: entries[0].id, name: row.name, category: 'Pideler' },
      { id: entries[1].id, name: 'Kıymalı', category: 'Pideler' },
    ]);
    expect(settings.branchId).toEqual('br');
    expect(settings.settings.qr.products).toHaveLength(1);
    expect(settings.settings.qr.products[0]).toMatchObject({ itemId: entries[0].id, description: row.description });
    expect(settings.settings.qr.published).toBe(false);
    expect(db.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it('mevcut kategoriye bağlı rapor kimliğini kullanır ve tekrar açmaz', async () => {
    const { tx, db } = fixture();
    db.posMenuCategory.findMany.mockResolvedValue([{ id: 'cat', productCategoryId: 'report', name: 'Pideler', kind: 'MAIN', showOnPos: true, sortOrder: 1 }]);
    await applyMenu(tx, access, 'br', dto);
    expect(db.posMenuCategory.createMany).not.toHaveBeenCalled();
    expect(db.posMenuItem.createMany.mock.calls[0][0].data[0]).toMatchObject({ menuCategoryId: 'cat', productCategoryId: 'report' });
  });

  it('geri çevrilen satırların hepsini birlikte bildirir', async () => {
    const { tx, db } = fixture();
    db.posMenuItem.findMany.mockResolvedValue([{ productKey: 'c:k', name: 'Kıymalı', sortOrder: 1 }]);
    const items = [row, { ...row, name: ' KIYMALI ' }, row];
    await expect(applyMenu(tx, access, 'br', { confirmed: true, items })).rejects.toMatchObject({
      response: { code: 'POS_ONBOARDING_ROWS', rows: [{ row: 2, reason: 'NAME' }, { row: 3, reason: 'NAME' }] },
    });
    expect(db.posMenuItem.createMany).not.toHaveBeenCalled();
  });

  it('arşiv, isim çakışması, dosya tekrarı ve dolu QR menüsünde yazmaz', async () => {
    const { tx, db } = fixture();
    db.posMenuCategory.findMany.mockResolvedValueOnce([{ name: 'Pideler', archivedAt: new Date() }]);
    await expect(applyMenu(tx, access, 'br', dto)).rejects.toThrow(ConflictException);
    db.posMenuItem.findMany.mockResolvedValueOnce([{ productKey: 'c:k', name: ' Kıymalı ', sortOrder: 1 }]);
    await expect(applyMenu(tx, access, 'br', dto)).rejects.toThrow(ConflictException);
    await expect(applyMenu(tx, access, 'br', { confirmed: true, items: [row, row] })).rejects.toThrow(ConflictException);
    const cfg = structuredClone(defaults);
    cfg.qr.products = Array(1000).fill({});
    db.posDeliverySettings.findFirst.mockResolvedValueOnce({ settings: cfg });
    await expect(applyMenu(tx, access, 'br', dto)).rejects.toThrow(ConflictException);
    expect(db.posMenuCategory.createMany).not.toHaveBeenCalled();
    expect(db.posMenuItem.createMany).not.toHaveBeenCalled();
    expect(db.posDeliverySettings.upsert).not.toHaveBeenCalled();
  });
});
