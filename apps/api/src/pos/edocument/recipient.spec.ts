import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { applyTenantFilter } from '../../db/tenant-filter';
import { EMPTY_CAPABILITIES, PosBridgeRegistry } from '../printing/bridge-registry';
import { recipientName } from './documents';
import { RecipientDto } from './fiscal.dto';

const person = { taxId: '19090909018', firstName: 'Deneme', middleName: 'İkinci', lastName: 'Alıcı' };

it('X-05/03–06,20 · kişi adı üç alandan oluşur, tek alan eksik soyadı karşılamaz', () => {
  expect(recipientName('TCKN', person)).toMatchObject({ name: 'Deneme İkinci Alıcı' });
  expect(() => recipientName('TCKN', { ...person, firstName: '' })).toThrow();
  expect(() => recipientName('TCKN', { ...person, lastName: ' ', name: 'Tek alan' })).toThrow();
  expect(recipientName('VKN', { taxId: '0123456789', title: 'Örnek' })).toEqual({ name: 'Örnek', title: 'Örnek' });
  expect(() => recipientName('VKN', { taxId: '0123456789', title: ' ' })).toThrow();
});

it('X-05/17–19,25–27 · iletişim ve adres alanları iki uçta aynı kurala bağlıdır', () => {
  const validate = (fields: object) => validateSync(plainToInstance(RecipientDto, { ...person, ...fields })).map(e => e.property);
  expect(validate({ phone: '05000000000', email: 'deneme@example.invalid', country: 'Türkiye', district: 'Örnek', address: 'Deneme' })).toEqual([]);
  expect(validate({ phone: '123', email: 'eksik@', country: 1, district: {}, address: 'a'.repeat(401) }).sort())
    .toEqual(['address', 'country', 'district', 'email', 'phone']);
});

it('X-26/02 · altıncı saniyede servis sinyali biter, yazıcı yönlendirmesi ayrı kalır', () => {
  const registry = new PosBridgeRegistry();
  const scope = { accountId: 'hesap', branchId: 'şube' };
  const bridge = registry.upsert({ ...scope, terminalId: 't', terminalName: 'Örnek', bridgeId: 'k', capabilities: EMPTY_CAPABILITIES,
    platform: null, version: null }, 1000);
  expect(registry.signalRemaining(scope, 't', 6999)).toBe(1);
  expect(registry.signalRemaining(scope, 't', 7000)).toBe(0);
  expect(registry.isOnline(bridge, 7000)).toBe(true);
  registry.touch('t', 8000);
  expect(registry.signalRemaining(scope, 't', 8000)).toBe(6000);
  expect(registry.signalRemaining({ ...scope, accountId: 'diğer' }, 't', 8000)).toBe(0);
  expect(registry.signalRemaining({ ...scope, branchId: 'diğer' }, 't', 8000)).toBe(0);
});

it('X-05/28 · alıcının sorgusu hesaba bağlıdır, yabancı hesaba yazılamaz', () => {
  const scope = { accountId: 'a' };
  expect(applyTenantFilter('PosFiscalBuyer', 'findMany', {}, scope)).toEqual({ where: scope });
  expect(() => applyTenantFilter('PosFiscalBuyer', 'create', { data: { accountId: 'b' } }, scope)).toThrow();
});
