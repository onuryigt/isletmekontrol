import { type LiveTicket, seatedTables, suggestTables } from './holds';

const t = (id: string, seats: number, x = 0, areaId = 'a') => ({ id, seats, x, y: 0, areaId });
const ticket = (status: LiveTicket['status'], tableId: string | null): LiveTicket => ({ id: 'x', number: 1, status, tableId, tableName: null });

describe('masa önerisi', () => {
  it('yeten en küçük masa', () => expect(suggestTables([t('1', 8), t('2', 4), t('3', 2)], 3)).toEqual(['2']));
  it('tek masa yetmezse aynı bölümde en az boş yer bırakan, eşitse en yakın iki masa', () => {
    expect(suggestTables([t('1', 4, 0), t('2', 4, 9), t('3', 4, 1), t('4', 6, 2)], 8)).toEqual(['1', '3']);
    expect(suggestTables([t('1', 4, 0, 'a'), t('2', 4, 0, 'b')], 8)).toEqual([]);
  });
  it('kalabalık grup için ikiden çok masa; yetmiyorsa öneri yok', () => {
    expect(suggestTables([t('1', 4), t('2', 4), t('3', 2)], 10)).toEqual(['1', '2', '3']);
    expect(suggestTables([t('1', 4)], 5)).toEqual([]);
  });
});

describe('oturan misafirin masaları', () => {
  it('adisyon ayrılan masadaysa hepsi, taşındıysa yalnız yeni masa, kapandıysa hiçbiri', () => {
    expect(seatedTables(['1', '2'], ticket('OPEN', '2'))).toEqual(['1', '2']);
    expect(seatedTables(['1', '2'], ticket('OPEN', '9'))).toEqual(['9']);
    for (const x of [ticket('PAID', '1'), ticket('CANCELLED', '1'), ticket('OPEN', null), undefined]) expect(seatedTables(['1'], x)).toEqual([]);
  });
});
