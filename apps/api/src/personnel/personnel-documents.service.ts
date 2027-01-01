/**
 * Belge/sertifika takibi (39. aşama): hesabın tanımladığı belge türleri,
 * kişinin belgeleri (veriliş ve bitiş tarihi, isteğe bağlı dosya), süresi
 * dolan ve yaklaşan belgelerin listesi ve bitişten önce bildirim.
 *
 * Bu bölüm kişinin kendi belgeleri içindir (hijyen belgesi, ehliyet,
 * sertifika, sözleşme). İşletmenin personele okutup onaylattığı belgeler
 * ayrı bir özelliktir (45. aşama).
 */
import { t, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses } from '../notifications/recipients';
import { addDays, localClock, zonedInstant } from '../common/clock';
import { activeBranches, coversPerson, expandUnits } from '../workforce/workplace';
import { daysWithoutDocument, SHIFT_LOOKAHEAD_DAYS } from './document-shifts';
import { covers, loadPerson, matchesQuery, PERSON_INCLUDE, personCtx, PersonCtx, PersonRow, personRights, todayDay } from './person';
import { CreateDocumentDto, CreateDocumentTypeDto, DocumentShiftGapsQueryDto, DocumentTrackingQueryDto, UpdateDocumentDto, UpdateDocumentTypeDto } from './personnel.dto';
import { detectDocumentFile, maxPersonnelFileBytes, PersonnelFileStorage, UploadedFile } from './personnel-file-storage';
import { dayDate, documentStatus, isoDay, isRealDay } from './validators';

type TypeRow = NonNullable<Awaited<ReturnType<Tx['personnelDocumentType']['findUnique']>>>;
type DocRow = NonNullable<Awaited<ReturnType<Tx['memberDocument']['findUnique']>>> & { type: { name: string; warnDays: number; hasExpiry: boolean; archivedAt: Date | null } };

const DOC_INCLUDE = { type: { select: { name: true, warnDays: true, hasExpiry: true, archivedAt: true } } } as const;

/** Çalışacağı gün geçerli belgesi olmayan kişi; `expiresOn` boşsa belge hiç yok. */
interface GapRow {
  membershipId: string;
  personName: string;
  typeId: string;
  typeName: string;
  expiresOn: string | null;
  days: string[];
}

/** Kişi + tür başına en güncel belge (süresiz olan ya da en geç biten). */
function latestDocuments(docs: DocRow[]): Map<string, DocRow> {
  const best = new Map<string, DocRow>();
  for (const d of docs) {
    const key = `${d.membershipId}:${d.typeId}`;
    const prev = best.get(key);
    if (!prev || (prev.expiresOn !== null && (d.expiresOn === null || d.expiresOn > prev.expiresOn))) best.set(key, d);
  }
  return best;
}

export function typeView(t: TypeRow, documentCount?: number) {
  return {
    id: t.id,
    name: t.name,
    hasExpiry: t.hasExpiry,
    warnDays: t.warnDays,
    required: t.required,
    archived: !!t.archivedAt,
    ...(documentCount === undefined ? {} : { documentCount }),
  };
}

export function documentView(d: DocRow, today: string) {
  const expiresOn = d.expiresOn ? isoDay(d.expiresOn) : null;
  const st = documentStatus(expiresOn, d.type.warnDays, today);
  return {
    id: d.id,
    membershipId: d.membershipId,
    typeId: d.typeId,
    typeName: d.type.name,
    number: d.number,
    issuedOn: d.issuedOn ? isoDay(d.issuedOn) : null,
    expiresOn,
    note: d.note,
    status: st.status,
    daysLeft: st.daysLeft,
    hasFile: !!d.fileKey,
    fileName: d.fileName,
    fileMime: d.fileMime,
    fileSize: d.fileSize,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase('tr') === b.trim().toLocaleLowerCase('tr');

/** Yüklenen dosyanın adı: yalnızca gösterim için, yolda kullanılmaz. */
function safeFileName(name: string | undefined, ext: string): string {
  const base = (name ?? '').replace(/[\\/\u0000-\u001f]+/g, ' ').trim().slice(0, 120);
  return base || `belge.${ext}`;
}

@Injectable()
export class PersonnelDocumentsService {
  private readonly logger = new Logger('PersonnelDocuments');

  constructor(
    private readonly db: PrismaService,
    private readonly files: PersonnelFileStorage,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Belge türleri (hesap geneli)
  // ---------------------------------------------------------------------------

  /** Belge türleri hesabın tamamında ortaktır: hesap ya da işletme kapsamındaki yetkili yönetir. */
  private assertManageTypes(access: Access) {
    const scope = access.scopeOf('PERSONNEL_MANAGE');
    if (scope !== 'ACCOUNT' && scope !== 'BUSINESS') {
      throw new ForbiddenException('Belge türlerini hesap ya da işletme kapsamındaki yöneticiler tanımlar.');
    }
  }

  async types(access: Access, includeArchived: boolean) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.personnelDocumentType.findMany({
        where: includeArchived ? {} : { archivedAt: null },
        include: { _count: { select: { documents: true } } },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      return rows.map((t) => typeView(t, t._count.documents));
    });
  }

  private async assertUniqueName(tx: Tx, name: string, exceptId?: string) {
    const rows = await tx.personnelDocumentType.findMany({ where: { archivedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true } });
    if (rows.some((r) => sameName(r.name, name))) throw new ConflictException('Bu adla bir belge türü zaten var.');
  }

  async createType(access: Access, dto: CreateDocumentTypeDto) {
    this.assertManageTypes(access);
    return this.db.run(access, async (tx) => {
      await this.assertUniqueName(tx, dto.name);
      const count = await tx.personnelDocumentType.count();
      if (count >= 100) throw new BadRequestException('En fazla 100 belge türü tanımlanabilir.');
      const row = await tx.personnelDocumentType.create({
        data: {
          accountId: access.accountId,
          name: dto.name,
          hasExpiry: dto.hasExpiry ?? true,
          warnDays: dto.warnDays ?? 30,
          required: dto.required ?? false,
          sortOrder: count,
        },
      });
      await audit(tx, access, { action: 'personnel.document_type_created', entityType: 'PersonnelDocumentType', entityId: row.id, meta: { name: row.name } });
      return typeView(row, 0);
    });
  }

  async updateType(access: Access, id: string, dto: UpdateDocumentTypeDto) {
    this.assertManageTypes(access);
    return this.db.run(access, async (tx) => {
      const row = await tx.personnelDocumentType.findUnique({ where: { id } });
      if (!row || row.archivedAt) throw new NotFoundException('Belge türü bulunamadı.');
      if (dto.name && !sameName(dto.name, row.name)) await this.assertUniqueName(tx, dto.name, id);
      const updated = await tx.personnelDocumentType.update({
        where: { id },
        data: { name: dto.name, hasExpiry: dto.hasExpiry, warnDays: dto.warnDays, required: dto.required },
        include: { _count: { select: { documents: true } } },
      });
      await audit(tx, access, { action: 'personnel.document_type_updated', entityType: 'PersonnelDocumentType', entityId: id, meta: { name: updated.name } });
      return typeView(updated, updated._count.documents);
    });
  }

  /** Türü kaldırır: yeni belgede seçilemez, takip listesinde görünmez; var olan belgeler kişilerin kartında kalır. */
  async archiveType(access: Access, id: string) {
    this.assertManageTypes(access);
    return this.db.run(access, async (tx) => {
      const row = await tx.personnelDocumentType.findUnique({ where: { id } });
      if (!row || row.archivedAt) throw new NotFoundException('Belge türü bulunamadı.');
      await tx.personnelDocumentType.update({ where: { id }, data: { archivedAt: new Date() } });
      await audit(tx, access, { action: 'personnel.document_type_archived', entityType: 'PersonnelDocumentType', entityId: id, meta: { name: row.name } });
      return { archived: true };
    });
  }

  // ---------------------------------------------------------------------------
  // Kişinin belgeleri
  // ---------------------------------------------------------------------------

  private async person(tx: Tx, access: Access, membershipId: string, write: boolean): Promise<PersonCtx> {
    const ctx = await loadPerson(tx, access, membershipId);
    const rights = personRights(access, ctx);
    if (!rights.view) throw new NotFoundException('Kişi bulunamadı.');
    if (!rights.fileView) throw new ForbiddenException('Bu kişinin belgelerini görme yetkiniz yok.');
    if (write && !rights.fileManage) {
      throw new ForbiddenException(ctx.self ? 'Kendi belgelerinizi yönetici olarak değiştiremezsiniz.' : 'Bu kişinin belgelerini düzenleme yetkiniz yok.');
    }
    return ctx;
  }

  private dates(type: { hasExpiry: boolean; name: string }, issuedOn: string | null, expiresOn: string | null) {
    for (const d of [issuedOn, expiresOn]) if (d && (!isRealDay(d) || d < '1950-01-01' || d > '2100-12-31')) throw new BadRequestException('Belge tarihi geçersiz.');
    if (issuedOn && issuedOn > todayDay()) throw new BadRequestException('Veriliş tarihi bugünden ileri olamaz.');
    if (issuedOn && expiresOn && expiresOn < issuedOn) throw new BadRequestException('Bitiş tarihi veriliş tarihinden önce olamaz.');
    if (type.hasExpiry && !expiresOn) throw new BadRequestException(tmsg('{ad} için bitiş tarihi gerekli.', { ad: type.name }));
  }

  async list(access: Access, membershipId: string) {
    const today = todayDay();
    return this.db.run(access, async (tx) => {
      const ctx = await this.person(tx, access, membershipId, false);
      const [docs, required] = await Promise.all([
        tx.memberDocument.findMany({ where: { membershipId }, include: DOC_INCLUDE, orderBy: [{ expiresOn: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }] }),
        tx.personnelDocumentType.findMany({ where: { archivedAt: null, required: true }, orderBy: { sortOrder: 'asc' } }),
      ]);
      const have = new Set(docs.map((d) => d.typeId));
      return {
        documents: docs.map((d) => documentView(d, today)),
        /** Zorunlu olup kişide bulunmayan türler (yalnızca etkin çalışanlar için). */
        missing: ctx.member.status === 'ACTIVE' ? required.filter((t) => !have.has(t.id)).map((t) => ({ typeId: t.id, typeName: t.name })) : [],
      };
    });
  }

  async create(access: Access, membershipId: string, dto: CreateDocumentDto) {
    const today = todayDay();
    return this.db.run(access, async (tx) => {
      const ctx = await this.person(tx, access, membershipId, true);
      const type = await tx.personnelDocumentType.findUnique({ where: { id: dto.typeId } });
      if (!type || type.archivedAt) throw new BadRequestException('Belge türü bulunamadı.');
      this.dates(type, dto.issuedOn ?? null, dto.expiresOn ?? null);
      const count = await tx.memberDocument.count({ where: { membershipId } });
      if (count >= 200) throw new BadRequestException('Bir kişiye en fazla 200 belge eklenebilir.');
      const row = await tx.memberDocument.create({
        data: {
          accountId: access.accountId,
          membershipId,
          typeId: type.id,
          number: dto.number ?? null,
          issuedOn: dto.issuedOn ? dayDate(dto.issuedOn) : null,
          expiresOn: dto.expiresOn ? dayDate(dto.expiresOn) : null,
          note: dto.note ?? null,
          createdById: access.userId,
        },
        include: DOC_INCLUDE,
      });
      await audit(tx, access, {
        action: 'personnel.document_created',
        entityType: 'MemberDocument',
        entityId: row.id,
        meta: { email: ctx.member.user.email, type: type.name, expiresOn: dto.expiresOn ?? null },
      });
      return documentView(row, today);
    });
  }

  private async one(tx: Tx, access: Access, documentId: string, write: boolean) {
    const row = await tx.memberDocument.findUnique({ where: { id: documentId }, include: DOC_INCLUDE });
    if (!row) throw new NotFoundException('Belge bulunamadı.');
    const ctx = await this.person(tx, access, row.membershipId, write).catch((e) => {
      if (e instanceof NotFoundException) throw new NotFoundException('Belge bulunamadı.');
      throw e;
    });
    return { row, ctx };
  }

  async update(access: Access, documentId: string, dto: UpdateDocumentDto) {
    const today = todayDay();
    return this.db.run(access, async (tx) => {
      const { row, ctx } = await this.one(tx, access, documentId, true);
      let type: { id: string; name: string; hasExpiry: boolean } = { id: row.typeId, name: row.type.name, hasExpiry: row.type.hasExpiry };
      if (dto.typeId && dto.typeId !== row.typeId) {
        const t = await tx.personnelDocumentType.findUnique({ where: { id: dto.typeId } });
        if (!t || t.archivedAt) throw new BadRequestException('Belge türü bulunamadı.');
        type = t;
      }
      const issuedOn = dto.issuedOn === undefined ? (row.issuedOn ? isoDay(row.issuedOn) : null) : dto.issuedOn;
      const expiresOn = dto.expiresOn === undefined ? (row.expiresOn ? isoDay(row.expiresOn) : null) : dto.expiresOn;
      this.dates(type, issuedOn, expiresOn);
      const updated = await tx.memberDocument.update({
        where: { id: row.id },
        data: {
          typeId: type.id,
          number: dto.number === undefined ? undefined : dto.number,
          issuedOn: issuedOn ? dayDate(issuedOn) : null,
          expiresOn: expiresOn ? dayDate(expiresOn) : null,
          note: dto.note === undefined ? undefined : dto.note,
        },
        include: DOC_INCLUDE,
      });
      await audit(tx, access, {
        action: 'personnel.document_updated',
        entityType: 'MemberDocument',
        entityId: row.id,
        meta: { email: ctx.member.user.email, type: type.name, expiresOn },
      });
      return documentView(updated, today);
    });
  }

  async remove(access: Access, documentId: string) {
    let key: string | null = null;
    const result = await this.db.run(access, async (tx) => {
      const { row, ctx } = await this.one(tx, access, documentId, true);
      await tx.memberDocument.delete({ where: { id: row.id } });
      key = row.fileKey;
      await audit(tx, access, {
        action: 'personnel.document_deleted',
        entityType: 'MemberDocument',
        entityId: row.id,
        meta: { email: ctx.member.user.email, type: row.type.name },
      });
      return { deleted: true };
    });
    await this.files.remove([key]);
    return result;
  }

  /** Belgenin dosyasını yükler ya da değiştirir (JPEG, PNG, WebP ya da PDF). */
  async setFile(access: Access, documentId: string, file: UploadedFile | undefined) {
    if (!file || !file.buffer?.length) throw new BadRequestException('Dosya seçin.');
    if (file.size > maxPersonnelFileBytes()) throw new BadRequestException(tmsg('Dosya en fazla {mb} MB olabilir.', { mb: Math.round(maxPersonnelFileBytes() / 1024 / 1024) }));
    const kind = detectDocumentFile(file.buffer);
    if (!kind) throw new BadRequestException({ statusCode: 400, code: 'FILE_TYPE', message: 'Yalnızca PDF ya da JPEG, PNG, WebP görsel yüklenebilir.' });
    const today = todayDay();
    let key: string | null = null;
    let oldKey: string | null = null;
    let written = false;
    try {
      const result = await this.db.run(access, async (tx) => {
        const { row, ctx } = await this.one(tx, access, documentId, true);
        key = PersonnelFileStorage.keyFor(access.accountId, row.membershipId, randomUUID(), kind.ext);
        oldKey = row.fileKey;
        const updated = await tx.memberDocument.update({
          where: { id: row.id },
          data: { fileKey: key, fileName: safeFileName(file.originalname, kind.ext), fileMime: kind.mime, fileSize: file.size },
          include: DOC_INCLUDE,
        });
        await this.files.save(key, file.buffer);
        written = true;
        await audit(tx, access, {
          action: 'personnel.document_updated',
          entityType: 'MemberDocument',
          entityId: row.id,
          meta: { email: ctx.member.user.email, type: row.type.name, file: 'uploaded' },
        });
        return documentView(updated, today);
      });
      await this.files.remove([oldKey]);
      return result;
    } catch (e) {
      if (written) await this.files.remove([key]);
      throw e;
    }
  }

  async removeFile(access: Access, documentId: string) {
    const today = todayDay();
    let oldKey: string | null = null;
    const result = await this.db.run(access, async (tx) => {
      const { row, ctx } = await this.one(tx, access, documentId, true);
      oldKey = row.fileKey;
      const updated = await tx.memberDocument.update({
        where: { id: row.id },
        data: { fileKey: null, fileName: null, fileMime: null, fileSize: null },
        include: DOC_INCLUDE,
      });
      if (oldKey) {
        await audit(tx, access, {
          action: 'personnel.document_updated',
          entityType: 'MemberDocument',
          entityId: row.id,
          meta: { email: ctx.member.user.email, type: row.type.name, file: 'removed' },
        });
      }
      return documentView(updated, today);
    });
    await this.files.remove([oldKey]);
    return result;
  }

  /** Belge dosyası: özlük dosyasını görebilen yetkili ya da belgenin sahibi. */
  async file(access: Access, documentId: string) {
    const row = await this.db.run(access, async (tx) => {
      const doc = await tx.memberDocument.findUnique({ where: { id: documentId }, select: { membershipId: true, fileKey: true, fileMime: true, fileName: true } });
      if (!doc) throw new NotFoundException('Belge bulunamadı.');
      if (doc.membershipId !== access.membershipId) {
        const ctx = await loadPerson(tx, access, doc.membershipId);
        const rights = personRights(access, ctx);
        if (!rights.view) throw new NotFoundException('Belge bulunamadı.');
        if (!rights.fileView) throw new ForbiddenException('Bu kişinin belgelerini görme yetkiniz yok.');
      }
      return doc;
    });
    if (!row.fileKey) throw new NotFoundException('Bu belgeye dosya yüklenmemiş.');
    try {
      return { data: await this.files.read(row.fileKey), mimeType: row.fileMime ?? 'application/octet-stream', fileName: row.fileName ?? 'belge' };
    } catch {
      throw new NotFoundException('Belge dosyası bulunamadı.');
    }
  }

  // ---------------------------------------------------------------------------
  // Takip listesi
  // ---------------------------------------------------------------------------

  /**
   * Belge takibi: yetkilinin kapsadığı etkin çalışanların belgeleri, tür
   * başına en güncel belgeyle; zorunlu olup bulunmayan türler "eksik" satırı
   * olarak gelir. Varsayılan süzgeç dikkat isteyenlerdir (süresi dolan,
   * yaklaşan, eksik).
   */
  async tracking(access: Access, q: DocumentTrackingQueryDto) {
    const today = todayDay();
    return this.db.run(access, async (tx) => {
      const [members, branches, types] = await Promise.all([
        tx.membership.findMany({ where: { status: 'ACTIVE' }, include: PERSON_INCLUDE }),
        activeBranches(tx),
        tx.personnelDocumentType.findMany({ where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
      ]);
      const people = (members as PersonRow[])
        .map((m) => personCtx(access, m, branches))
        .filter((c) => covers(access, 'PERSONNEL_VIEW', c))
        .filter((c) => !q.q || matchesQuery(c.member, q.q))
        .filter((c) => !q.branchId || (!c.wp.all && c.wp.branches.some((b) => b.id === q.branchId)));
      const ids = people.map((c) => c.member.id);
      const docs = ids.length
        ? await tx.memberDocument.findMany({ where: { membershipId: { in: ids }, type: { archivedAt: null } }, include: DOC_INCLUDE })
        : [];
      const best = latestDocuments(docs);
      const shiftDays = await this.shiftDays(tx, ids, today, addDays(today, SHIFT_LOOKAHEAD_DAYS));
      type Row = {
        membershipId: string;
        personName: string;
        branches: string[];
        typeId: string;
        typeName: string;
        documentId: string | null;
        number: string | null;
        issuedOn: string | null;
        expiresOn: string | null;
        status: 'EXPIRED' | 'EXPIRING' | 'MISSING' | 'VALID' | 'NO_EXPIRY';
        daysLeft: number | null;
        hasFile: boolean;
        /** Önümüzdeki 30 günde bu belge geçerli olmadan çalışacağı ilk gün. */
        uncoveredShiftOn: string | null;
      };
      const rows: Row[] = [];
      for (const c of people) {
        const base = { membershipId: c.member.id, personName: c.member.user.fullName, branches: c.wp.all ? [] : c.wp.branches.map((b) => b.name) };
        const days = shiftDays.get(c.member.id) ?? [];
        for (const t of types) {
          if (q.typeId && t.id !== q.typeId) continue;
          const d = best.get(`${c.member.id}:${t.id}`);
          if (d) {
            const v = documentView(d, today);
            rows.push({ ...base, typeId: t.id, typeName: t.name, documentId: d.id, number: v.number, issuedOn: v.issuedOn, expiresOn: v.expiresOn, status: v.status, daysLeft: v.daysLeft, hasFile: v.hasFile, uncoveredShiftOn: daysWithoutDocument(v.expiresOn, days)[0] ?? null });
          } else if (t.required) {
            rows.push({ ...base, typeId: t.id, typeName: t.name, documentId: null, number: null, issuedOn: null, expiresOn: null, status: 'MISSING', daysLeft: null, hasFile: false, uncoveredShiftOn: daysWithoutDocument(undefined, days)[0] ?? null });
          }
        }
      }
      const summary = {
        expired: rows.filter((r) => r.status === 'EXPIRED').length,
        expiring: rows.filter((r) => r.status === 'EXPIRING').length,
        missing: rows.filter((r) => r.status === 'MISSING').length,
        valid: rows.filter((r) => r.status === 'VALID' || r.status === 'NO_EXPIRY').length,
        people: people.length,
      };
      const status = q.status ?? 'ATTENTION';
      const rank: Record<Row['status'], number> = { EXPIRED: 0, MISSING: 1, EXPIRING: 2, VALID: 3, NO_EXPIRY: 4 };
      const shown = rows
        .filter((r) => {
          if (status === 'ALL') return true;
          if (status === 'ATTENTION') return r.status === 'EXPIRED' || r.status === 'EXPIRING' || r.status === 'MISSING';
          if (status === 'VALID') return r.status === 'VALID' || r.status === 'NO_EXPIRY';
          return r.status === status;
        })
        .sort((a, b) => rank[a.status] - rank[b.status] || (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) || a.personName.localeCompare(b.personName, 'tr'));
      return { today, summary, rows: shown };
    });
  }

  /** Kişi başına, verilen günlerde (ikisi de dahil) başlayan vardiyaların şube saatine göre günleri. */
  private async shiftDays(tx: Tx, membershipIds: string[], from: string, to: string, branchId?: string) {
    const out = new Map<string, string[]>();
    if (!membershipIds.length || from > to) return out;
    // Şubelerin saat dilimi farklı olabilir: bir gün geniş okunur, gün şube saatiyle süzülür.
    const shifts = await tx.shift.findMany({
      where: { membershipId: { in: membershipIds }, branchId, startsAt: { gte: zonedInstant(addDays(from, -1), 0, 'UTC'), lt: zonedInstant(addDays(to, 2), 0, 'UTC') } },
      select: { membershipId: true, startsAt: true, branch: { select: { business: { select: { timezone: true } } } } },
    });
    for (const s of shifts) {
      const { day } = localClock(s.startsAt, s.branch.business.timezone);
      if (day < from || day > to) continue;
      const list = out.get(s.membershipId);
      if (list) list.push(day);
      else out.set(s.membershipId, [day]);
    }
    return out;
  }

  /**
   * Vardiya planının haftası için: bu şubede, çalışacağı gün zorunlu belgesi
   * dolmuş ya da hiç olmayan kişiler. Geçmiş günler sayılmaz; plan engellenmez,
   * yalnız söylenir. Özlük dosyasını göremediği kişi yetkiliye gelmez.
   */
  async shiftGaps(access: Access, q: DocumentShiftGapsQueryDto) {
    if (!isRealDay(q.weekStart)) throw new BadRequestException('Hafta başlangıcı geçersiz.');
    const today = todayDay();
    return this.db.run(access, async (tx) => {
      const last = addDays(q.weekStart, 6);
      const empty = { branchId: q.branchId, weekStart: q.weekStart, rows: [] as GapRow[] };
      const types = await tx.personnelDocumentType.findMany({ where: { archivedAt: null, required: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
      if (!types.length || last < today) return empty;
      const [members, branches] = await Promise.all([tx.membership.findMany({ where: { status: 'ACTIVE' }, include: PERSON_INCLUDE }), activeBranches(tx)]);
      const people = (members as PersonRow[]).map((m) => personCtx(access, m, branches)).filter((c) => covers(access, 'PERSONNEL_VIEW', c));
      const days = await this.shiftDays(tx, people.map((c) => c.member.id), q.weekStart > today ? q.weekStart : today, last, q.branchId);
      if (!days.size) return empty;
      const best = latestDocuments(await tx.memberDocument.findMany({ where: { membershipId: { in: [...days.keys()] }, typeId: { in: types.map((t) => t.id) } }, include: DOC_INCLUDE }));
      const rows: GapRow[] = [];
      for (const c of people) {
        const mine = days.get(c.member.id);
        if (!mine) continue;
        for (const t of types) {
          const d = best.get(`${c.member.id}:${t.id}`);
          const expiresOn = d ? (d.expiresOn ? isoDay(d.expiresOn) : null) : undefined;
          const bad = daysWithoutDocument(expiresOn, mine);
          if (bad.length) rows.push({ membershipId: c.member.id, personName: c.member.user.fullName, typeId: t.id, typeName: t.name, expiresOn: expiresOn ?? null, days: bad });
        }
      }
      rows.sort((a, b) => a.days[0].localeCompare(b.days[0]) || a.personName.localeCompare(b.personName, 'tr'));
      return { ...empty, rows };
    });
  }

  // ---------------------------------------------------------------------------
  // Bitiş bildirimi (zamanlayıcı)
  // ---------------------------------------------------------------------------

  /**
   * Bir hesapta süresi yaklaşan ve dolan belgeler için bildirim. Her belge,
   * her bitiş tarihi için en fazla bir "yaklaşıyor" ve bir "doldu" bildirimi
   * üretir; bitiş tarihi değişirse (belge yenilenirse) yeniden uyarılır.
   * Alıcılar: kişinin özlük dosyasını görebilen yöneticiler ve kişinin kendisi.
   */
  async notifyAccount(accountId: string, now = new Date()): Promise<number> {
    const today = todayDay(now);
    return this.db.run({ accountId }, async (tx) => {
      const docs = await tx.memberDocument.findMany({
        where: { expiresOn: { not: null }, type: { archivedAt: null }, membership: { status: 'ACTIVE' } },
        include: { ...DOC_INCLUDE, membership: { select: { id: true, user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } } } },
        take: 5000,
      });
      if (!docs.length) return 0;
      // Aynı türden daha geç biten (ya da süresiz) belgesi olan kişinin eski belgesi için uyarılmaz.
      const latest = new Map<string, Date | null>();
      const all = await tx.memberDocument.findMany({
        where: { membershipId: { in: [...new Set(docs.map((d) => d.membershipId))] }, type: { archivedAt: null } },
        select: { membershipId: true, typeId: true, expiresOn: true },
      });
      for (const d of all) {
        const key = `${d.membershipId}:${d.typeId}`;
        const prev = latest.get(key);
        if (prev === undefined || (prev !== null && (d.expiresOn === null || d.expiresOn > prev))) latest.set(key, d.expiresOn);
      }
      let accesses: Access[] | null = null;
      let branches: Awaited<ReturnType<typeof activeBranches>> | null = null;
      let sent = 0;
      for (const d of docs) {
        const newest = latest.get(`${d.membershipId}:${d.typeId}`);
        if (newest === null || (newest && d.expiresOn && newest > d.expiresOn)) continue;
        const expiresOn = isoDay(d.expiresOn!);
        const st = documentStatus(expiresOn, d.type.warnDays, today);
        const stage = st.status === 'EXPIRED' ? 'EXPIRED' : st.status === 'EXPIRING' ? 'EXPIRING' : null;
        if (!stage) continue;
        const already = stage === 'EXPIRED' ? d.expiredNotifiedFor : d.warnNotifiedFor;
        if (already && isoDay(already) === expiresOn) continue;
        accesses ??= await memberAccesses(tx, accountId);
        branches ??= await activeBranches(tx);
        const wp = expandUnits(d.membership.units, branches);
        const managers = accesses.filter((a) => a.membershipId !== d.membershipId && coversPerson(a, 'PERSONNEL_VIEW', wp)).map((a) => a.membershipId);
        const name = d.membership.user.fullName;
        const daysLeft = st.daysLeft;
        // Yöneticiye ve kişiye giden başlık; belge türü adı kullanıcı verisidir.
        const managerTitle = (lang: Lang) =>
          stage === 'EXPIRED'
            ? t(lang, '{ad}: {belge} belgesinin süresi doldu', { ad: name, belge: d.type.name })
            : daysLeft === 0
              ? t(lang, '{ad}: {belge} belgesinin süresi bugün doluyor', { ad: name, belge: d.type.name })
              : t(lang, '{ad}: {belge} belgesinin süresi {gun} gün sonra doluyor', { ad: name, belge: d.type.name, gun: daysLeft });
        const ownTitle = (lang: Lang) =>
          stage === 'EXPIRED'
            ? t(lang, '{belge} belgenizin süresi doldu', { belge: d.type.name })
            : daysLeft === 0
              ? t(lang, '{belge} belgenizin süresi bugün doluyor', { belge: d.type.name })
              : t(lang, '{belge} belgenizin süresi {gun} gün sonra doluyor', { belge: d.type.name, gun: daysLeft });
        const kind = stage === 'EXPIRED' ? 'PERSONNEL_DOCUMENT_EXPIRED' : 'PERSONNEL_DOCUMENT_EXPIRING';
        const body = (lang: Lang) => t(lang, 'Bitiş tarihi: {tarih}', { tarih: expiresOn.split('-').reverse().join('.') });
        sent += await this.notifications.notifyLocalized(tx, accountId, {
          kind,
          title: managerTitle,
          body,
          entityType: 'MEMBER',
          entityId: d.membershipId,
          link: `/panel/kisiler/${d.membershipId}?sekme=belgeler`,
          recipients: managers,
        });
        sent += await this.notifications.notifyLocalized(tx, accountId, {
          kind,
          title: ownTitle,
          body,
          entityType: 'MEMBER',
          entityId: d.membershipId,
          link: '/m/dosyam',
          recipients: [d.membershipId],
        });
        await tx.memberDocument.update({
          where: { id: d.id },
          data: stage === 'EXPIRED' ? { expiredNotifiedFor: d.expiresOn, warnNotifiedFor: d.expiresOn } : { warnNotifiedFor: d.expiresOn },
        });
      }
      return sent;
    }, { timeoutMs: 30_000 });
  }

  /** Zamanlayıcı: bitiş tarihli belgesi olan bütün hesaplar. Bir hesaptaki hata diğerlerini durdurmaz. */
  async notifyDue(now = new Date()): Promise<number> {
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT personnel_document_account_ids AS id FROM personnel_document_account_ids()`),
    );
    let sent = 0;
    for (const { id } of rows) {
      try {
        sent += await this.notifyAccount(id, now);
      } catch (e) {
        this.logger.error(`Belge bitiş bildirimi gönderilemedi (${id}): ${(e as Error).message}`);
      }
    }
    return sent;
  }
}
