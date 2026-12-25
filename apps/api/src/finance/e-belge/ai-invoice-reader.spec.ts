import { AiInvoiceReader, draftFromAiData } from './ai-invoice-reader';
import { InvoiceReaderError } from './invoice-reader';
import { FakeAiProvider, NoAiProvider } from '../../ai/provider';

describe('yapay zekâ ile belgeden okuma', () => {
  it('sağlayıcının JSON çıktısını doğrulayıp taslağa çevirir', () => {
    const d = draftFromAiData({
      documentNo: '  ABC123 ',
      documentDate: '2027-02-30x',
      dueDate: '2027-03-01',
      supplierName: 'Tedarikçi',
      supplierTaxId: '12345678901999',
      lines: [
        { name: 'Peynir', quantity: '1,5', unitPrice: 12_345.6, vatRate: 10 },
        { productName: '', quantity: 1, unitPrice: 10 },
        { productName: 'Eksi', quantity: -1, unitPrice: 10 },
        { productName: 'Süt', quantity: 2, unitPrice: 1000, vatRate: 250, unit: 'Litre', vatIncluded: true, discount: -5 },
      ],
      expectedTotal: -1,
      ekAlan: 'atılır',
    });
    expect(d).toMatchObject({ documentNo: 'ABC123', documentDate: null, dueDate: '2027-03-01', supplierTaxId: '12345678901', expectedTotal: null, isReturn: false });
    expect(d.lines).toEqual([
      expect.objectContaining({ productName: 'Peynir', quantity: 1.5, unit: 'Adet', unitPrice: 12_346, vatRate: 10, vatIncluded: false }),
      expect.objectContaining({ productName: 'Süt', quantity: 2, unit: 'Litre', vatRate: 0, vatIncluded: true, discount: 0 }),
    ]);
    expect(d.warnings.some((w) => w.includes('2 kalem eksik bilgi'))).toBe(true);
    expect(d).not.toHaveProperty('ekAlan');
  });

  it('emin olunmayan alanları işaretler; sıra atlanan kalemden etkilenmez', () => {
    const d = draftFromAiData({
      documentNo: 'A1', documentDate: '2027-03-01', supplierName: 'T', supplierTaxId: '1234567891', currency: 'usd',
      lines: [{ productName: '', quantity: 1, unitPrice: 1 }, { productName: 'Un', quantity: 1, unitPrice: 1000 }, { productName: 'Yağ', quantity: 1, unitPrice: 500, unit: 'Lt', vatRate: 10 }],
      expectedTotal: 9_999,
      uncertain: ['documentNo', 'lines.2.quantity', 'lines.99.unit', 'bilinmeyen', 5],
    });
    expect(d.currency).toBe('USD');
    expect(d.warnings.some((w) => w.includes('USD cinsinden'))).toBe(true);
    // Vergi numarası denetim hanesine uymuyor, toplam tutmuyor, ilk kalemin birimi ve KDV oranı okunamadı.
    expect([...d.uncertainFields!].sort()).toEqual(['documentNo', 'expectedTotal', 'lines.0.unit', 'lines.0.vatRate', 'lines.1.quantity', 'supplierTaxId']);
    const clean = draftFromAiData({ documentNo: 'A1', documentDate: '2027-03-01', supplierName: 'T', supplierTaxId: '1234567890', currency: 'TL', lines: [{ productName: 'Un', quantity: 1, unit: 'Kg', unitPrice: 1000, vatRate: 0 }], expectedTotal: 1000 });
    expect(clean).toMatchObject({ currency: 'TRY', uncertainFields: [] });
    expect(draftFromAiData({ currency: null, lines: [{ productName: 'Un', quantity: 1, unitPrice: 1000 }] }).uncertainFields).toContain('currency');
  });

  it('kalem yoksa ya da veri bozuksa okunamadı der', () => {
    expect(() => draftFromAiData(null)).toThrow(InvoiceReaderError);
    expect(() => draftFromAiData({ lines: [] })).toThrow(/kalem bulunamadı/);
    expect(() => draftFromAiData({ lines: 'x' })).toThrow(InvoiceReaderError);
  });

  it('krediyi spendFor ile düşer; okunamayan belgede iş hata verir ve kredi yazılmaz', async () => {
    const provider = new FakeAiProvider();
    const model = provider.models()[0];
    const spendFor = jest.fn(async (_a: unknown, _f: unknown, work: (m: typeof model, p: FakeAiProvider) => Promise<{ result: unknown; inputUnits: number; outputUnits: number }>) => {
      // Kendi anahtarı olmayan hesapta spendFor işe platform sağlayıcısını verir.
      const out = await work(model, provider);
      return { result: out.result, credits: 2 };
    });
    const reader = new AiInvoiceReader({ spendFor, invoiceReadStatus: jest.fn() } as never, provider);
    expect(reader.enabled).toBe(true);
    const draft = await reader.read({ fileName: 'f.png', mimeType: 'image/png', bytes: Buffer.from('x'), access: {} as never });
    expect(spendFor).toHaveBeenCalledWith(expect.anything(), 'INVOICE_READ', expect.any(Function), { unreadable: expect.any(Function) });
    expect(provider.documentCalls).toEqual([{ model: model.key, kind: 'INVOICE', fileName: 'f.png', mimeType: 'image/png' }]);
    expect(draft.lines).toHaveLength(2);
    expect(draft.warnings[draft.warnings.length - 1]).toBe('Bu okuma 2 yapay zekâ kredisi harcadı.');
    await expect(reader.read({ fileName: 'f.png', mimeType: 'image/png', bytes: Buffer.from('x') })).rejects.toThrow(InvoiceReaderError);

    jest.spyOn(provider, 'readDocument').mockResolvedValueOnce({ data: { lines: [] }, model: model.key, inputUnits: 1, outputUnits: 1 });
    await expect(reader.read({ fileName: 'f.png', mimeType: 'image/png', bytes: Buffer.from('x'), access: {} as never })).rejects.toThrow(InvoiceReaderError);
  });

  it('sağlayıcı yoksa okuyucu kapalıdır', () => {
    expect(new AiInvoiceReader({} as never, new NoAiProvider()).enabled).toBe(false);
  });
});
