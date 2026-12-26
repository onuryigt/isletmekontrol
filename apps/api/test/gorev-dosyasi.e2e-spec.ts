/** Göreve PDF ve görsel dosyası; tür içerikten doğrulanır, zararlı ya da sahte dosya reddedilir (bildirim-mobil-32). */
import PDFDocument from 'pdfkit';
import { deflateSync } from 'node:zlib';

import { Kisi, merkezKit, MerkezKit } from './merkez-kit';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function pdf(metin: string): Promise<Buffer> {
  return new Promise((ok) => {
    const doc = new PDFDocument();
    const parca: Buffer[] = [];
    doc.on('data', (b: Buffer) => parca.push(b));
    doc.on('end', () => ok(Buffer.concat(parca)));
    doc.text(metin);
    doc.end();
  });
}
/** Verilen nesnelerle en küçük PDF. */
const ham = (...nesne: (string | Buffer)[]) =>
  Buffer.concat([Buffer.from('%PDF-1.7\n'), ...nesne.map((n) => (typeof n === 'string' ? Buffer.from(n, 'latin1') : n)), Buffer.from('\ntrailer <</Root 1 0 R>>\n%%EOF\n')]);
const gizli = (icerik: string) => {
  const d = deflateSync(Buffer.from(icerik, 'latin1'));
  return Buffer.concat([Buffer.from(`5 0 obj <</Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length ${d.length}>>\nstream\n`), d, Buffer.from('\nendstream endobj\n')]);
};

describe('görev dosyası', () => {
  let k: MerkezKit;
  let ali: Kisi;
  let veli: Kisi;
  let mudur: Kisi;
  let mudur2: Kisi;
  let iyi: Buffer;

  const ac = async (ekstra: object = {}) => (await k.api(k.A).post('/tasks').send({ branchId: k.A.branchId, title: 'Bakım formu', ...ekstra }).expect(201)).body.id as string;
  const ekle = (p: { token: string }, id: string, veri: Buffer, ad = 'form.pdf', tur = 'application/pdf') => k.api(p).post(`/tasks/${id}/files`).attach('file', veri, { filename: ad, contentType: tur });

  beforeAll(async () => {
    k = await merkezKit('Dosya Kafe');
    ali = await k.davet('Personel', 'Ali Dosya', [{ branchId: k.A.branchId }]);
    veli = await k.davet('Personel', 'Veli Dosya', [{ branchId: k.A.branchId }]);
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    mudur2 = await k.davet('Şube Müdürü', 'Müdür Kadıköy', [{ branchId: k.sube2 }]);
    iyi = await pdf('Klima bakım formu');
  });
  afterAll(() => k.kapat());

  it('PDF eklenir, listelenir, güvenli başlıklarla indirilir ve kaldırılır', async () => {
    const id = await ac();
    const g = (await ekle(ali, id, iyi, '../Klima  bakımı ğüş.PDF').expect(201)).body;
    expect(g.files).toEqual([expect.objectContaining({ name: 'Klima bakımı ğüş.pdf', mimeType: 'application/pdf', sizeBytes: iyi.length, uploadedByName: 'Ali Dosya', canRemove: true })]);
    const f = g.files[0].id;
    const r = await k.api(mudur).get(`/tasks/${id}/files/${f}`).buffer(true).parse((res, cb) => {
      const p: Buffer[] = [];
      res.on('data', (b) => p.push(b));
      res.on('end', () => cb(null, Buffer.concat(p)));
    }).expect(200);
    expect((r.body as Buffer).equals(iyi)).toBe(true);
    expect(r.headers).toMatchObject({ 'content-type': 'application/pdf', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store', 'content-security-policy': "default-src 'none'; sandbox" });
    expect(r.headers['content-disposition']).toContain(encodeURIComponent('Klima bakımı ğüş.pdf'));
    // Başkasının dosyasını personel kaldıramaz, yönetici kaldırır.
    await k.api(veli).delete(`/tasks/${id}/files/${f}`).expect(403);
    expect((await k.api(mudur).delete(`/tasks/${id}/files/${f}`).expect(200)).body.files).toEqual([]);
    await k.api(ali).get(`/tasks/${id}/files/${f}`).expect(404);
  });

  it('görsel dosya da eklenir; uzantı içerikten gelir', async () => {
    const id = await ac();
    expect((await ekle(ali, id, PNG, 'rapor.pdf').expect(201)).body.files[0]).toMatchObject({ name: 'rapor.png', mimeType: 'image/png' });
  });

  it('sahte tür reddedilir', async () => {
    const id = await ac();
    const sahte = [Buffer.from('<html><script>alert(1)</script></html>'), Buffer.from('MZ\x90\x00calistir', 'latin1'), Buffer.from('%PDF-1.7\nboş'), Buffer.concat([Buffer.from('GIF89a'), iyi]), Buffer.from('%PDF-')];
    for (const veri of sahte) expect((await ekle(ali, id, veri).expect(400)).body.code).toBe('FILE_TYPE');
    await k.api(ali).post(`/tasks/${id}/files`).expect(400);
    expect((await k.api(ali).get(`/tasks/${id}`).expect(200)).body.files).toEqual([]);
  });

  it('betik, program çalıştırma, gömülü dosya ve parola taşıyan PDF reddedilir', async () => {
    const id = await ac();
    const katalog = '1 0 obj <</Type /Catalog /OpenAction 2 0 R>> endobj\n';
    const zararli = [
      ham(katalog, '2 0 obj <</S /JavaScript /JS (app.alert(1))>> endobj'),
      ham(katalog, '2 0 obj <</S /J#61va#53cript /JS (x)>> endobj'),
      ham(katalog, '2 0 obj <</S /Launch /F (cmd.exe)>> endobj'),
      ham(katalog, '2 0 obj <</Type /EmbeddedFile>> endobj'),
      ham(katalog, '2 0 obj <</Subtype /RichMedia>> endobj'),
      ham(katalog, gizli('2 0 <</S /JavaScript /JS (x)>>')),
      ham(katalog, '5 0 obj <</Type /ObjStm /Filter /ASCIIHexDecode>>\nstream\n00\nendstream endobj'),
      ham(katalog, '5 0 obj <</Type /ObjStm /Filter /FlateDecode>>\nstream\nbozuk\nendstream endobj'),
      ham(katalog, '9 0 obj <</Filter /Standard>> endobj trailer <</Encrypt 9 0 R>>'),
    ];
    for (const veri of zararli) expect((await ekle(ali, id, veri).expect(400)).body.code).toBe('FILE_UNSAFE');
    // Sıkıştırılmış nesne akışı zararsızsa kabul edilir.
    await ekle(ali, id, ham(katalog, gizli('2 0 <</S /GoTo>>'))).expect(201);
  });

  it('en çok 5 dosya; son yer için yarışta sınır aşılmaz; 10 MB üstü reddedilir', async () => {
    const id = await ac();
    for (let i = 0; i < 4; i++) await ekle(ali, id, iyi).expect(201);
    const yaris = await Promise.all([ekle(ali, id, iyi), ekle(ali, id, iyi)]);
    expect(yaris.map((r) => r.status).sort()).toEqual([201, 400]);
    expect((await k.api(ali).get(`/tasks/${id}`).expect(200)).body.files).toHaveLength(5);
    expect((await ekle(ali, await ac(), Buffer.alloc(10 * 1024 * 1024 + 1)).expect(413)).body.code).toBe('FILE_TOO_LARGE');
  });

  it('yetki: başka kişiye atanmış görev, başka şube ve başka hesap', async () => {
    const id = await ac({ assigneeId: ali.membershipId });
    const f = (await ekle(ali, id, iyi).expect(201)).body.files[0].id;
    await ekle(veli, id, iyi).expect(404);
    await ekle(mudur2, id, iyi).expect(404);
    await k.api(veli).get(`/tasks/${id}/files/${f}`).expect(404);
    await k.api(mudur2).get(`/tasks/${id}/files/${f}`).expect(404);
    await k.api(k.B, k.B).get(`/tasks/${id}/files/${f}`).expect(404);
    await k.api(k.B, k.B).delete(`/tasks/${id}/files/${f}`).expect(404);
    // Başka görevin dosyası bu görev üstünden okunmaz.
    await k.api(k.A).get(`/tasks/${await ac()}/files/${f}`).expect(404);
  });

  it('kapanan ve onay bekleyen görevin dosyası değişmez; merkezin dosyasını şube müdürü kaldıramaz', async () => {
    const id = await ac({ approvalRequired: true });
    const merkezin = (await ekle(k.A, id, iyi, 'talimat.pdf').expect(201)).body.files[0].id;
    await k.api(mudur).delete(`/tasks/${id}/files/${merkezin}`).expect(403);
    const f = (await ekle(ali, id, iyi).expect(201)).body.files[1].id;
    await k.api(ali).post(`/tasks/${id}/complete`).send({ done: true }).expect(201);
    expect((await ekle(ali, id, iyi).expect(409)).body.code).toBe('TASK_AWAITING_APPROVAL');
    await k.api(ali).delete(`/tasks/${id}/files/${f}`).expect(409);
    const y = await k.davet('İşletme Yöneticisi', 'Yeliz Yönetici', [{ businessId: k.A.businessId }]);
    await k.api(y).post(`/tasks/${id}/approve`).expect(200);
    await ekle(ali, id, iyi).expect(400);
    await k.api(k.A).delete(`/tasks/${id}/files/${f}`).expect(400);
  });

  it('günün görevleri yetenek bayrağını ve sınırları verir', async () => {
    expect((await k.api(ali).get('/tasks/day').expect(200)).body.files).toEqual({ max: 5, maxBytes: 10 * 1024 * 1024, types: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] });
  });
});
