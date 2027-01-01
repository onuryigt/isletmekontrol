import type { Tx } from '../db/prisma.service';
import { catalogSettings, checkChangedQuantity, checkNights, checkTaxGroup, savePrinters } from './catalog-settings';
import { lineTotal } from './money';

const scope = { accountId: 'hesap', businessId: 'işletme' };

describe('Katalog doğruluğu', () => {
  it('A·P-58F/20 gecelik tutarı kuruşla çarpar, kesirli konaklamayı ekleme ve değişiklikte reddeder', async () => {
    checkNights('LODGING', 2);
    checkNights('KG', 0.5);
    expect(lineTotal(12001, 2)).toBe(24002);
    expect(() => checkNights('LODGING', 0.5)).toThrow('tam sayı');
    const findFirst = jest.fn().mockResolvedValue({ saleUnit: 'LODGING' });
    const tx = { posMenuItem: { findFirst } } as unknown as Tx;
    await expect(checkChangedQuantity(tx, scope, 'oda', 1.5)).rejects.toThrow('tam sayı');
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { ...scope, id: 'oda' } }));
  });

  it('A·P-58F/21 grup kimliği için hesap ve işletmeyi birlikte denetler', async () => {
    const count = jest.fn().mockResolvedValueOnce(1).mockResolvedValue(0);
    const tx = { posTaxGroup: { count } } as unknown as Tx;
    await checkTaxGroup(tx, scope, 'grup');
    expect(count).toHaveBeenCalledWith({ where: { ...scope, id: 'grup' } });
    await expect(checkTaxGroup(tx, scope, 'yabancı')).rejects.toThrow('bulunamadı');
    await checkTaxGroup(tx, scope, null);
    await checkTaxGroup(tx, scope);
    expect(count).toHaveBeenCalledTimes(2);
  });

  it.each([{ menuItemId: 'ürün' }, { menuCategoryId: 'kategori' }])('A·P-54F/09 A·P-58F/12 yazıcıyı tekilleştirir ve istasyonu korur %j', async source => {
    const count = jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    const deleteMany = jest.fn(), createMany = jest.fn();
    const tx = { posPrinter: { count }, posStationRoute: { deleteMany, createMany } } as unknown as Tx;
    await expect(savePrinters(tx, scope, source, ['a', 'yabancı'])).rejects.toThrow('bulunamadı');
    expect(count.mock.calls[0][0].where).toMatchObject({ ...scope, branch: scope, archivedAt: null, deviceType: { not: 'LABEL' } });
    expect(deleteMany).not.toHaveBeenCalled();
    await savePrinters(tx, scope, source, ['a', 'a', 'b']);
    expect(deleteMany).toHaveBeenCalledWith({ where: { ...scope, ...source, stationId: null, printerId: { not: null } } });
    expect(createMany).toHaveBeenCalledWith({ data: ['a', 'b'].map(printerId => ({ ...scope, ...source, printerId })) });
    await savePrinters(tx, scope, source, []);
    expect(createMany).toHaveBeenCalledTimes(1);
    expect(deleteMany).toHaveBeenCalledTimes(2);
  });

  it('X-14 X-16 şube yetkisiyle yalnız hesaptaki porsiyonları getirir', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const tx = { posOption: { findMany }, business: { findUnique: async () => ({ country: 'DE' }) } } as unknown as Tx;
    expect(await catalogSettings(tx, scope, false)).toMatchObject({ printers: [], taxGroups: [], portions: [], taxRates: [0, 700, 1900], defaultTaxBp: 1900 });
    expect(findMany.mock.calls[0][0].where).toMatchObject({ accountId: scope.accountId, group: { ...scope, kind: 'PORTION', archivedAt: null } });
  });
});
