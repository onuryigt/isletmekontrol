/**
 * POS-6 fiş şablonları, yazdırma ayarları ve şube bilgisi uçtan uca:
 * şema, oluştur/kaydet (sürüm, 409), kopyala, etkinleştir (tek etkin; şubeye
 * özel olan işletmeninkini ezer), tek etkin şablon silinemez, varsayılana dön,
 * sürüme dön; ön izleme örnek veriyle ve şubenin son adisyonuyla; şube bilgisi
 * (Wi-Fi ≤ 5, alt metin ≤ 300, QR yalnız https) fişe yansır; yazdırma
 * ayarları (14 anahtar ↔ kural tablosu, hazır setler, kural ön izlemesi,
 * numaratör uyarısı, işlem geçmişi); `PosReceiptsService.document` seçimi.
 */
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';

import { PrismaService } from '../src/db/prisma.service';
import { PosReceiptsService } from '../src/pos/printing/receipts.service';
import { sampleBill, sampleKitchen } from '../src/pos/printing/receipt-blocks';
import { eskiBirimDegisimi } from './birim-kit';
import { receiptWorld, ReceiptWorld, sellingTerminal, ticketWith } from './pos6-receipt-kit';

jest.setTimeout(120_000);

describe('POS-6 fiş şablonları ve yazdırma ayarları', () => {
  let w: ReceiptWorld;
  let otherBranchId: string;
  const api = () => w.kit.api(w.A);
  const T = (path = '') => `/pos/receipt-templates${path}`;

  beforeAll(async () => {
    w = await receiptWorld();
    otherBranchId = (await api().post('/branches').send({ businessId: w.A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
  });
  afterAll(async () => {
    await w?.app.close();
  });

  const document = (branchId: string, kind: 'BILL' | 'KITCHEN', data: unknown, stationId?: string) =>
    w.app.get(PrismaService).run({ accountId: w.A.accountId }, (tx) =>
      w.app.get(PosReceiptsService).document(tx, { accountId: w.A.accountId, businessId: w.A.businessId, branchId }, kind, data as never, { columns: 42, stationId }),
    );

  it('şema: Kardo blokları ve tasarımcı seçenekleri; liste boşken yerleşik varsayılan etkin', async () => {
    const s = (await api().get(T('/schema')).query({ kind: 'BILL' }).expect(200)).body;
    expect(s.blocks.map((b: any) => b.label)).toEqual(['Adisyon No Bandı', 'Logo', 'Başlık Alanları', 'Ürün Tablosu', 'Toplamlar', 'Ödemeler', 'KDV Tablosu', 'Not', 'QR Kod', 'Alt Metinler', 'İşletme Bilgileri']);
    expect(s.common.size).toMatchObject({ min: 12, max: 60 });
    expect(s.sample.ticketNumber).toBe(128);
    await api().get(T('/schema')).query({ kind: 'NOPE' }).expect(400);
    const list = (await api().get(T()).query({ businessId: w.A.businessId }).expect(200)).body;
    expect(list.kinds.map((k: any) => k.kind)).toEqual(['BILL', 'KITCHEN', 'VOID', 'MOVE', 'REPORT', 'LABEL']);
    expect(list.kinds.every((k: any) => k.builtinActive && !k.templates.length)).toBe(true);
    // Başka hesabın işletmesi.
    await api().get(T()).query({ businessId: w.B.businessId }).expect(404);
  });

  it('oluştur, kaydet (sürüm ve 409), sürümler, sürüme dön, varsayılana dön, kopyala', async () => {
    const a = (await api().post(T()).send({ businessId: w.A.businessId, kind: 'BILL', name: 'Ana adisyon' }).expect(201)).body;
    expect(a).toMatchObject({ kind: 'BILL', isActive: true, version: 1, branchId: null });
    expect(a.blocks).toHaveLength(11);
    const b = (await api().post(T()).send({ businessId: w.A.businessId, kind: 'BILL', name: 'İkinci', fromTemplateId: a.id }).expect(201)).body;
    expect(b.isActive).toBe(false);

    await api().put(T(`/${a.id}`)).send({ version: 1, blocks: [{ type: 'TOTALS' }, { type: 'TOTALS' }] }).expect(400);
    const blocks = a.blocks.map((x: any) => (x.type === 'FOOTER' ? { ...x, options: { ...x.options, lines: ['Afiyet olsun'] } } : x));
    const saved = (await api().put(T(`/${a.id}`)).send({ version: 1, name: 'Ana adisyon v2', blocks }).expect(200)).body;
    expect(saved.version).toBe(2);
    const stale = await api().put(T(`/${a.id}`)).send({ version: 1, name: 'Eski sekme' }).expect(409);
    expect(stale.body.code).toBe('POS_TEMPLATE_VERSION');
    expect(stale.body.template.version).toBe(2);

    const versions = (await api().get(T(`/${a.id}/versions`)).expect(200)).body;
    expect(versions.current).toBe(2);
    expect(versions.versions.map((v: any) => v.version)).toEqual([2, 1]);
    const restored = (await api().post(T(`/${a.id}/versions/1/restore`)).send({ version: 2 }).expect(200)).body;
    expect(restored).toMatchObject({ version: 3, name: 'Ana adisyon' });
    expect(restored.blocks.find((x: any) => x.type === 'FOOTER').options.lines).toEqual([]);
    await api().post(T(`/${a.id}/versions/9/restore`)).send({ version: 3 }).expect(404);

    await api().put(T(`/${a.id}`)).send({ version: 3, blocks: [{ type: 'LOGO', size: 50 }] }).expect(200);
    const reset = (await api().post(T(`/${a.id}/reset`)).send({ version: 4 }).expect(200)).body;
    expect(reset.version).toBe(5);
    expect(reset.blocks.find((x: any) => x.type === 'LOGO').size).toBe(26);
    expect(reset.blocks.filter((x: any) => x.enabled)).toHaveLength(10);

    const copy = (await api().post(T(`/${a.id}/copy`)).send({}).expect(201)).body;
    expect(copy).toMatchObject({ name: 'Ana adisyon (kopya)', isActive: false, version: 1 });
  });

  it('etkinleştir: tek etkin; tek etkin şablon silinemez; etkin olmayan silinir', async () => {
    const list = (await api().get(T()).query({ businessId: w.A.businessId }).expect(200)).body.kinds.find((k: any) => k.kind === 'BILL');
    expect(list.builtinActive).toBe(false);
    const active = list.templates.find((t: any) => t.isActive);
    const other = list.templates.find((t: any) => !t.isActive);
    expect(list.templates.filter((t: any) => t.isActive)).toHaveLength(1);
    const del = await api().delete(T(`/${active.id}`)).expect(409);
    expect(del.body.code).toBe('POS_TEMPLATE_LAST_ACTIVE');
    await api().post(T(`/${other.id}/activate`)).expect(200);
    const after = (await api().get(T()).query({ businessId: w.A.businessId }).expect(200)).body.kinds.find((k: any) => k.kind === 'BILL');
    expect(after.templates.filter((t: any) => t.isActive).map((t: any) => t.id)).toEqual([other.id]);
    await api().delete(T(`/${active.id}`)).expect(200);
    await api().get(T(`/${active.id}`)).expect(404);
  });

  it('şubeye özel etkin şablon işletmeninkini ezer; mutfakta istasyona özel şablon', async () => {
    const branchTpl = (await api()
      .post(T())
      .send({ businessId: w.A.businessId, kind: 'BILL', name: 'Kadıköy adisyonu', branchId: otherBranchId, blocks: [{ type: 'FOOTER', options: { lines: ['KADIKÖY ŞUBESİ'] } }] })
      .expect(201)).body;
    expect(branchTpl.isActive).toBe(true);
    const there = await document(otherBranchId, 'BILL', sampleBill());
    expect(there.templateId).toBe(branchTpl.id);
    expect(there.document.lines.some((l) => l.text === 'KADIKÖY ŞUBESİ')).toBe(true);
    const here = await document(w.A.branchId, 'BILL', sampleBill());
    expect(here.templateId).not.toBe(branchTpl.id);
    expect(here.templateId).not.toBeNull();

    // Mutfak: şablon yoksa yerleşik; istasyona özel şablon yalnız o istasyonda.
    const db = w.app.get(PrismaService);
    const station = await db.run({ accountId: w.A.accountId }, (tx) => tx.posStation.create({ data: { accountId: w.A.accountId, businessId: w.A.businessId, name: 'Bar', kind: 'BAR' } }));
    const builtin = await document(w.A.branchId, 'KITCHEN', sampleKitchen('ORDER'), station.id);
    expect(builtin).toMatchObject({ templateId: null, templateVersion: null });
    expect(builtin.document.beep).toBe(true);
    const barTpl = (await api().post(T()).send({ businessId: w.A.businessId, kind: 'KITCHEN', name: 'Bar fişi', stationIds: [station.id] }).expect(201)).body;
    expect(barTpl.isActive).toBe(true);
    expect((await document(w.A.branchId, 'KITCHEN', sampleKitchen('ORDER'), station.id)).templateId).toBe(barTpl.id);
    expect((await document(w.A.branchId, 'KITCHEN', sampleKitchen('ORDER'), randomUUID())).templateId).toBeNull();
    // KITCHEN türüyle gelen iptal verisi iptal şablonuyla basılır (bant "İPTAL").
    const v = await document(w.A.branchId, 'KITCHEN', sampleKitchen('VOID'), station.id);
    expect(v.templateId).toBeNull();
    expect(v.document.lines[0]).toMatchObject({ invert: true, text: expect.stringContaining('İPTAL') });
    await api().post(T()).send({ businessId: w.A.businessId, kind: 'BILL', stationIds: [station.id] }).expect(400);
  });

  it('şube bilgisi: sınırlar, https QR; fişe Wi-Fi, alt metin ve QR yansır', async () => {
    const url = `/pos/branch-info/${w.A.branchId}`;
    const empty = (await api().get(url).expect(200)).body;
    expect(empty).toMatchObject({ wifi: [], receiptFooter: null, qrUrl: null, limits: { wifi: 30, receiptFooter: 300 } });
    const tooMany = Array.from({ length: 31 }, (_, i) => ({ ssid: `Ag${i}` }));
    await api().put(url).send({ wifi: tooMany }).expect(400);
    await api().put(url).send({ receiptFooter: 'x'.repeat(301) }).expect(400);
    const http = await api().put(url).send({ qrUrl: 'http://ornek.example/a' }).expect(400);
    expect(http.body.code).toBe('POS_BRANCH_INFO_INVALID');
    const ok = (await api()
      .put(url)
      .send({ wifi: [{ ssid: 'Kafe-Misafir', password: 'kahve2026', label: 'Misafir' }], receiptFooter: 'Yine bekleriz', qrUrl: 'https://ornek.example/yorum' })
      .expect(200)).body;
    expect(ok.wifi).toEqual([{ ssid: 'Kafe-Misafir', password: 'kahve2026', label: 'Misafir' }]);
    await w.kit.api(w.B, w.B).get(url).expect(404);
  });

  it('ön izleme: örnek veriyle; son adisyon yoksa örneğe düşer; son adisyonla gerçek fiş', async () => {
    const sample = (await api().post(T('/preview')).send({ businessId: w.A.businessId, kind: 'KITCHEN', columns: 48 }).expect(200)).body;
    expect(sample).toMatchObject({ source: 'SAMPLE', columns: 48 });
    expect(sample.text).toContain('M A R Ş');
    const none = (await api().post(T('/preview')).send({ businessId: w.A.businessId, kind: 'BILL', source: 'LAST_TICKET', branchId: otherBranchId }).expect(200)).body;
    expect(none.source).toBe('SAMPLE');
    expect(none.fallback).toMatch(/henüz adisyon yok/);

    const term = await sellingTerminal(w);
    const t = await ticketWith(w, term.client, [{ item: 'Latte' }, { item: 'Latte' }, { item: 'Izgara köfte', note: 'Soğansız' }], true);
    const last = (await api().post(T('/preview')).send({ businessId: w.A.businessId, kind: 'BILL', source: 'LAST_TICKET', branchId: w.A.branchId, columns: 42 }).expect(200)).body;
    expect(last).toMatchObject({ source: 'LAST_TICKET', ticketId: t.id, fallback: null });
    expect(last.text).toContain('Latte');
    expect(last.text).toContain(`Adisyon: #${t.number}`);
    expect(last.text).toContain('Soğansız');
    expect(last.text).toContain('WiFi: Misafir Kafe-Misafir / Şifre:');
    expect(last.text).toContain('kahve2026');
    expect(last.text).toContain('Yine bekleriz');
    expect(last.text).toContain('[QR] https://ornek.example/yorum');
    expect(last.text).toContain('Fişli Kafe');
    expect(last.text).toMatch(/KDV %\s+Matrah/);
    expect(last.text).toContain('%20');
    expect(last.text).toContain('Para üstü');
    // Kaydedilmemiş bloklarla; mutfak fişi son adisyonla (fiyatsız).
    const kitchen = (await api().post(T('/preview')).send({ businessId: w.A.businessId, kind: 'KITCHEN', source: 'LAST_TICKET', branchId: w.A.branchId, blocks: [{ type: 'ITEMS', size: 20 }] }).expect(200)).body;
    expect(kitchen.source).toBe('LAST_TICKET');
    expect(kitchen.text).toContain('2 x Latte');
    expect(kitchen.text).not.toMatch(/\d,\d\d/);
    const report = (await api().post(T('/preview')).send({ businessId: w.A.businessId, kind: 'REPORT', source: 'LAST_TICKET' }).expect(200)).body;
    expect(report.source).toBe('SAMPLE');
    // billData: hizmet sözleşmesi.
    const read = () => w.app.get(PrismaService).run({ accountId: w.A.accountId }, (tx) => w.app.get(PosReceiptsService).billData(tx, { accountId: w.A.accountId, businessId: w.A.businessId, branchId: w.A.branchId }, t.id, 'RECEIPT'));
    const bill = await read();
    expect(bill).toMatchObject({ kind: 'RECEIPT', ticketNumber: t.number, total: t.total, paidTotal: t.total, wifi: [{ ssid: 'Kafe-Misafir' }], footer: 'Yine bekleriz' });
    expect(bill.lines.map((l) => [l.name, l.quantity])).toEqual([
      ['Latte', 2],
      ['Izgara köfte', 1],
    ]);
    expect(bill.taxes.reduce((a, x) => a + x.base + x.tax, 0)).toBe(t.total);
    // İşletmenin birimi eskiden değişmişse kapanış fişi satıldığı birimde basılır.
    expect(bill.currency).toBe('TRY');
    await eskiBirimDegisimi(w.A.businessId, 'EUR');
    try { expect((await read()).currency).toBe('TRY'); } finally { await eskiBirimDegisimi(w.A.businessId, 'TRY'); }
  });

  it('yazdırma ayarları: varsayılanlar, anahtar ↔ kural, numaratör uyarısı, işlem geçmişi', async () => {
    const P = '/pos/print-settings';
    const g = (await api().get(P).query({ businessId: w.A.businessId }).expect(200)).body;
    expect(g).toMatchObject({ rulesCustom: false, values: { printOnOrder: true, quickSaleKitchen: true, labelSize: 'A4' }, stored: {} });
    expect(g.kardoKeys).toHaveLength(9);
    expect(g.presets.map((p: any) => p.key)).toEqual(['CAFE', 'RESTAURANT', 'DELIVERY_KITCHEN']);
    await api().put(P).send({ businessId: w.A.businessId, values: { nope: true } }).expect(400);
    await api().put(P).send({ businessId: w.A.businessId, values: { billCopies: 0 } }).expect(400);

    const off = (await api().put(P).send({ businessId: w.A.businessId, values: { printOnOrder: false, quickSaleKitchen: false } }).expect(200)).body;
    expect(off.values).toMatchObject({ printOnOrder: false, quickSaleKitchen: false });
    expect(off.stored).toEqual({ printOnOrder: false, quickSaleKitchen: false });
    expect(off.rules.find((r: any) => r.event === 'ORDER').enabled).toBe(false);
    expect(off.warnings).toEqual([expect.objectContaining({ code: 'POS_ORDER_BOARD_AFFECTED' })]);
    const svc = await w.app.get(PrismaService).run({ accountId: w.A.accountId }, (tx) => w.app.get(PosReceiptsService).printSettings(tx, w.A.businessId));
    expect(svc.values.printOnOrder).toBe(false);
    expect(svc.rules.find((r) => r.event === 'ORDER')!.enabled).toBe(false);

    // Elle tablo: anahtarlar tablodan hesaplanır; anahtar değişince saklı tablo da güncellenir.
    const custom = (await api()
      .put(P)
      .send({ businessId: w.A.businessId, rules: [{ event: 'ORDER', target: 'STATIONS' }, { event: 'VOID', target: 'STATIONS', copies: 2 }, { event: 'BILL', target: 'BILL_PRINTER' }] })
      .expect(200)).body;
    expect(custom).toMatchObject({ rulesCustom: true, values: { printOnOrder: true, printOnVoid: true, printOnTableMove: false, quickSaleKitchen: true } });
    const synced = (await api().put(P).send({ businessId: w.A.businessId, values: { printOnVoid: false } }).expect(200)).body;
    expect(synced.rules.find((r: any) => r.event === 'VOID')).toMatchObject({ enabled: false, copies: 2 });
    await api().put(P).send({ businessId: w.A.businessId, rules: [{ event: 'VOID', target: 'PRINTER', printerId: randomUUID() }] }).expect(400);
    const back = (await api().put(P).send({ businessId: w.A.businessId, rules: null, values: { printOnOrder: null, quickSaleKitchen: null, printOnVoid: null, printOnTableMove: null, printOnMerge: null, printOnCloseQuick: null, printOnCloseTable: null, printOnDeliveryConfirm: null, printOnTakeaway: null, printOnNewCover: null } }).expect(200)).body;
    expect(back).toMatchObject({ rulesCustom: false, stored: {} });

    const logs = (await api().get('/account/audit-logs').query({ action: 'pos.settings_updated', limit: 50 }).expect(200)).body.items;
    expect(logs.some((l: any) => l.entityType === 'PosPrintSettings')).toBe(true);
    expect(logs.some((l: any) => l.entityType === 'PosReceiptTemplate')).toBe(true);
    await w.kit.api(w.B, w.B).get(P).query({ businessId: w.A.businessId }).expect(404);
  });

  it('hazır setler ve "bu kural şu fişleri basar" ön izlemesi', async () => {
    const P = '/pos/print-settings';
    const rest = (await api().post(`${P}/preset`).send({ businessId: w.A.businessId, preset: 'RESTAURANT' }).expect(200)).body;
    expect(rest).toMatchObject({ preset: 'RESTAURANT', values: { coursesEnabled: true, printOnCloseTable: true, quickSaleKitchen: false }, rulesCustom: false });
    await api().post(`${P}/preset`).send({ businessId: w.A.businessId, preset: 'BAR' }).expect(400);

    const db = w.app.get(PrismaService);
    await db.run({ accountId: w.A.accountId }, async (tx) => {
      const hot = await tx.posStation.create({ data: { accountId: w.A.accountId, businessId: w.A.businessId, name: 'Sıcak', kind: 'HOT' } });
      await tx.posPrinter.create({ data: { accountId: w.A.accountId, businessId: w.A.businessId, branchId: w.A.branchId, name: 'Mutfak yazıcısı', stationId: hot.id, copies: 1 } });
      await tx.posPrinter.create({ data: { accountId: w.A.accountId, businessId: w.A.businessId, branchId: w.A.branchId, name: 'Mutfak ekranı', kind: 'KDS', connection: 'NONE', stationId: hot.id } });
      await tx.posPrinter.create({ data: { accountId: w.A.accountId, businessId: w.A.businessId, branchId: w.A.branchId, name: 'Kasa yazıcısı', isDefault: true } });
    });
    const order = (await api().post(`${P}/preview-rule`).send({ businessId: w.A.businessId, branchId: w.A.branchId, event: 'ORDER', channel: 'DINE_IN' }).expect(200)).body;
    expect(order.slips).toHaveLength(1);
    expect(order.slips[0]).toMatchObject({ receipt: 'KITCHEN', target: 'STATIONS' });
    expect(order.slips[0].printers.map((p: any) => [p.name, p.copies, p.screen])).toEqual([
      ['Mutfak ekranı', 0, true],
      ['Mutfak yazıcısı', 1, false],
    ]);
    expect(order.summary).toContain('Mutfak fişi → Mutfak ekranı (ekran), Mutfak yazıcısı ×1');
    const quick = (await api().post(`${P}/preview-rule`).send({ businessId: w.A.businessId, branchId: w.A.branchId, event: 'ORDER', channel: 'QUICK' }).expect(200)).body;
    expect(quick.slips).toEqual([]);
    expect(quick.summary).toContain('hiçbir fiş basılmaz');
    await api().put(P).send({ businessId: w.A.businessId, values: { billCopies: 2, customerCopy: true } }).expect(200);
    const close = (await api().post(`${P}/preview-rule`).send({ businessId: w.A.businessId, branchId: w.A.branchId, event: 'CLOSE_TABLE', channel: 'DINE_IN' }).expect(200)).body;
    expect(close.slips[0]).toMatchObject({ receipt: 'BILL', copies: 3, printers: [{ name: 'Kasa yazıcısı', copies: 3 }] });
    expect(close.totalCopies).toBe(3);
    await api().post(`${P}/preview-rule`).send({ businessId: w.A.businessId, branchId: w.B.branchId, event: 'ORDER', channel: 'DINE_IN' }).expect(400);
  });

  it('işletmeye yüklenen logo örnek fişte ve son adisyonda basılabilir veri üretir', async () => {
    const businessId = w.A.businessId;
    const png = await sharp({ create: { width: 60, height: 20, channels: 3, background: 'black' } }).png().toBuffer();
    await api().post(`/businesses/${businessId}/logo`).attach('file', png, 'mark.png').expect(200);
    await api().put('/pos/print-settings').send({ businessId, values: { logoOnReceipt: true } }).expect(200);
    for (const source of ['SAMPLE', 'LAST_TICKET']) {
      const { body } = await api().post(T('/preview')).send({
        businessId, kind: 'BILL', branchId: w.A.branchId, source, blocks: [{ type: 'LOGO' }],
      }).expect(200);
      expect(body.logoPreview).toMatch(/^data:image\/png;base64,/);
      expect(body.document.lines[0]).toMatchObject({ kind: 'image', raster: { bits: expect.any(String) } });
    }
    await api().delete(`/businesses/${businessId}/logo`).expect(200);
  });
});
