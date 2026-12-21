import { optionSaleKey, planChanges, planSourceSync, type SourceOptionRow } from './options-source';

describe('seçim grubunu kategoriden doldurma planı', () => {
  const item = (id: string, name: string, nameI18n: unknown = null) => ({ id, name, nameI18n });
  const opt = (id: string, name: string, sourceItemId: string | null, archived = false, nameI18n: unknown = null): SourceOptionRow => ({
    id,
    name,
    nameI18n,
    sourceItemId,
    archivedAt: archived ? new Date('2026-01-01') : null,
  });

  it('yeni ürün için seçenek açılır, eşitse değişiklik yok', () => {
    const p = planSourceSync([item('i1', 'Kola'), item('i2', 'Ayran')], [opt('o1', 'Kola', 'i1')]);
    expect(p.create.map((i) => i.id)).toEqual(['i2']);
    expect(p.restore).toEqual([]);
    expect(p.rename).toEqual([]);
    expect(p.archive).toEqual([]);
    expect(planChanges(p)).toBe(1);
    expect(planChanges(planSourceSync([item('i1', 'Kola')], [opt('o1', 'Kola', 'i1')]))).toBe(0);
  });

  it('kategoriden çıkan ürünün seçeneği arşivlenir, geri gelince yeniden açılır', () => {
    const gone = planSourceSync([], [opt('o1', 'Kola', 'i1')]);
    expect(gone.archive).toEqual(['o1']);
    const back = planSourceSync([item('i1', 'Kola')], [opt('o1', 'Kola', 'i1', true)]);
    expect(back.restore).toEqual([{ id: 'o1', item: item('i1', 'Kola') }]);
    expect(back.create).toEqual([]);
  });

  it('ürün adı ve çevirisi değişince seçeneğin adı izler', () => {
    const p = planSourceSync([item('i1', 'Kola Zero', { en: 'Coke Zero' })], [opt('o1', 'Kola', 'i1', false, { en: 'Coke' })]);
    expect(p.rename).toEqual([{ id: 'o1', item: item('i1', 'Kola Zero', { en: 'Coke Zero' }) }]);
    const i18nOnly = planSourceSync([item('i1', 'Kola', { en: 'Coke' })], [opt('o1', 'Kola', 'i1')]);
    expect(i18nOnly.rename).toHaveLength(1);
  });

  it('elle seçeneğe dokunulmaz; aynı adlı ürün atlanır', () => {
    const p = planSourceSync([item('i1', 'kola'), item('i2', 'Su')], [opt('m1', 'Kola', null), opt('m2', 'Buz', null)]);
    expect(p.skipped).toEqual(['kola']);
    expect(p.create.map((i) => i.id)).toEqual(['i2']);
    expect(p.archive).toEqual([]);
    // Elle seçenek arşivdeyse ad boştadır; ürünün seçeneği açılır.
    expect(planSourceSync([item('i1', 'Kola')], [opt('m1', 'Kola', null, true)]).create).toHaveLength(1);
  });

  it('aynı ürüne bağlı fazladan açık seçenek arşivlenir; aynı adlı iki üründen biri atlanır', () => {
    const dup = planSourceSync([item('i1', 'Kola')], [opt('o1', 'Kola', 'i1'), opt('o2', 'Kola', 'i1')]);
    expect(dup.archive).toEqual(['o2']);
    const twins = planSourceSync([item('i1', 'Kola'), item('i2', 'KOLA')], []);
    expect(twins.create.map((i) => i.id)).toEqual(['i1']);
    expect(twins.skipped).toEqual(['KOLA']);
  });

  it('satış anahtarı grup ve seçenek adından, 200 karakterle sınırlı', () => {
    expect(optionSaleKey('İçecek', 'Kola')).toBe(optionSaleKey('içecek', 'kola'));
    expect(optionSaleKey('a'.repeat(150), 'b'.repeat(150)).length).toBe(200);
  });
});
