import { deflateSync } from 'node:zlib';
import PDFDocument from 'pdfkit';
import sharp from 'sharp';

import { manyScans } from '../../test/cok-taramali-jpeg';
import { approvalStatus, cleanAnswer, FILE_QUESTION_PROMPT, maxPrice, normalizeQuestion, offReason, questionInput, requestHash } from './file-question';
import { HttpRequest, HttpResponse, OwnKeyClient, OwnKeyProvider } from './own-key/providers';
import { AiModel, FakeAiProvider, NoAiProvider, PlatformAiProvider, platformConfigFromEnv } from './provider';
import { jpegScans, pdfPageCount, prepareFile, preparePhoto } from './question-file';

const model = (key: string, creditMultiplier: number): AiModel => ({ key, label: key, provider: 'x', providerLabel: 'x', speed: 2, creditMultiplier, recommended: true, description: '' });
const KEY = 'sk-ant-api03-PLATFORMTESTANAHTARI9876';
const err = async (work: () => unknown) => {
  try {
    await work();
  } catch (e: any) {
    return e.getResponse?.() ?? e;
  }
  throw new Error('hata bekleniyordu');
};

describe('dosyaya soru: azami tutar', () => {
  const prompt = Buffer.byteLength(FILE_QUESTION_PROMPT, 'utf8');
  const expected = (file: number, question: string, m: number) => Math.max(1, Math.ceil(Math.ceil((file + prompt + Buffer.byteLength(question, 'utf8') + 3 * 2048) / 400) * m));

  it.each([0.5, 1, 3])('çarpan %s: fotoğraf ve PDF, kısa ve uzun, çok baytlı soru', (m) => {
    for (const q of ['Ne?', 'ş'.repeat(2000), '€'.repeat(2000)]) {
      const photo = maxPrice('claude', model('claude-opus-5-5', m), 'image/jpeg', q);
      const pdf = maxPrice('claude', model('claude-opus-5-5', m), 'application/pdf', q);
      expect(photo.credits).toBe(expected(4_000, q, m));
      expect(pdf.credits).toBe(expected(40_000, q, m));
      expect(photo.inputMax).toBe(4_000 + prompt + Buffer.byteLength(q, 'utf8'));
    }
  });

  it('fiyattaki çıktı sınırı, dört sağlayıcıda da istekte gönderilen sınırdır', async () => {
    const cases: [OwnKeyProvider, string, (b: any) => number][] = [
      ['claude', 'claude-opus-5-5', (b) => b.max_tokens],
      ['openai', 'gpt-5', (b) => b.max_output_tokens],
      ['xai', 'grok-4.6', (b) => b.max_tokens],
      ['gemini', 'gemini-3.1-pro-preview', (b) => b.generationConfig.maxOutputTokens],
    ];
    for (const [provider, key, limit] of cases) {
      const calls: HttpRequest[] = [];
      const c = new OwnKeyClient(provider, 'k', key, async (r) => (calls.push(r), { status: 500, json: null }));
      await expect(c.askDocument({ ...questionInput(key, 'Soru'), mimeType: 'image/jpeg', bytes: Buffer.from('x') })).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
      expect(limit(calls[0]!.body)).toBe(maxPrice(provider, model(key, 1), 'image/jpeg', 'Soru').outputMax);
    }
  });
});

describe('dosyaya soru: metin, özet ve durum', () => {
  it('satır sonları tekleşir; boş, uzun ve geçersiz karakterli metin reddedilir', async () => {
    expect(normalizeQuestion(' a\r\nb\rc\n ')).toBe('a\nb\nc');
    expect(normalizeQuestion('😀'.repeat(2000))).toHaveLength(4000);
    for (const bad of ['', ' \r\n ', 'x'.repeat(2001), 'a\0b', 'a\ud800b', '\udc00']) expect((await err(() => normalizeQuestion(bad))).statusCode).toBe(400);
    expect(cleanAnswer('a\0b\ud800c 😀')).toBe('abc 😀');
  });

  it('özet her alana bağlıdır; konuşma kimliğinin harf büyüklüğü fark etmez', () => {
    const o = { sha256: 'a'.repeat(64), size: 5, mimeType: 'image/png', text: 'Soru', conversationId: null as string | null };
    const h = requestHash(o);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    for (const other of [{ sha256: 'b'.repeat(64) }, { size: 6 }, { mimeType: 'image/jpeg' }, { text: 'Soru?' }, { conversationId: 'abc' }]) expect(requestHash({ ...o, ...other })).not.toBe(h);
    expect(requestHash({ ...o, conversationId: 'ABC' })).toBe(requestHash({ ...o, conversationId: 'abc' }));
  });

  it('satır durumundan onay durumu', () => {
    const now = new Date('2027-01-01T10:00:00Z');
    const at = (s: number) => new Date(now.getTime() + s * 1000);
    const of = (state: string, s: number) => approvalStatus({ state, expires_at: at(s) }, now);
    expect([of('quoted', 1), of('quoted', 0), of('reserved', 1), of('reserved', 0), of('released', 9), of('charged', -9)]).toEqual(['QUOTED', 'EXPIRED', 'RUNNING', 'FAILED', 'FAILED', 'DONE']);
  });

  it('kapalı olma nedeni sırayla denenir', () => {
    const on = { assistantEnabled: true, documentEnabled: true };
    const provider = new FakeAiProvider();
    const none = new NoAiProvider();
    expect(offReason({ settings: on, ownKey: false, provider })).toBeNull();
    expect(offReason({ settings: on, ownKey: false, provider: none })).toBe('NO_PROVIDER');
    expect(offReason({ settings: on, ownKey: true, provider: none })).toBe('OWN_KEY');
    expect(offReason({ settings: { ...on, documentEnabled: false }, ownKey: true, provider: none })).toBe('DOCUMENT_OFF');
    expect(offReason({ settings: { assistantEnabled: false, documentEnabled: false }, ownKey: true, provider: none })).toBe('ASSISTANT_OFF');
    expect(offReason({ accountReadOnly: true, settings: { ...on, assistantEnabled: false }, ownKey: true, provider: none })).toBe('ACCOUNT_READ_ONLY');
    expect(offReason({ supportView: true, accountReadOnly: true, settings: on, ownKey: true, provider: none })).toBe('SUPPORT_VIEW');
  });
});

describe('dosyaya soru: fotoğraf', () => {
  const solid = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#808080' } });

  it('küçültür, döndürür, EXIF siler; saydam zemin beyaz olur', async () => {
    const jpg = await solid(3000, 1000).withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'GIZLI-EXIF' } } }).jpeg().toBuffer();
    expect(jpg.includes('GIZLI-EXIF')).toBe(true);
    const out = await preparePhoto(jpg);
    const m = await sharp(out).metadata();
    expect([m.format, m.width, m.height, m.exif]).toEqual(['jpeg', 523, 1568, undefined]);
    const clear = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const { data } = await sharp(await preparePhoto(clear)).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(250);
    // Küçük fotoğraf büyütülmez.
    expect((await sharp(await preparePhoto(await solid(100, 50).png().toBuffer())).metadata()).width).toBe(100);
  });

  it('çok büyük, çok küçük ve bozuk fotoğraf', async () => {
    const big = await sharp({ create: { width: 10_000, height: 5_001, channels: 3, background: 'white' } }).png({ compressionLevel: 9 }).toBuffer();
    expect(await err(() => preparePhoto(big))).toMatchObject({ code: 'AI_FILE_LIMIT', limit: 'IMAGE_PIXELS', max: 50_000_000, min: null, actual: 50_010_000 });
    expect(await err(async () => preparePhoto(await solid(31, 500).png().toBuffer()))).toMatchObject({ code: 'AI_FILE_LIMIT', limit: 'IMAGE_SIDE', max: null, min: 32, actual: 31 });
    const ok = await solid(300, 300).jpeg().toBuffer();
    expect(await err(() => preparePhoto(ok.subarray(0, ok.length / 2)))).toMatchObject({ code: 'AI_FILE_UNREADABLE' });
    expect(await err(() => preparePhoto(Buffer.from('fotoğraf değil')))).toMatchObject({ code: 'AI_FILE_UNREADABLE' });
  });

  it('en çok 100 taramalı JPEG açılır; fazlası çözülmeden reddedilir', async () => {
    const heavy = manyScans(7064, 1000);
    expect(heavy.length).toBeLessThan(200_000);
    const cpu = process.cpuUsage();
    expect(await err(() => preparePhoto(heavy))).toMatchObject({ statusCode: 422, code: 'AI_FILE_UNREADABLE' });
    expect(process.cpuUsage(cpu).user / 1000).toBeLessThan(300);
    expect((await sharp(await preparePhoto(manyScans(800, 99))).metadata()).format).toBe('jpeg');
    expect(await err(() => preparePhoto(manyScans(800, 100)))).toMatchObject({ code: 'AI_FILE_UNREADABLE' });
    const phone = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 120, sigma: 40 } } }).jpeg({ progressive: true }).toBuffer();
    expect((await sharp(await preparePhoto(phone)).metadata()).width).toBe(900);
  });

  it('tarama sayımı: küçük resim ve dosya sonrası veri sayılmaz, bozuk işaretle gizlenen tarama sayılır', () => {
    const scan = [0xff, 0xda, 0, 8, 1, 1, 0, 0, 0, 0, 0x12, 0xff, 0x00, 0xda, 0xff, 0xd0, 0x34];
    const file = (...parts: number[][]) => Buffer.from([0xff, 0xd8, ...parts.flat(), 0xff, 0xd9, ...scan, ...scan]);
    expect(jpegScans(file(scan))).toBe(1);
    expect(jpegScans(file([0xff, 0xe1, 0, 2 + scan.length, ...scan], [0xff, 0xff, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0, 0]))).toBe(1);
    // Çözücü 0xC0'dan küçük işaretin uzunluğunu okumaz; sayım da atlamaz.
    expect(jpegScans(file(scan, [0xff, 0x02, 0xff, 0xff], scan, scan))).toBe(3);
    expect(jpegScans(Buffer.from([0xff, 0xd8, ...scan, 0xff]))).toBe(1);
    expect(jpegScans(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe(0);
    for (const unit of [[0xff], [0xff, 0x00], [0xff, 0xda], [0xff, 0xe0, 0, 2], scan]) {
      const cpu = process.cpuUsage();
      jpegScans(Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(8 * 1024 * 1024, Buffer.from(unit))]));
      expect({ unit, slow: process.cpuUsage(cpu).user / 1000 > 1_000 }).toEqual({ unit, slow: false });
    }
  });

  it('aynı anda en çok iki fotoğraf çözülür; bozuk dosya sırayı tıkamaz', async () => {
    const big = manyScans(4000, 60);
    let most = 0;
    const watch = setInterval(() => { const c = sharp.counters(); most = Math.max(most, c.queue + c.process); }, 1);
    try {
      const bad = big.subarray(0, 300);
      const all = await Promise.allSettled([bad, big, bad, big, big, bad, big, big, big].map((b) => preparePhoto(b)));
      expect(all.map((r) => r.status[0]).join('')).toBe('rfrffrfff');
    } finally {
      clearInterval(watch);
    }
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(2);
  });
});

describe('dosyaya soru: PDF sayfa sayısı', () => {
  const made = (pages: number): Promise<Buffer> =>
    new Promise((resolve) => {
      const doc = new PDFDocument({ autoFirstPage: false });
      const parts: Buffer[] = [];
      doc.on('data', (d: Buffer) => parts.push(d));
      doc.on('end', () => resolve(Buffer.concat(parts)));
      for (let i = 0; i < pages; i++) doc.addPage().text(`endobj stream /Type /Page ${i}`);
      doc.end();
    });
  const plain = (...objects: string[]) => Buffer.from(`%PDF-1.7\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('')}trailer\n<< /Root 1 0 R >>\n%%EOF`, 'latin1');
  /** Nesneleri sıkıştırılmış akışta tutan PDF. */
  const packed = (objects: string[], extra = '', data?: Buffer) => {
    let at = 0;
    const heads = objects.map((o, i) => { const h = `${i + 10} ${at}`; at += o.length + 1; return h; }).join(' ') + ' ';
    const body = deflateSync(data ?? Buffer.from(heads + objects.join(' '), 'latin1'));
    return Buffer.concat([Buffer.from(`%PDF-1.7\n5 0 obj\n<< /Type /ObjStm /N ${objects.length} /First ${heads.length} /Filter /FlateDecode ${extra}/Length ${body.length} >>\nstream\n`), body, Buffer.from('\nendstream\nendobj\n%%EOF')]);
  };
  const page = '<< /Type /Page /Parent 1 0 R >>';

  it('gerçek dosya: 1, 5 ve 6 sayfa', async () => {
    expect([pdfPageCount(await made(1)), pdfPageCount(await made(5)), pdfPageCount(await made(6))]).toEqual([1, 5, 6]);
    expect((await prepareFile('application/pdf', await made(5))).mimeType).toBe('application/pdf');
    expect(await err(async () => prepareFile('application/pdf', await made(6)))).toMatchObject({ code: 'AI_FILE_LIMIT', limit: 'PDF_PAGES', max: 5, min: null, actual: 6 });
  });

  it('sıkıştırılmış nesne akışındaki sayfalar da sayılır', () => {
    expect(pdfPageCount(packed(['<< /Type /Pages /Count 2 >>', page, page]))).toBe(2);
    expect(pdfPageCount(packed([page, '<< /Type/Page>>', page], '/DecodeParms << /Predictor 1 >> '))).toBe(3);
  });

  it('yalan sayfa sayısı: büyük olan alınır; onaltılık kaçışlı ad da tanınır', () => {
    expect(pdfPageCount(plain('<< /Type /Pages /Count 1 >>', page, page, page))).toBe(3);
    expect(pdfPageCount(plain('<< /Type /Pages /Count 40 >>', page))).toBe(40);
    expect(pdfPageCount(plain('<< /Type /Pages /Count 1 >>', page, '<< /Type /P#61ge >>'))).toBe(2);
    // Yer imi ağacının sayısı ve etiketler sayfa değildir.
    expect(pdfPageCount(plain('<< /Type /Pages /Count 1 >>', page, '<< /Type /Outlines /Count 90 >>', '<< /Type /PageLabel >>'))).toBe(1);
  });

  it('şifreli, bozuk, sayfasız ve açılınca çok büyüyen dosya okunmaz', async () => {
    const bad = [
      Buffer.from('%PDF-1.7\nbozuk'),
      plain('<< /Type /Pages /Count 3 >>'),
      Buffer.from(`%PDF-1.7\n1 0 obj\n${page}\nendobj\ntrailer\n<< /Encrypt 9 0 R >>`),
      Buffer.from(`%PDF-1.7\n1 0 obj\n${page}\n`),
      packed([page], '/DecodeParms << /Predictor 12 >> '),
      packed([page], '', Buffer.alloc(21 * 1024 * 1024, 32)),
      Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /ObjStm /N 1 /First 5 /Filter /LZWDecode /Length 3 >>\nstream\nabc\nendstream\nendobj'),
    ];
    for (const b of bad) expect(await err(() => pdfPageCount(b))).toMatchObject({ code: 'AI_FILE_UNREADABLE' });
  });

  /** Başlığı elle yazılmış nesne akışı. */
  const stream = (heads: [number, number][], body: string, n = heads.length, padding = 1) => {
    const head = heads.map((h) => h.join(' ')).join(' ') + ' '.repeat(padding);
    const data = deflateSync(Buffer.from(head + body, 'latin1'));
    return Buffer.concat([Buffer.from(`5 0 obj\n<< /Type /ObjStm /N ${n} /First ${head.length} /Filter /FlateDecode /Length ${data.length} >>\nstream\n`), data, Buffer.from('\nendstream\nendobj\n')]);
  };
  const cpuMs = async (work: () => unknown) => {
    const cpu = process.cpuUsage();
    const result = await err(work);
    return { ms: process.cpuUsage(cpu).user / 1000, result };
  };

  it('nesne akışında yerler artan ve veri içinde olmalıdır; aynı veri yeniden okutulamaz', async () => {
    const size = 15 * 1024 * 1024;
    const alternating = stream(Array.from({ length: 400 }, (_, i): [number, number] => [10 + i, i % 2 ? size : 0]), page + ' '.repeat(size));
    expect(alternating.length).toBeLessThan(20_000);
    const { ms, result } = await cpuMs(() => pdfPageCount(alternating));
    expect(result).toMatchObject({ code: 'AI_FILE_UNREADABLE' });
    expect(ms).toBeLessThan(1_500);
    const two = `${page} ${page}`;
    expect(pdfPageCount(stream([[10, 0], [11, page.length + 1]], two))).toBe(2);
    for (const heads of [[[10, 0], [11, 0]], [[10, 5], [11, 0]], [[10, 0], [11, two.length]], [[10, -3], [11, 5]]] as [number, number][][]) {
      expect(await err(() => pdfPageCount(stream(heads, two)))).toMatchObject({ code: 'AI_FILE_UNREADABLE' });
    }
  });

  it('nesne akışındaki nesne sayısı ve başlık boyu sınırlıdır; çok sayıda küçük nesne hızlı biter', async () => {
    const tiny = (n: number) => stream(Array.from({ length: n }, (_, i): [number, number] => [i % 9, i * 2]), '1 '.repeat(n));
    const withPage = (b: Buffer) => Buffer.concat([b, Buffer.from(`6 0 obj\n${page}\nendobj\n`)]);
    expect(pdfPageCount(withPage(tiny(10_000)))).toBe(1);
    expect(await err(() => pdfPageCount(withPage(tiny(10_001))))).toMatchObject({ code: 'AI_FILE_UNREADABLE' });
    // Bir nesne, ama 300 KB boşlukla şişirilmiş başlık.
    expect(await err(() => pdfPageCount(withPage(stream([[10, 0]], '1 ', 1, 300 * 1024))))).toMatchObject({ code: 'AI_FILE_UNREADABLE' });
    const one = tiny(10_000);
    const { ms } = await cpuMs(() => pdfPageCount(Buffer.concat(Array<Buffer>(200).fill(one))));
    expect(ms).toBeLessThan(3_000);
  });

  it('taramayı yavaşlatmaya çalışan 8 MB dosya hızlı biter', async () => {
    const size = 8 * 1024 * 1024;
    for (const unit of ['1 0 obj ', '1 0 obj stream ', '1 0 obj endobj ', '/Type                   ', '1                  ', '1 0 obj <<>>stream\nendstream endobj ', '>>stream\n']) {
      const { ms } = await cpuMs(() => pdfPageCount(Buffer.from('%PDF-1.7\n' + unit.repeat(Math.floor(size / unit.length)))));
      expect({ unit, slow: ms > 2_500 }).toEqual({ unit, slow: false });
    }
  });
});

describe('dosyaya soru: sağlayıcı istekleri', () => {
  const ask = { ...questionInput('x', 'Toplam?'), mimeType: 'application/pdf', bytes: Buffer.from('%PDF-') };
  const client = (provider: OwnKeyProvider, name: string, res: HttpResponse) => {
    const calls: HttpRequest[] = [];
    return { calls, c: new OwnKeyClient(provider, 'k', name, async (r) => (calls.push(r), res)) };
  };
  const b64 = Buffer.from('%PDF-').toString('base64');

  it('dört sağlayıcı: yalnız yönerge, soru, dosya; kesilme işareti okunur', async () => {
    const claude = client('claude', 'claude-opus-5-5', { status: 200, json: { stop_reason: 'max_tokens', content: [{ type: 'text', text: 'A' }], usage: { input_tokens: 9, output_tokens: 2 } } });
    expect(await claude.c.askDocument(ask)).toEqual({ text: 'A', model: 'claude-opus-5-5', inputUnits: 9, outputUnits: 2, truncated: true });

    const openai = client('openai', 'gpt-5', { status: 200, json: { status: 'incomplete', output: [{ content: [{ type: 'output_text', text: 'B' }] }], usage: {} } });
    expect((await openai.c.askDocument(ask)).truncated).toBe(true);
    expect(openai.calls[0]!.body).toEqual({
      model: 'gpt-5', store: false, instructions: ask.system, max_output_tokens: 2048, reasoning: { effort: 'low' },
      input: [{ role: 'user', content: [{ type: 'input_file', filename: 'belge.pdf', file_data: `data:application/pdf;base64,${b64}` }, { type: 'input_text', text: 'Toplam?' }] }],
    });

    const gemini = client('gemini', 'gemini-3.1-pro-preview', { status: 200, json: { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'C' }] } }] } });
    expect((await gemini.c.askDocument(ask)).truncated).toBe(true);
    // Düz metin yanıt istenir: faturadaki JSON biçimi burada yok.
    expect(gemini.calls[0]!.body).toEqual({
      systemInstruction: { parts: [{ text: ask.system }] },
      contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'application/pdf', data: b64 } }, { text: 'Toplam?' }] }],
      generationConfig: { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: 'LOW' } },
    });

    const xai = client('xai', 'grok-4', { status: 200, json: { choices: [{ finish_reason: 'length', message: { content: 'D' } }] } });
    await expect(xai.c.askDocument(ask)).rejects.toMatchObject({ code: 'UNSUPPORTED_DOCUMENT' });
    expect(xai.calls).toHaveLength(0);
    expect((await xai.c.askDocument({ ...ask, mimeType: 'image/jpeg' })).truncated).toBe(true);
    expect(xai.calls[0]!.body).toEqual({
      model: 'grok-4', max_tokens: 2048,
      messages: [{ role: 'system', content: ask.system }, { role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } }, { type: 'text', text: 'Toplam?' }] }],
    });
  });

  it('dosyayı reddeden durum kodları UNSUPPORTED_DOCUMENT; düz sorudaki eşleme değişmedi', async () => {
    for (const status of [400, 413, 422]) await expect(client('claude', 'claude-opus-5-5', { status, json: null }).c.askDocument(ask)).rejects.toMatchObject({ code: 'UNSUPPORTED_DOCUMENT' });
    await expect(client('claude', 'claude-opus-5-5', { status: 429, json: null }).c.askDocument(ask)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await expect(client('claude', 'claude-opus-5-5', { status: 400, json: null }).c.complete({ model: 'x', system: '', messages: [] })).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' });
  });

  it('sayım: sayı gelmezse hata; yalnız Claude sayar', async () => {
    expect(await client('claude', 'claude-opus-5-5', { status: 200, json: { input_tokens: 321 } }).c.countDocument(ask)).toEqual({ inputUnits: 321 });
    for (const json of [{}, { input_tokens: 0 }, { input_tokens: '5' }]) await expect(client('claude', 'claude-opus-5-5', { status: 200, json }).c.countDocument(ask)).rejects.toMatchObject({ code: 'EMPTY_RESPONSE' });
    await expect(client('openai', 'gpt-5', { status: 200, json: { input_tokens: 5 } }).c.countDocument(ask)).rejects.toMatchObject({ code: 'UNSUPPORTED_DOCUMENT' });
  });

  it('PDF sayımı yalnız doğrulanmış Claude kurulumunda sunulur; sayım 15 saniyeyi aşmaz', async () => {
    const env = (o: Record<string, string>) => ({ AI_API_KEY: KEY, ...o }) as NodeJS.ProcessEnv;
    expect(new PlatformAiProvider(platformConfigFromEnv('claude', env({}))).countDocument).toBeUndefined();
    expect(() => platformConfigFromEnv('openai', env({ AI_API_KEY: 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWX', AI_PDF_COUNT_VERIFIED: 'true' }))).toThrow(/yalnız AI_DRIVER=claude/);
    expect(() => platformConfigFromEnv('claude', env({ AI_PDF_COUNT_VERIFIED: 'evet' }))).toThrow(/true ya da false/);
    for (const [configured, want] of [['', 15_000], ['300000', 15_000], ['5000', 5_000]] as const) {
      const p = new PlatformAiProvider(platformConfigFromEnv('claude', env({ AI_PDF_COUNT_VERIFIED: 'true', AI_TIMEOUT_MS: configured })));
      const calls: HttpRequest[] = [];
      p.transport = async (r) => (calls.push(r), { status: 200, json: { input_tokens: 7 } });
      expect(await p.countDocument!({ ...ask, model: 'claude-opus-5-5' })).toEqual({ inputUnits: 7 });
      expect(calls[0]!.timeoutMs).toBe(want);
    }
  });

  it('fatura okuma isteği değişmedi', async () => {
    const { calls, c } = client('claude', 'claude-opus-5-5', { status: 200, json: { content: [{ type: 'text', text: '{"a":1}' }] } });
    await c.readDocument({ model: 'x', kind: 'INVOICE', fileName: 'f.pdf', mimeType: 'application/pdf', bytes: Buffer.from('%PDF-') });
    const body = calls[0]!.body as any;
    expect(Object.keys(body)).toEqual(['model', 'max_tokens', 'messages']);
    expect(body.max_tokens).toBe(4096);
    expect(body.messages[0].content[0]).toEqual({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } });
    expect(body.messages[0].content[1].text).toMatch(/^Ekteki faturayı oku/);
  });
});
