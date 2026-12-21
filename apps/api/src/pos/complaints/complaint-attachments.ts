/**
 * Şikâyet ekleri (fotoğraf ya da PDF), qr2.
 *
 *   <UPLOAD_DIR>/<hesap>/complaints/<şikâyet>/<ek>.<uzantı>
 *
 * Gider belgeleriyle aynı kök ve aynı kurallar: tür dosyanın ilk
 * baytlarından anlaşılır (tarayıcının söylediğine güvenilmez), boyut sınırı
 * belge sınırıdır (varsayılan 8 MB), yol yalnız UUID'lerden kurulur, dosya
 * adı saklanmaz (adda müşteri adı olabilir). Dosyalar doğrudan sunulmaz; API
 * şubeyi yönetme yetkisini denetleyip kendisi okur. Hesap kalıcı silinince
 * hesabın klasörü bunlarla birlikte silinir.
 */
import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { detectDocument, maxDocumentBytes } from '../../finance/finance-document-storage';
import { tmsg } from '../../i18n/msg';
import { uploadRoot } from '../../workforce/task-photo-storage';
import { membersWithAccess } from '../members';
import type { BranchScope } from '../delivery/settings';

export const MAX_ATTACHMENTS = 5;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[0-9a-f-]{36}\/complaints\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/i;
const logger = new Logger('ComplaintAttachments');

export interface UploadedAttachment { buffer: Buffer; size: number }

export const attachmentStorage = {
  keyFor(accountId: string, complaintId: string, id: string, ext: string) {
    for (const x of [accountId, complaintId, id]) if (!UUID_RE.test(x)) throw new Error('Geçersiz kimlik.');
    return `${accountId}/complaints/${complaintId}/${id}.${ext}`;
  },
  pathOf(key: string) {
    if (!KEY_RE.test(key)) throw new Error('Geçersiz dosya anahtarı.');
    const root = uploadRoot();
    const full = resolve(root, key);
    if (!full.startsWith(root + sep)) throw new Error('Geçersiz dosya anahtarı.');
    return full;
  },
  async save(key: string, data: Buffer) {
    const full = this.pathOf(key);
    await mkdir(resolve(full, '..'), { recursive: true, mode: 0o750 });
    await writeFile(full, data, { flag: 'wx', mode: 0o640 });
  },
  read(key: string) { return readFile(this.pathOf(key)); },
  async remove(keys: string[]) {
    for (const key of keys) {
      try { await rm(this.pathOf(key), { force: true }); } catch (e) { logger.warn(`Şikâyet eki silinemedi: ${(e as Error).message}`); }
    }
  },
};

export async function listAttachments(tx: Tx, accountId: string, complaintId: string) {
  const rows = await tx.posComplaintAttachment.findMany({ where: { accountId, complaintId }, orderBy: { createdAt: 'asc' } });
  return rows.map(r => ({ id: r.id, mimeType: r.mimeType, sizeBytes: r.sizeBytes, uploadedBy: r.uploadedByName, createdAt: r.createdAt }));
}

async function complaintIn(tx: Tx, s: BranchScope, id: string) {
  const c = await tx.posComplaint.findFirst({ where: { id, accountId: s.accountId, branchId: s.branchId }, select: { id: true, status: true } });
  if (!c) throw new NotFoundException('Şikâyet bulunamadı.');
  return c;
}

/** Dosyayı denetler ve kaydı açar. Dosya işlem içinde yazılır; çağıran işlem geri alınırsa `key`'i siler. */
export async function addAttachment(tx: Tx, s: BranchScope, a: Access, complaintId: string, file: UploadedAttachment | undefined, written: (key: string) => void) {
  if (!file || !file.buffer?.length) throw new BadRequestException('Fotoğraf ya da PDF seçin.');
  const max = maxDocumentBytes();
  if (file.size > max) throw new BadRequestException(tmsg('Ek en fazla {mb} MB olabilir.', { mb: Math.round(max / 1024 / 1024) }));
  const kind = detectDocument(file.buffer);
  if (!kind) throw new BadRequestException({ statusCode: 400, code: 'DOCUMENT_TYPE', message: 'Yalnızca JPEG, PNG, WebP fotoğraf ya da PDF eklenebilir.' });
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-complaint-row:' + complaintId},0))`;
  const c = await complaintIn(tx, s, complaintId);
  if (c.status === 'CLOSED') throw new ConflictException('Kapalı şikâyete ek eklenemez; önce yeniden açın.');
  if (await tx.posComplaintAttachment.count({ where: { accountId: s.accountId, complaintId } }) >= MAX_ATTACHMENTS) {
    throw new BadRequestException(tmsg('Bir şikâyete en fazla {sayi} ek eklenebilir.', { sayi: MAX_ATTACHMENTS }));
  }
  const id = randomUUID();
  const key = attachmentStorage.keyFor(s.accountId, complaintId, id, kind.ext);
  const name = (await membersWithAccess(tx, s.accountId, { ids: [a.membershipId] }))[0]?.fullName ?? null;
  await tx.posComplaintAttachment.create({ data: { id, accountId: s.accountId, complaintId, storageKey: key, mimeType: kind.mime, sizeBytes: file.size, uploadedBy: a.membershipId, uploadedByName: name } });
  await tx.posComplaintEvent.create({ data: { accountId: s.accountId, complaintId, kind: 'ATTACHED', actorId: a.membershipId, actorName: name,
    data: { attachmentId: id, mimeType: kind.mime, sizeBytes: file.size } } });
  await attachmentStorage.save(key, file.buffer);
  written(key);
  await audit(tx, { accountId: a.accountId, userId: a.userId }, { action: 'pos.complaint_attachment_added', entityType: 'POS_COMPLAINT', entityId: complaintId,
    meta: { attachmentId: id, mimeType: kind.mime, sizeBytes: file.size, branchId: s.branchId } });
  return { id };
}

/** Eki kaldırır; silinecek dosya anahtarını döner (dosya işlem bitince silinir). */
export async function removeAttachment(tx: Tx, s: BranchScope, a: Access, complaintId: string, id: string) {
  const c = await complaintIn(tx, s, complaintId);
  if (c.status === 'CLOSED') throw new ConflictException('Kapalı şikâyetteki ek kaldırılamaz; önce yeniden açın.');
  const row = await tx.posComplaintAttachment.findFirst({ where: { id, accountId: s.accountId, complaintId } });
  if (!row) throw new NotFoundException('Ek bulunamadı.');
  await tx.posComplaintAttachment.delete({ where: { id } });
  const name = (await membersWithAccess(tx, s.accountId, { ids: [a.membershipId] }))[0]?.fullName ?? null;
  await tx.posComplaintEvent.create({ data: { accountId: s.accountId, complaintId, kind: 'ATTACHMENT_REMOVED', actorId: a.membershipId, actorName: name,
    data: { attachmentId: id, mimeType: row.mimeType } } });
  await audit(tx, { accountId: a.accountId, userId: a.userId }, { action: 'pos.complaint_attachment_removed', entityType: 'POS_COMPLAINT', entityId: complaintId,
    meta: { attachmentId: id, branchId: s.branchId } });
  return row.storageKey;
}

export async function attachmentFile(tx: Tx, s: BranchScope, complaintId: string, id: string) {
  await complaintIn(tx, s, complaintId);
  const row = await tx.posComplaintAttachment.findFirst({ where: { id, accountId: s.accountId, complaintId } });
  if (!row) throw new NotFoundException('Ek bulunamadı.');
  const data = await attachmentStorage.read(row.storageKey).catch(() => { throw new NotFoundException('Ek dosyası bulunamadı.'); });
  return { data, mimeType: row.mimeType, ext: row.storageKey.split('.').pop() ?? 'dat' };
}
