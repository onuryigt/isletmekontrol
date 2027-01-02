/**
 * Şube belgeleri (kapanış turu, k-ag): ruhsat, kira, sigorta, yangın
 * belgesi ...; son geçerlilik tarihi, bitişten önce hatırlatma, dosya eki
 * ve şube başına zorunlu belge uyumu.
 *
 * Dosyalar özlük dosyalarıyla aynı düzende sunucu diskinde durur:
 *   <UPLOAD_DIR>/<hesap>/branch-docs/<şube>/<dosya>.<uzantı>
 * Yollar yalnız UUID'lerden kurulur; API yetkiyi denetleyip kendisi okur.
 */
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

import { Access } from '../access/access';
import { requireBranches } from '../accounts/business-model';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses } from '../notifications/recipients';
import { detectDocumentFile, maxPersonnelFileBytes, UploadedFile } from '../personnel/personnel-file-storage';
import { uploadRoot } from '../workforce/task-photo-storage';
import { BranchDocumentDto, DocumentQueryDto, UpdateBranchDocumentDto } from './network.dto';
import { compliance, dayDate, documentStatus, DOCUMENT_KINDS, isoDay, isRealDay, kindOf, todayIn } from './network.logic';
import { labelText } from '../i18n/label-text';
import { tmsg } from '../i18n/msg';
import { t } from '../i18n/dictionary';
import { notifyLocalized } from '../notices/localized-notify';

const VIEW = 'BRANCH_VIEW';
const EDIT = 'BRANCH_UPDATE';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[0-9a-f-]{36}\/branch-docs\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/i;

@Injectable()
export class BranchFileStorage {
  private readonly logger = new Logger('BranchFileStorage');

  private pathOf(key: string): string {
    if (!KEY_RE.test(key)) throw new Error('Geçersiz dosya anahtarı.');
    const root = uploadRoot();
    const full = resolve(root, key);
    if (!full.startsWith(root + sep)) throw new Error('Geçersiz dosya anahtarı.');
    return full;
  }

  static keyFor(accountId: string, branchId: string, fileId: string, ext: string): string {
    for (const id of [accountId, branchId, fileId]) if (!UUID_RE.test(id)) throw new Error('Geçersiz kimlik.');
    return `${accountId}/branch-docs/${branchId}/${fileId}.${ext}`;
  }

  async save(key: string, data: Buffer): Promise<void> {
    const full = this.pathOf(key);
    await mkdir(resolve(full, '..'), { recursive: true, mode: 0o750 });
    await writeFile(full, data, { flag: 'wx', mode: 0o640 });
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.pathOf(key));
  }

  async remove(keys: (string | null | undefined)[]): Promise<void> {
    for (const key of keys) {
      if (!key) continue;
      try {
        await rm(this.pathOf(key), { force: true });
      } catch (e) {
        this.logger.warn(`Şube belgesi dosyası silinemedi (${key}): ${(e as Error).message}`);
      }
    }
  }
}

type DocRow = Prisma.BranchDocumentGetPayload<object>;

function safeFileName(name: string | undefined, ext: string): string {
  const base = (name ?? '').replace(/[\\/\u0000-\u001f]+/g, ' ').trim().slice(0, 120);
  return base || `belge.${ext}`;
}

function view(d: DocRow, branchName: string, today: string, canEdit: boolean) {
  const expiresOn = d.expiresOn ? isoDay(d.expiresOn) : null;
  const st = documentStatus(expiresOn, d.warnDays, today);
  return {
    id: d.id,
    branchId: d.branchId,
    branchName,
    kind: d.kind,
    kindLabel: labelText(kindOf(d.kind)?.label ?? d.kind),
    title: d.title,
    number: d.number,
    issuedOn: d.issuedOn ? isoDay(d.issuedOn) : null,
    expiresOn,
    warnDays: d.warnDays,
    note: d.note,
    status: st.status,
    daysLeft: st.daysLeft,
    hasFile: !!d.fileKey,
    fileName: d.fileName,
    canEdit,
    createdAt: d.createdAt,
  };
}

const day = (s: string | null | undefined) => {
  if (s === undefined) return undefined;
  if (s === null) return null;
  if (!isRealDay(s)) throw new BadRequestException('Geçersiz tarih.');
  return dayDate(s);
};

@Injectable()
export class NetworkDocumentsService {
  private readonly logger = new Logger('BranchDocuments');

  constructor(
    private readonly db: PrismaService,
    private readonly files: BranchFileStorage,
    private readonly notifications: NotificationsService,
  ) {}

  private async branch(tx: Tx, access: Access, branchId: string, edit: boolean) {
    const b = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, name: true, businessId: true, archivedAt: true } });
    if (!b || b.archivedAt || !access.coversBranch(VIEW, b)) throw new NotFoundException('Şube bulunamadı.');
    if (edit && !access.coversBranch(EDIT, b)) throw new ForbiddenException('Bu şubenin belgelerini değiştiremezsiniz.');
    return b;
  }

  private async one(tx: Tx, access: Access, id: string, edit: boolean) {
    const d = await tx.branchDocument.findUnique({ where: { id } });
    if (!d) throw new NotFoundException('Belge bulunamadı.');
    const b = await this.branch(tx, access, d.branchId, edit);
    return { d, b };
  }

  /**
   * Belge listesi ve şube şube uyum özeti (Kardo'da yok: zorunlu belge
   * listesine göre eksik ve süresi dolan türler, uyum yüzdesi).
   */
  list(access: Access, q: DocumentQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const where = access.branchWhere(VIEW);
      if (!where) throw new ForbiddenException('Şubeleri görme yetkiniz yok.');
      const branches = await tx.branch.findMany({ where: { AND: [where, { archivedAt: null }, q.branchId ? { id: q.branchId } : {}] }, select: { id: true, name: true, businessId: true }, orderBy: { name: 'asc' } });
      const docs = await tx.branchDocument.findMany({ where: { branchId: { in: branches.map((b) => b.id) } }, orderBy: [{ expiresOn: 'asc' }, { createdAt: 'desc' }] });
      const today = todayIn(now);
      const name = new Map(branches.map((b) => [b.id, b]));
      const rows = docs.map((d) => view(d, name.get(d.branchId)!.name, today, access.coversBranch(EDIT, name.get(d.branchId)!))).filter((d) => !q.status || d.status === q.status);
      const summary = branches.map((b) => {
        const own = docs.filter((d) => d.branchId === b.id).map((d) => ({ kind: d.kind, expiresOn: d.expiresOn ? isoDay(d.expiresOn) : null, warnDays: d.warnDays }));
        return { branchId: b.id, branchName: b.name, ...compliance(own, today) };
      });
      const all = docs.map((d) => documentStatus(d.expiresOn ? isoDay(d.expiresOn) : null, d.warnDays, today).status);
      return {
        kinds: DOCUMENT_KINDS.map((k) => ({ ...k, label: labelText(k.label) })),
        counts: { expired: all.filter((s) => s === 'EXPIRED').length, expiring: all.filter((s) => s === 'EXPIRING').length, total: all.length },
        documents: rows,
        compliance: summary.sort((a, b) => a.percent - b.percent || a.branchName.localeCompare(b.branchName, 'tr')),
      };
    });
  }

  create(access: Access, dto: BranchDocumentDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const b = await this.branch(tx, access, dto.branchId, true);
      const kind = kindOf(dto.kind)!;
      const d = await tx.branchDocument.create({
        data: {
          accountId: access.accountId,
          branchId: b.id,
          kind: dto.kind,
          title: dto.title,
          number: dto.number ?? null,
          issuedOn: day(dto.issuedOn) ?? null,
          expiresOn: day(dto.expiresOn) ?? null,
          warnDays: dto.warnDays ?? 30,
          note: dto.note ?? null,
          createdById: access.userId,
        },
      });
      await audit(tx, access, { action: 'network.document_saved', entityType: 'BranchDocument', entityId: d.id, meta: { branch: b.name, kind: kind.label, expiresOn: dto.expiresOn ?? null } });
      return view(d, b.name, todayIn(now), true);
    });
  }

  update(access: Access, id: string, dto: UpdateBranchDocumentDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const { d, b } = await this.one(tx, access, id, true);
      const expiresOn = day(dto.expiresOn);
      const changedExpiry = expiresOn !== undefined && (expiresOn?.getTime() ?? null) !== (d.expiresOn?.getTime() ?? null);
      const updated = await tx.branchDocument.update({
        where: { id },
        data: {
          kind: dto.kind,
          title: dto.title,
          number: dto.number,
          issuedOn: day(dto.issuedOn),
          expiresOn,
          warnDays: dto.warnDays,
          note: dto.note,
          // Belge yenilenince (bitiş değişince) yeniden uyarılır.
          ...(changedExpiry ? { warnNotifiedFor: null, expiredNotifiedFor: null } : {}),
        },
      });
      await audit(tx, access, { action: 'network.document_saved', entityType: 'BranchDocument', entityId: id, meta: { branch: b.name, expiresOn: dto.expiresOn ?? null } });
      return view(updated, b.name, todayIn(now), true);
    });
  }

  async remove(access: Access, id: string) {
    let key: string | null = null;
    const result = await this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      const { d, b } = await this.one(tx, access, id, true);
      key = d.fileKey;
      await tx.branchDocument.delete({ where: { id } });
      await audit(tx, access, { action: 'network.document_deleted', entityType: 'BranchDocument', entityId: id, meta: { branch: b.name, title: d.title } });
      return { deleted: true };
    });
    await this.files.remove([key]);
    return result;
  }

  async setFile(access: Access, id: string, file: UploadedFile | undefined, now = new Date()) {
    if (!file || !file.buffer?.length) throw new BadRequestException('Dosya seçin.');
    if (file.size > maxPersonnelFileBytes()) throw new BadRequestException(tmsg('Dosya en fazla {mb} MB olabilir.', { mb: Math.round(maxPersonnelFileBytes() / 1024 / 1024) }));
    const kind = detectDocumentFile(file.buffer);
    if (!kind) throw new BadRequestException({ statusCode: 400, code: 'FILE_TYPE', message: 'Yalnızca PDF ya da JPEG, PNG, WebP görsel yüklenebilir.' });
    let key: string | null = null;
    let oldKey: string | null = null;
    let written = false;
    try {
      const result = await this.db.run(access, async (tx) => {
        const { d, b } = await this.one(tx, access, id, true);
        key = BranchFileStorage.keyFor(access.accountId, d.branchId, randomUUID(), kind.ext);
        oldKey = d.fileKey;
        const updated = await tx.branchDocument.update({ where: { id }, data: { fileKey: key, fileName: safeFileName(file.originalname, kind.ext), fileMime: kind.mime, fileSize: file.size } });
        await this.files.save(key, file.buffer);
        written = true;
        await audit(tx, access, { action: 'network.document_saved', entityType: 'BranchDocument', entityId: id, meta: { branch: b.name, file: 'uploaded' } });
        return view(updated, b.name, todayIn(now), true);
      });
      await this.files.remove([oldKey]);
      return result;
    } catch (e) {
      if (written) await this.files.remove([key]);
      throw e;
    }
  }

  async file(access: Access, id: string) {
    const d = await this.db.run(access, async (tx) => (await this.one(tx, access, id, false)).d);
    if (!d.fileKey) throw new NotFoundException('Bu belgeye dosya yüklenmemiş.');
    try {
      return { data: await this.files.read(d.fileKey), mimeType: d.fileMime ?? 'application/octet-stream', fileName: d.fileName ?? 'belge' };
    } catch {
      throw new NotFoundException('Belge dosyası bulunamadı.');
    }
  }

  /**
   * Bir hesapta süresi yaklaşan ve dolan şube belgeleri için bildirim. Her
   * belge, her bitiş tarihi için en fazla bir "yaklaşıyor" ve bir "doldu"
   * bildirimi üretir. Alıcılar: şubeyi kapsayan "Şube bilgilerini düzenle"
   * izni olanlar.
   */
  async notifyAccount(accountId: string, now = new Date()): Promise<number> {
    const today = todayIn(now);
    return this.db.run(
      { accountId },
      async (tx) => {
        const docs = await tx.branchDocument.findMany({ where: { expiresOn: { not: null } }, take: 5000 });
        if (!docs.length) return 0;
        // Aynı şubede aynı türden daha geç biten belge varsa eskisi için uyarılmaz.
        const latest = new Map<string, number>();
        for (const d of docs) {
          const k = `${d.branchId}:${d.kind}`;
          latest.set(k, Math.max(latest.get(k) ?? 0, d.expiresOn!.getTime()));
        }
        const branches = await tx.branch.findMany({ where: { id: { in: [...new Set(docs.map((d) => d.branchId))] }, archivedAt: null }, select: { id: true, name: true, businessId: true } });
        const branch = new Map(branches.map((b) => [b.id, b]));
        let accesses: Access[] | null = null;
        let sent = 0;
        for (const d of docs) {
          const b = branch.get(d.branchId);
          if (!b || latest.get(`${d.branchId}:${d.kind}`)! > d.expiresOn!.getTime()) continue;
          const expiresOn = isoDay(d.expiresOn!);
          const st = documentStatus(expiresOn, d.warnDays, today);
          const stage = st.status === 'EXPIRED' ? 'EXPIRED' : st.status === 'EXPIRING' ? 'EXPIRING' : null;
          if (!stage) continue;
          const already = stage === 'EXPIRED' ? d.expiredNotifiedFor : d.warnNotifiedFor;
          if (already && isoDay(already) === expiresOn) continue;
          accesses ??= await memberAccesses(tx, accountId);
          const recipients = accesses.filter((a) => a.coversBranch(EDIT, b)).map((a) => a.membershipId);
          const vars = { sube: b.name, belge: d.title };
          const daysLeft = st.daysLeft;
          sent += await notifyLocalized(this.notifications, tx, accountId, {
            kind: stage === 'EXPIRED' ? 'BRANCH_DOCUMENT_EXPIRED' : 'BRANCH_DOCUMENT_EXPIRING',
            title: (l) =>
              stage === 'EXPIRED'
                ? t(l, '{sube}: {belge} belgesinin süresi doldu', vars)
                : daysLeft === 0
                  ? t(l, '{sube}: {belge} belgesinin süresi bugün doluyor', vars)
                  : t(l, '{sube}: {belge} belgesinin süresi {gun} gün sonra doluyor', { ...vars, gun: daysLeft }),
            body: (l) => t(l, 'Bitiş tarihi: {tarih}', { tarih: expiresOn.split('-').reverse().join('.') }),
            entityType: 'BRANCH',
            entityId: b.id,
            branchId: b.id,
            link: '/panel/sube-agi?sekme=belgeler',
            recipients,
          });
          await tx.branchDocument.update({
            where: { id: d.id },
            data: stage === 'EXPIRED' ? { expiredNotifiedFor: d.expiresOn, warnNotifiedFor: d.expiresOn } : { warnNotifiedFor: d.expiresOn },
          });
        }
        return sent;
      },
      { timeoutMs: 30_000 },
    );
  }

  async notifyDue(now = new Date()): Promise<number> {
    const rows = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT branch_document_account_ids AS id FROM branch_document_account_ids()`));
    let sent = 0;
    for (const { id } of rows) {
      try {
        sent += await this.notifyAccount(id, now);
      } catch (e) {
        this.logger.error(`Şube belgesi bildirimi gönderilemedi (${id}): ${(e as Error).message}`);
      }
    }
    return sent;
  }
}

/**
 * Şube belgesi bitiş uyarıları. `BRANCH_DOCUMENT_CHECK_INTERVAL_MINUTES`
 * verilmezse özlük belgeleriyle aynı aralık (`PERSONNEL_DOCUMENT_CHECK_INTERVAL_MINUTES`)
 * kullanılır; ikisi de yoksa kapalıdır (testler için).
 */
@Injectable()
export class BranchDocumentScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('BranchDocuments');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly documents: NetworkDocumentsService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.BRANCH_DOCUMENT_CHECK_INTERVAL_MINUTES ?? process.env.PERSONNEL_DOCUMENT_CHECK_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    setTimeout(() => void this.tick(), 25_000).unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const sent = await this.documents.notifyDue();
      if (sent) this.logger.log(`${sent} şube belgesi bildirimi gönderildi.`);
    } catch (e) {
      this.logger.error(`Şube belgesi kontrolü çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
