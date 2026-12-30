import 'reflect-metadata';

import { canUseWriteTool, CLASSIC_WRITE_TOOLS, grantedWriteTools, lookupKinds, parseWrite, toKurus, WRITE_TOOLS, WriteInputError, writeTool } from './write-tools';

const B = '11111111-1111-4111-8111-111111111111';
const P = '22222222-2222-4222-8222-222222222222';
const M = '33333333-3333-4333-8333-333333333333';
const tool = (n: string) => writeTool(n)!;

describe('yazma araçları', () => {
  it('her yazma aracı girdi şeması taşır; kayıt yazan hiçbir araç kesinleştirmez', () => {
    for (const t of WRITE_TOOLS) {
      expect(t.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
      expect(t.description).not.toMatch(/onaylar\b|kesinleştirir|siler/);
    }
    expect(WRITE_TOOLS.filter((t) => t.needsApproval).map((t) => t.name).sort()).toEqual(['cari_kart_guncelleme_oner', 'cari_kart_oner', 'recete_guncelle_oner', 'recete_oner', 'satir_eslemesi_guncelle_oner', 'satir_eslemesi_kaldir_oner', 'satir_eslemesi_oner', 'secenek_recetesi_oner', 'stok_kalemi_oner', 'stok_kategorisi_oner', 'stok_maliyeti_oner']);
  });

  it('eşleme güncelleme: yalnız verilen alanlar; stok kartı değişince birim ve çarpan da istenir', async () => {
    const t = tool('satir_eslemesi_guncelle_oner');
    expect(await parseWrite(t, { eslesmeId: B, carpan: 10 })).toMatchObject({ kind: 'LINE_MATCH_UPDATE', targetId: B, payload: { multiplier: 10 } });
    expect((await parseWrite(t, { eslesmeId: B, urunId: P, birimId: M, carpan: 1 })).payload).toEqual({ productId: P, unitId: M, multiplier: 1 });
    for (const bad of [{ eslesmeId: B }, { carpan: 1 }, { eslesmeId: B, urunId: P }, { eslesmeId: B, urunId: P, birimId: M }, { eslesmeId: B, carpan: 0 }, { eslesmeId: 'x', carpan: 1 }]) await expect(parseWrite(t, bad)).rejects.toThrow(WriteInputError);
  });

  it('stok maliyeti: TL kuruşa çevrilir, sıfır ve geçersiz gün reddedilir', async () => {
    const t = tool('stok_maliyeti_oner');
    const out = await parseWrite(t, { urunId: P, birimId: M, birimMaliyet: 42.5, gecerlilikTarihi: '2027-03-01' });
    expect(out).toMatchObject({ kind: 'STOCK_COST', targetId: P, payload: { productId: P, unitId: M, unitCost: 4250, effectiveDate: '2027-03-01' } });
    for (const bad of [{ urunId: P, birimId: M, birimMaliyet: 0 }, { urunId: P, birimId: M }, { urunId: P, birimId: M, birimMaliyet: 1, gecerlilikTarihi: 'dün' }, { urunId: 'x', birimId: M, birimMaliyet: 1 }]) await expect(parseWrite(t, bad)).rejects.toThrow(WriteInputError);
  });

  it('izin denetimi: yalnız izni olan araç görünür', () => {
    const has = (ps: string[]) => (p: string) => ps.includes(p);
    expect(canUseWriteTool(tool('fatura_taslagi_yaz'), has(['FINANCE_MANAGE']))).toBe(false);
    expect(canUseWriteTool(tool('fatura_taslagi_yaz'), has(['INVOICE_CREATE']))).toBe(true);
    expect(canUseWriteTool(tool('cari_kart_oner'), has(['FINANCE_MANAGE']))).toBe(true);
    expect(canUseWriteTool(tool('vardiya_taslagi_yaz'), has(['INVOICE_CREATE']))).toBe(false);
  });

  it('TL kuruşa çevrilir; üç ondalık ve eksi reddedilir', () => {
    expect(toKurus(12.5, 'x')).toBe(1250);
    expect(toKurus(0.1 + 0.2, 'x')).toBe(30);
    expect(() => toKurus(1.234, 'x')).toThrow(WriteInputError);
    expect(() => toKurus(-1, 'x')).toThrow(WriteInputError);
  });

  it('fatura taslağı: servis gövdesine çevrilir, özet kişisel veri taşımaz', async () => {
    const out = await parseWrite(tool('fatura_taslagi_yaz'), {
      tur: 'alis',
      subeId: B,
      cariId: P,
      belgeNo: 'A-1',
      belgeTarihi: '2027-03-01',
      satirlar: [{ urun: 'Domates', miktar: 2, birim: 'kg', birimFiyat: 12.5, kdvOrani: 1 }],
    });
    expect(out.kind).toBe('INVOICE_DRAFT');
    expect(out.payload).toMatchObject({ branchId: B, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: P, documentNo: 'A-1', lines: [{ productName: 'Domates', quantity: 2, unitPrice: 1250, vatRate: 1 }] });
    expect(out.summary).toContain('1 satır');
    expect(out.summary).not.toContain('Domates');
  });

  it('tanınmayan alan, eksik alan ve yanlış tür reddedilir', async () => {
    await expect(parseWrite(tool('fatura_taslagi_yaz'), { tur: 'alis', subeId: B, belgeNo: 'x', belgeTarihi: '2027-03-01', satirlar: [], durum: 'APPROVED' })).rejects.toThrow('Tanınmayan alan: durum');
    await expect(parseWrite(tool('fatura_taslagi_yaz'), { tur: 'iade', subeId: B, belgeNo: 'x', belgeTarihi: '2027-03-01', satirlar: [{}] })).rejects.toThrow('"tur"');
    await expect(parseWrite(tool('tahsilat_taslagi_yaz'), { subeId: B, cariId: P, tutar: 0, tarih: '2027-03-01', odemeYontemi: 'nakit' })).rejects.toThrow(WriteInputError);
    await expect(parseWrite(tool('tahsilat_taslagi_yaz'), [1, 2])).rejects.toThrow('nesne');
    await expect(parseWrite(tool('vardiya_taslagi_yaz'), { subeId: 'sube-1', personelId: M, baslangic: 'a', bitis: 'b' })).rejects.toThrow('Girdi geçersiz');
  });

  it('tahsilat: kuruş ve ödeme yöntemi eşlenir', async () => {
    const out = await parseWrite(tool('tahsilat_taslagi_yaz'), { subeId: B, cariId: P, tutar: 150, tarih: '2027-03-01', odemeYontemi: 'havale' });
    expect(out.payload).toMatchObject({ kind: 'COLLECTION', partyType: 'CUSTOMER', amount: 15000, paymentMethod: 'BANK_TRANSFER' });
  });

  it('cari önerisi ve güncelleme önerisi', async () => {
    const c = await parseWrite(tool('cari_kart_oner'), { isletmeId: B, ad: 'Hal Sebze', isSupplier: true });
    expect(c).toMatchObject({ kind: 'PARTY_CREATE', payload: { businessId: B, name: 'Hal Sebze', isSupplier: true } });
    expect(c.summary).not.toContain('Hal Sebze');
    const u = await parseWrite(tool('cari_kart_guncelleme_oner'), { cariId: P, paymentTermDays: 30 });
    expect(u).toMatchObject({ kind: 'PARTY_UPDATE', targetId: P, payload: { paymentTermDays: 30 } });
    await expect(parseWrite(tool('cari_kart_guncelleme_oner'), { cariId: P })).rejects.toThrow('en az bir alan');
  });

  it('satır eşlemesi ve stok kartı önerisi', async () => {
    const m = await parseWrite(tool('satir_eslemesi_oner'), { isletmeId: B, satirAdi: ' UN 25 KG ', urunId: P, birimId: M, carpan: 25 });
    expect(m).toMatchObject({ kind: 'LINE_MATCH', payload: { businessId: B, lineText: 'UN 25 KG', supplierPartyId: null, productId: P, unitId: M, multiplier: 25 } });
    const s = await parseWrite(tool('stok_kalemi_oner'), { isletmeId: B, ad: 'Un', kategoriId: P, birimId: M, tur: 'yari_mamul', barkodlar: ['869'] });
    expect(s).toMatchObject({ kind: 'STOCK_ITEM', payload: { businessId: B, name: 'Un', type: 'SEMI', barcodes: ['869'] } });
    await expect(parseWrite(tool('stok_kalemi_oner'), { isletmeId: B, ad: 'Un', kategoriId: P, birimId: M, fiyat: 5 })).rejects.toThrow('Tanınmayan alan: fiyat');
    await expect(parseWrite(tool('stok_kalemi_oner'), { isletmeId: B, ad: 'U\0n', kategoriId: P, birimId: M })).rejects.toThrow('geçersiz karakter');
  });

  it('stok kategorisi ve reçete önerisi', async () => {
    const c = await parseWrite(tool('stok_kategorisi_oner'), { isletmeId: B, ad: ' Baharat ' });
    expect(c).toMatchObject({ kind: 'STOCK_CATEGORY', payload: { businessId: B, name: 'Baharat' }, summary: 'Yeni stok kategorisi önerisi: "Baharat"' });
    const row = { urunId: P, miktar: '0,25', birimId: M };
    const r = await parseWrite(tool('recete_oner'), { isletmeId: B, urunAnahtari: 'çay', malzemeler: [row] });
    expect(r).toMatchObject({ kind: 'RECIPE', payload: { businessId: B, kind: 'MENU', productKey: 'çay', lines: [{ productId: P, quantity: 0.25, unitId: M }] } });
    const s = await parseWrite(tool('recete_oner'), { isletmeId: B, yariMamulId: P, verim: 4, malzemeler: [{ ...row, fireYuzde: 5 }] });
    expect(s.payload).toMatchObject({ kind: 'SEMI', stockProductId: P, yieldQuantity: 4, lines: [{ wastePercent: 5 }] });
    await expect(parseWrite(tool('recete_oner'), { isletmeId: B, malzemeler: [row] })).rejects.toThrow('yalnız birini');
    await expect(parseWrite(tool('recete_oner'), { isletmeId: B, yariMamulId: P, malzemeler: [{ ...row, fiyat: 1 }] })).rejects.toThrow('1. malzemede tanınmayan alan: fiyat');
    expect(grantedWriteTools([])).not.toContain('recete_oner');
    expect(lookupKinds(['recete_oner'])).toEqual(['sube', 'stok', 'birim', 'satis_urunu']);
  });

  it('reçete düzeltme tam liste ister; seçenekte boş liste malzemeleri kaldırır', async () => {
    const row = { urunId: P, miktar: 1, birimId: M };
    expect(await parseWrite(tool('recete_guncelle_oner'), { receteId: B, malzemeler: [row], verim: 2 })).toMatchObject({ kind: 'RECIPE_UPDATE', targetId: B, payload: { yieldQuantity: 2, lines: [{ productId: P, quantity: 1, unitId: M }] } });
    expect((await parseWrite(tool('secenek_recetesi_oner'), { secenekId: B, malzemeler: [] })).payload).toEqual({ lines: [] });
    for (const [name, bad] of [['recete_guncelle_oner', { receteId: B, malzemeler: [] }], ['recete_guncelle_oner', { receteId: B, malzemeler: [{ ...row, miktar: 0 }] }], ['secenek_recetesi_oner', { secenekId: B }], ['secenek_recetesi_oner', { secenekId: 'x', malzemeler: [row] }]] as const) await expect(parseWrite(tool(name), bad)).rejects.toThrow(WriteInputError);
    expect(lookupKinds(['secenek_recetesi_oner'])).toEqual(['sube', 'stok', 'birim', 'secenek']);
  });

  it('araç seçimi: eski bağlantı klasik araçlarla kalır, kimlik araması seçime göre daralır', () => {
    expect(grantedWriteTools([])).toEqual(CLASSIC_WRITE_TOOLS);
    expect(grantedWriteTools([])).not.toContain('stok_kalemi_oner');
    expect(grantedWriteTools(['stok_kalemi_oner'])).toEqual(['stok_kalemi_oner']);
    expect(lookupKinds(['stok_kalemi_oner'])).toEqual(['sube', 'stok', 'birim', 'stok_kategorisi']);
    expect(lookupKinds(CLASSIC_WRITE_TOOLS)).toEqual(['sube', 'cari', 'personel']);
  });
});
