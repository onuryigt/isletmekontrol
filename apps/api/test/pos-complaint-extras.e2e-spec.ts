import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from 'pg';
import { ComplaintClock } from '../src/pos/complaints/complaint-clock';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const PDF = Buffer.from('%PDF-1.4\n%örnek\n', 'utf8');

jest.setTimeout(120000);
describe('Şikâyet ayarları, yanıt şablonları, ekler ve süre aşımında devir', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let dir: string;
  const base = (k: DeliveryKit) => '/pos/complaints/' + k.branchId;
  const open = async (k: DeliveryKit, body: object = {}) => (await k.api.post(base(k)).send({ source: 'PHONE', summary: 'Örnek şikâyet', ...body }).expect(201)).body.id as string;
  const events = async (k: DeliveryKit, id: string) => (await k.api.get(base(k) + '/' + id).expect(200)).body.events.map((e: { kind: string }) => e.kind);
  const audits = async (k: DeliveryKit, action: string) => (await db.query('SELECT entity_id, meta FROM audit_logs WHERE account_id=$1 AND action=$2', [k.accountId, action])).rows;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sikayet-ek-'));
    process.env.UPLOAD_DIR = dir;
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Şikâyet Ek A'); b = await deliveryKit(app, 'Şikâyet Ek B');
  });
  afterAll(async () => { await db?.end(); await app?.close(); rmSync(dir, { recursive: true, force: true }); });

  it('ayarlar: varsayılan 24 saat; kayıtlı süre yeni şikâyete uygulanır, kritikte kısa süre, sınıfa göre varsayılan görevli', async () => {
    const first = (await a.api.get(base(a) + '/settings').expect(200)).body;
    expect(first.settings).toMatchObject({ responseHours: 24, criticalHours: 4, autoEscalate: true, escalateTo: 'HQ' });
    expect(first.staff.map((m: { membershipId: string }) => m.membershipId)).toContain(a.membershipId);
    const put = (body: object, status = 200) => a.api.put(base(a) + '/settings').send({ responseHours: 12, criticalHours: 2, autoEscalate: true, escalateTo: 'HQ', ...body }).expect(status);
    await put({ criticalHours: 13 }, 400);
    await put({ escalateTo: 'MEMBER' }, 400);
    await put({ defaultAssignees: { FOOD_SAFETY: b.membershipId } }, 400);
    await put({ responseHours: 0 }, 400);
    const saved = (await put({ defaultAssignees: { FOOD_SAFETY: a.membershipId } })).body;
    expect(saved.settings).toMatchObject({ responseHours: 12, criticalHours: 2, defaultAssignees: { FOOD_SAFETY: a.membershipId } });
    expect(await audits(a, 'pos.complaint_settings_updated')).toEqual([expect.objectContaining({ entity_id: a.branchId })]);
    await b.api.get(base(a) + '/settings').expect(404);

    const id = await open(a);
    const d = (await a.api.get(base(a) + '/' + id).expect(200)).body;
    expect(Math.round((Date.parse(d.dueAt) - Date.parse(d.createdAt)) / 3600_000)).toBe(12);
    expect(d.assigneeId).toBeNull();
    const c = (await a.api.post(base(a) + '/' + id + '/action').send({ action: 'CLASSIFY', category: 'FOOD_SAFETY' }).expect(201)).body;
    expect(Math.round((Date.parse(c.dueAt) - Date.parse(c.createdAt)) / 3600_000)).toBe(2);
    expect(c.assigneeId).toBe(a.membershipId);
    expect(c.events.find((e: { kind: string; data: { automatic?: boolean } }) => e.kind === 'ASSIGNED')?.data.automatic).toBe(true);
    const list = (await a.api.get(base(a)).expect(200)).body;
    expect(list).toMatchObject({ responseHours: 12, criticalHours: 2 });
    // Sonraki testler varsayılana döner.
    await put({ responseHours: 24, criticalHours: 4, defaultAssignees: {} });
  });

  it('şablonlar: şube ve işletme geneli, yer tutucu denetimi, arşiv, kullanım sayısı, yetki ve hesap yalıtımı', async () => {
    const t = base(a) + '/templates';
    await a.api.post(t).send({ name: 'Kişisel', body: 'Sayın {müşteri adı}, özür dileriz.' }).expect(400);
    const branchTpl = (await a.api.post(t).send({ name: 'Bekleme özrü', usage: 'EXPLAIN', category: 'WAITING', body: '{Şube} olarak {şikâyet no} için özür dileriz.' }).expect(201)).body;
    expect(branchTpl).toMatchObject({ scope: 'BRANCH', usage: 'EXPLAIN', category: 'WAITING', usedCount: 0, archived: false });
    await a.api.post(t).send({ name: 'bekleme ÖZRÜ', body: 'Aynı ad' }).expect(409);
    const bizTpl = (await a.api.post(t).send({ name: 'Teşekkür', scope: 'BUSINESS', body: 'Geri bildiriminiz için teşekkürler.' }).expect(201)).body;
    expect(bizTpl.scope).toBe('BUSINESS');

    // Şube müdürü işletme geneli şablon açamaz ve düzenleyemez; şube şablonunu düzenleyebilir.
    const manager = await a.kit.invite('Şube Müdürü', [{ branchId: a.branchId }], 'İkinci Müdür');
    const m = a.kit.api(manager);
    const listed = (await m.get(t).expect(200)).body;
    expect(listed.canBusiness).toBe(false);
    expect(listed.items.map((x: { name: string }) => x.name).sort()).toEqual(['Bekleme özrü', 'Teşekkür']);
    await m.post(t).send({ name: 'Genel', scope: 'BUSINESS', body: 'x' }).expect(403);
    await m.patch(t + '/' + bizTpl.id).send({ body: 'Değişti' }).expect(403);
    await m.patch(t + '/' + branchTpl.id).send({ body: 'Bizim {işletme} adına özür dileriz.' }).expect(200);

    // Şablonla yazılan açıklama: kullanım sayısı artar, zaman çizelgesinde şablon adı görünür.
    const id = await open(a, { category: 'WAITING' });
    const explained = (await a.api.post(base(a) + '/' + id + '/action').send({ action: 'EXPLAIN', note: 'Örnek açıklama', templateId: branchTpl.id }).expect(201)).body;
    expect(explained.events.find((e: { kind: string }) => e.kind === 'EXPLAINED').data.template).toBe('Bekleme özrü');
    expect((await a.api.get(t).expect(200)).body.items.find((x: { id: string }) => x.id === branchTpl.id).usedCount).toBe(1);

    const archived = (await a.api.patch(t + '/' + branchTpl.id).send({ archived: true }).expect(200)).body;
    expect(archived.archived).toBe(true);
    await a.api.post(base(a) + '/' + id + '/action').send({ action: 'NOTE', note: 'x', templateId: branchTpl.id }).expect(400);
    await a.api.patch(t + '/' + branchTpl.id).send({ archived: false }).expect(200);

    // Başka hesap göremez, kullanamaz.
    await b.api.get(t).expect(404);
    expect((await b.api.get(base(b) + '/templates').expect(200)).body.items).toEqual([]);
    const bid = await open(b);
    await b.api.post(base(b) + '/' + bid + '/action').send({ action: 'NOTE', note: 'x', templateId: branchTpl.id }).expect(400);

    await a.api.delete(t + '/' + bizTpl.id).expect(200);
    expect((await audits(a, 'pos.complaint_template_created')).length).toBe(2);
    expect((await audits(a, 'pos.complaint_template_archived')).length).toBe(2);
    expect((await audits(a, 'pos.complaint_template_deleted')).length).toBe(1);
  });

  it('ekler: fotoğraf ve PDF eklenir, tür ve sayı sınırı, yetkili indirme, zaman çizelgesi, kaldırma ve denetim kaydı', async () => {
    const id = await open(a);
    const url = base(a) + '/' + id + '/attachments';
    await a.api.post(url).attach('file', Buffer.from('düz metin'), { filename: 'not.txt', contentType: 'text/plain' }).expect(400);
    const withPng = (await a.api.post(url).attach('file', PNG, { filename: 'foto.png', contentType: 'image/png' }).expect(201)).body;
    expect(withPng.attachments).toEqual([expect.objectContaining({ mimeType: 'image/png', sizeBytes: PNG.length })]);
    // Tarayıcının söylediği türe güvenilmez: PDF baytları PDF olarak saklanır.
    const withPdf = (await a.api.post(url).attach('file', PDF, { filename: 'fis.jpg', contentType: 'image/jpeg' }).expect(201)).body;
    const pdf = withPdf.attachments[1];
    expect(pdf.mimeType).toBe('application/pdf');
    expect(withPdf.events.filter((e: { kind: string }) => e.kind === 'ATTACHED')).toHaveLength(2);
    expect(JSON.stringify(withPdf)).not.toContain('fis.jpg');

    const file = await a.api.get(url + '/' + pdf.id).buffer(true).parse((res, cb) => { const parts: Buffer[] = []; res.on('data', (c: Buffer) => parts.push(c)); res.on('end', () => cb(null, Buffer.concat(parts))); }).expect(200);
    expect(file.headers['content-type']).toContain('application/pdf');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
    await b.api.get(url + '/' + pdf.id).expect(404);
    await b.api.get(base(b) + '/' + id + '/attachments/' + pdf.id).expect(404);
    const waiter = await a.kit.invite('Personel', [{ branchId: a.branchId }], 'Ek Garson');
    await a.kit.api(waiter).get(url + '/' + pdf.id).expect(403);

    for (let i = 0; i < 3; i++) await a.api.post(url).attach('file', PNG, { filename: 'f.png', contentType: 'image/png' }).expect(201);
    await a.api.post(url).attach('file', PNG, { filename: 'f.png', contentType: 'image/png' }).expect(400);

    const removed = (await a.api.delete(url + '/' + withPng.attachments[0].id).expect(200)).body;
    expect(removed.attachments).toHaveLength(4);
    expect(removed.events.map((e: { kind: string }) => e.kind)).toContain('ATTACHMENT_REMOVED');
    await a.api.get(url + '/' + withPng.attachments[0].id).expect(404);
    expect((await audits(a, 'pos.complaint_attachment_added')).filter(r => r.entity_id === id)).toHaveLength(5);
    expect((await audits(a, 'pos.complaint_attachment_removed')).filter(r => r.entity_id === id)).toHaveLength(1);
    const raw = (await db.query('SELECT storage_key FROM pos_complaint_attachments WHERE complaint_id=$1', [id])).rows;
    expect(raw.every((r: { storage_key: string }) => r.storage_key.startsWith(a.accountId + '/complaints/' + id + '/'))).toBe(true);
  });

  it('tek işletmede süre aşımı okuma anında sahibe yükseltilir; bir kez yazılır, bildirim ve denetim kaydı oluşur', async () => {
    const id = await open(a);
    await db.query("UPDATE pos_complaints SET due_at=now() - interval '1 minute' WHERE id=$1", [id]);
    const list = (await a.api.get(base(a) + '?tab=ESCALATED').expect(200)).body;
    expect(list.model).toBe('SINGLE');
    expect(list.items).toEqual([expect.objectContaining({ id, escalatedTo: 'OWNER' })]);
    expect(list.counts.ESCALATED).toBe(1);
    await a.api.get(base(a) + '/' + id).expect(200);
    expect((await events(a, id)).filter((k: string) => k === 'ESCALATED')).toHaveLength(1);
    const notes = (await db.query("SELECT membership_id, link FROM notifications WHERE account_id=$1 AND kind='POS_COMPLAINT_ESCALATED'", [a.accountId])).rows;
    expect(notes).toHaveLength(1);
    const owner = (await db.query('SELECT id FROM memberships WHERE account_id=$1 AND user_id=$2', [a.accountId, a.owner.userId])).rows[0].id;
    expect(notes[0].membership_id).toBe(owner);
    expect(notes[0].link).toContain(id);
    expect(await audits(a, 'pos.complaint_escalated')).toEqual([expect.objectContaining({ entity_id: id })]);
    // Açıklanınca da devredilen sekmesinde kalır, kapanınca çıkar.
    await a.api.post(base(a) + '/' + id + '/action').send({ action: 'CLASSIFY', category: 'SERVICE' }).expect(201);
    const ex = (await a.api.post(base(a) + '/' + id + '/action').send({ action: 'EXPLAIN', note: 'Geç kaldık.' }).expect(201)).body;
    expect(ex.events.find((e: { kind: string }) => e.kind === 'EXPLAINED').data.late).toBe(true);
  });

  it('çok şubeli hesapta zamanlayıcı genel merkeze devreder; ayarda seçilen kişiye devir; kapalıysa devretmez; devredilenler tüm şubelerden listelenir', async () => {
    await db.query("UPDATE accounts SET business_model='MULTI_BRANCH' WHERE id=$1", [b.accountId]);
    const id = await open(b, { summary: 'Garson gelmedi' });
    await db.query("UPDATE pos_complaints SET due_at=now() - interval '1 minute' WHERE id=$1", [id]);
    const clock = app.get(ComplaintClock);
    expect(await clock.tick()).toBeGreaterThanOrEqual(1);
    expect(await clock.tick()).toBe(0);
    const row = (await db.query('SELECT escalated_to, escalated_at FROM pos_complaints WHERE id=$1', [id])).rows[0];
    expect(row.escalated_to).toBe('HQ');
    const hq = (await b.api.get('/pos/complaints-escalated').expect(200)).body;
    expect(hq).toMatchObject({ model: 'MULTI_BRANCH', hq: true });
    expect(hq.items).toEqual([expect.objectContaining({ id, branchId: b.branchId, escalatedTo: 'HQ' })]);
    expect((await a.api.get('/pos/complaints-escalated').expect(200)).body.items.map((x: { id: string }) => x.id)).not.toContain(id);
    const waiter = await b.kit.invite('Personel', [{ branchId: b.branchId }], 'Devir Garson');
    await b.kit.api(waiter).get('/pos/complaints-escalated').expect(403);

    // Belirli kişiye devir: yalnız o kişiye bildirim.
    const manager = await b.kit.invite('Şube Müdürü', [{ branchId: b.branchId }], 'Devir Müdürü');
    await b.api.put(base(b) + '/settings').send({ responseHours: 24, criticalHours: 4, autoEscalate: true, escalateTo: 'MEMBER', escalateMemberId: manager.membershipId }).expect(200);
    const second = await open(b);
    await db.query("UPDATE pos_complaints SET due_at=now() - interval '1 minute' WHERE id=$1", [second]);
    await clock.tick();
    expect((await db.query('SELECT escalated_to FROM pos_complaints WHERE id=$1', [second])).rows[0].escalated_to).toBe('MEMBER');
    const notes = (await db.query("SELECT membership_id FROM notifications WHERE account_id=$1 AND kind='POS_COMPLAINT_ESCALATED' ORDER BY created_at", [b.accountId])).rows;
    expect(notes.at(-1).membership_id).toBe(manager.membershipId);
    // Şube müdürü kendi şubesindeki devredilenleri görür, ama genel merkez değildir.
    const mine = (await b.kit.api(manager).get('/pos/complaints-escalated').expect(200)).body;
    expect(mine.hq).toBe(false);
    expect(mine.items.map((x: { id: string }) => x.id)).toEqual(expect.arrayContaining([id, second]));

    // Otomatik devir kapalıysa süre dolsa da devredilmez (yalnız "süresi geçen" olur).
    await b.api.put(base(b) + '/settings').send({ responseHours: 24, criticalHours: null, autoEscalate: false, escalateTo: 'HQ' }).expect(200);
    const third = await open(b);
    await db.query("UPDATE pos_complaints SET due_at=now() - interval '1 minute' WHERE id=$1", [third]);
    await clock.tick();
    const listed = (await b.api.get(base(b) + '?tab=OVERDUE').expect(200)).body.items.find((x: { id: string }) => x.id === third);
    expect(listed).toMatchObject({ overdue: true, escalatedAt: null });
  });
});
