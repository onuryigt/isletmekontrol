import 'reflect-metadata';
import { ConflictException, ValidationPipe } from '@nestjs/common';
import type { Access } from '../../access/access';
import { PERMISSION_KEY } from '../../common/decorators';
import type { Tx, PrismaService } from '../../db/prisma.service';
import { openConnectionSecret } from '../../pos-hub/secret';
import { phoneRefHash } from '../../sales/customer-ref';
import { connectionId } from './drivers';
import { importCustomers } from './legacy';
import { LegacyCustomersController, LegacyPreviewDto } from './legacy.controller';

const scope = { accountId: 'a', branchId: 'b', businessId: 'unit' };
const row = { name: 'Örnek', phone: '05000000000', address: 'Deneme Sokak 1', label: 'Ev', contact: '5000000001' };
const batch: LegacyPreviewDto = { source: 'GOPOS', rows: [row] };
function fixture() {
  const db = {
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([]),
    posDeliverySettings: { findFirst: jest.fn().mockResolvedValue(null) },
    posCustomer: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn() },
    posCustomerType: { findMany: jest.fn().mockResolvedValue([]) },
    posAddress: { createMany: jest.fn() },
    auditLog: { create: jest.fn() },
    branch: { findFirst: jest.fn().mockResolvedValue({ ...scope, businessId: 'unit', business: {} }) },
  };
  return { db, tx: db as unknown as Tx };
}

describe('GoPOS müşteri dosyası', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env, POS_SECRET_KEY: 'x'.repeat(32), LOYALTY_HASH_KEY: 'y'.repeat(32) });
  });
  afterEach(() => { jest.restoreAllMocks(); });

  it('şube yönetim izni olmadan müşteri sorgulamaz', async () => {
    const { tx, db } = fixture();
    const svc = { run: (_: Access, cb: (t: Tx) => unknown) => cb(tx) } as unknown as PrismaService;
    const access = { accountId: scope.accountId, coversBranch: () => false } as unknown as Access;
    expect(Reflect.getMetadata(PERMISSION_KEY, LegacyCustomersController)).toBe('POS_MANAGE');
    await expect(new LegacyCustomersController(svc).preview(access, 'b', batch)).rejects.toThrow(/yetkiniz/);
    expect(db.posCustomer.findMany).not.toHaveBeenCalled();
  });

  it('bilinmeyen kaynak, adres kimliği, iç içe diziler ve büyük dosyaları reddeder', async () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    const parse = (value: unknown) => pipe.transform(value, { type: 'body', metatype: LegacyPreviewDto });
    await expect(parse(batch)).resolves.toMatchObject(batch);
    for (const value of [{ ...batch, source: 'UNSUPPORTED' }, { ...batch, rows: [{ ...row, addressId: '1' }] },
      { ...batch, rows: [[]] }, { ...batch, rows: Array(501).fill(row) }]) {
      await expect(parse(value)).rejects.toThrow();
    }
  });

  it('ön izleme yazmaz, bir müşteri iki adres ekler, iletişim alanlarını şifreler ve tekrarları atlar', async () => {
    const { tx, db } = fixture();
    const dto = { ...batch, rows: [row, { ...row, phone: '+90 500 000 00 00' }, { ...row, address: 'Başka adres' }] };
    const plan = await importCustomers(tx, scope, 'u', dto);
    expect(plan).toMatchObject({ newCustomers: 1, newAddresses: 2, duplicates: 1, issues: [], committed: false });
    expect(JSON.stringify(plan)).not.toContain(row.phone);
    expect(db.posCustomer.createMany).not.toHaveBeenCalled();
    expect(db.posAddress.createMany).not.toHaveBeenCalled();
    expect(db.$executeRaw).not.toHaveBeenCalled();
    const result = await importCustomers(tx, scope, 'u', dto, plan.token!);
    expect(result.committed).toBe(true);
    // Müşteri kaydı ve müşteri türü kilitleri; yalnız kayıtta alınır.
    expect(db.$executeRaw).toHaveBeenCalledTimes(2);
    const people = db.posCustomer.createMany.mock.calls[0][0].data;
    const addresses = db.posAddress.createMany.mock.calls[0][0].data;
    expect(people).toHaveLength(1);
    expect(addresses).toHaveLength(2);
    expect(openConnectionSecret(connectionId(scope, people[0].id), people[0].phoneCipher)).toEqual('905000000000');
    expect(openConnectionSecret(connectionId(scope, addresses[0].id), addresses[0].contactCipher)).toEqual('905000000001');
    expect(addresses[0].customerId).toEqual(people[0].id);
    expect(db.auditLog.create.mock.calls[0][0].data.meta).toEqual({ source: 'GOPOS', total: 3, newCustomers: 1, newAddresses: 2, duplicates: 1 });
    db.posCustomer.findMany.mockResolvedValue([{ ...people[0], addresses }]);
    await expect(importCustomers(tx, scope, 'u', dto, plan.token!)).rejects.toThrow(ConflictException);
    expect(await importCustomers(tx, scope, 'u', dto)).toMatchObject({ token: null, duplicates: 3 });
    expect(db.posAddress.createMany).toHaveBeenCalledTimes(1);
  });

  it('telefon, ad veya adres çakışmaları bütün dosyayı durdurur', async () => {
    const { tx, db } = fixture();
    const rows = [row, { ...row, name: 'Başka' }, { ...row, phone: '0000000000' },
      { ...row, address: '' }, { ...row, note: 'Değişti' }];
    const plan = await importCustomers(tx, scope, 'u', { ...batch, rows });
    expect(plan.issues.map(x => x.row)).toEqual([2, 3, 4, 5]);
    expect(plan.token).toBeNull();
    db.posCustomer.findMany.mockResolvedValue([{ name: 'Başka', kind: 'Bireysel', id: 'c', addresses: [], phoneHash: phoneRefHash('905000000000') }]);
    expect((await importCustomers(tx, scope, 'u', batch)).issues).toHaveLength(1);
  });

  it('Market duraklatıldığında dosyayı açmaz ve onaydan sonra bile müşteri sorgulamaz', async () => {
    const { tx, db } = fixture();
    db.$queryRaw.mockResolvedValueOnce([{ enabled: true, revision: 1 }]);
    const token = (await importCustomers(tx, scope, 'u', batch)).token!;
    db.posCustomer.findMany.mockClear();
    db.$queryRaw.mockResolvedValue([{ enabled: false, revision: 2 }]);
    for (const approval of [undefined, token]) {
      await expect(importCustomers(tx, scope, 'u', batch, approval)).rejects.toMatchObject({ status: 403 });
    }
    expect(db.posCustomer.findMany).not.toHaveBeenCalled();
    expect(db.posCustomer.createMany).not.toHaveBeenCalled();
    expect(db.posAddress.createMany).not.toHaveBeenCalled();
  });

  it('kilit beklerken süresi dolan aktarım onayını kullanmaz', async () => {
    const { tx, db } = fixture();
    const token = (await importCustomers(tx, scope, 'u', batch)).token!;
    db.$executeRaw.mockImplementationOnce(() => {
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60000);
    });
    await expect(importCustomers(tx, scope, 'u', batch, token)).rejects.toThrow(ConflictException);
    expect(db.posCustomer.createMany).not.toHaveBeenCalled();
    expect(db.posAddress.createMany).not.toHaveBeenCalled();
  });

  it('şube, hesap, kullanıcı, dosya ve süre değişikliklerinde onayı reddeder', async () => {
    const { tx, db } = fixture();
    const token = (await importCustomers(tx, scope, 'u', batch)).token!;
    for (const other of [{ ...scope, branchId: 'b2' }, { ...scope, accountId: 'a2' }]) {
      await expect(importCustomers(tx, other, 'u', batch, token)).rejects.toThrow(ConflictException);
    }
    await expect(importCustomers(tx, scope, 'u2', batch, token)).rejects.toThrow(ConflictException);
    const changed = { ...batch, rows: [{ ...row, note: 'sonradan' }] };
    await expect(importCustomers(tx, scope, 'u', changed, token)).rejects.toThrow(ConflictException);
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60000);
    await expect(importCustomers(tx, scope, 'u', batch, token)).rejects.toThrow(ConflictException);
    expect(db.posCustomer.createMany).not.toHaveBeenCalled();
  });
});
