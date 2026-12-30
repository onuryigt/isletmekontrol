/**
 * Kişinin kendi dosyası ve düzeltme istekleri (39. aşama).
 *
 * Çalışan kendi özlük bilgilerini doğrudan değiştiremez: düzeltme gönderir,
 * yetkili yönetici onaylayınca karta işlenir. Davet kabul edilirken
 * doldurulan bilgiler de aynı kuyruğa düşer. Kimlik numarası, IBAN ve hesap
 * numarası bekleyen istekte de şifreli durur; karar verilince istekten
 * silinir.
 */
import { t, type Lang } from '../i18n/dictionary';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { membersCoveringPerson } from '../notifications/recipients';
import { activeBranches } from '../workforce/workplace';
import { maskIban, maskTail, sealField, tryOpenField } from './field-crypto';
import { covers, loadPerson, PERSON_INCLUDE, personCtx, PersonCtx, PersonRow, personRights, personView, todayDay } from './person';
import { ApproveChangeDto, ChangeQueryDto } from './personnel.dto';
import { documentView } from './personnel-documents.service';
import { recordView } from './personnel-records.service';
import { profileView, writeProfile } from './personnel.service';
import {
  FIELD_LABELS,
  parseProfileInput,
  PLAIN_FIELDS,
  PlainField,
  plainToData,
  PlainValues,
  ProfileInputDto,
  SENSITIVE_COLUMN,
  SENSITIVE_FIELDS,
  SensitiveField,
  SensitiveValues,
} from './profile-fields';
import { isoDay } from './validators';
import { labelText } from '../i18n/label-text';

type ChangeRow = NonNullable<Awaited<ReturnType<Tx['memberProfileChange']['findUnique']>>>;
type ProfileRow = NonNullable<Awaited<ReturnType<Tx['memberProfile']['findUnique']>>>;

const DOC_INCLUDE = { type: { select: { name: true, warnDays: true, hasExpiry: true, archivedAt: true } } } as const;

const maskOf = (field: SensitiveField, value: string | null) =>
  value === null ? null : field === 'iban' ? maskIban(value) : maskTail(value, field === 'nationalId' ? 2 : 4);

/** Karttaki düz alanın karşılaştırılabilir hali (tarih gün metni olur). */
function currentPlain(profile: ProfileRow | null, field: PlainField): string | number | null {
  const v = profile ? (profile as Record<string, unknown>)[field] : null;
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return isoDay(v);
  return v as string | number;
}

@Injectable()
export class ProfileChangesService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Şifreli hassas değerler
  // ---------------------------------------------------------------------------

  private seal(accountId: string, changeId: string, sensitive: SensitiveValues): string | null {
    if (!Object.keys(sensitive).length) return null;
    return sealField({ accountId, ownerId: changeId, field: 'change' }, JSON.stringify(sensitive));
  }

  private open(accountId: string, change: { id: string; sensitiveEnc: string | null }): SensitiveValues {
    if (!change.sensitiveEnc) return {};
    const raw = tryOpenField({ accountId, ownerId: change.id, field: 'change' }, change.sensitiveEnc);
    if (raw === null) return {};
    try {
      return JSON.parse(raw) as SensitiveValues;
    } catch {
      return {};
    }
  }

  // ---------------------------------------------------------------------------
  // Görünüm
  // ---------------------------------------------------------------------------

  /**
   * İsteğin yanıttaki hali. Bekleyen istekte her alanın eski ve yeni değeri
   * gelir; hassas alanlar maskelidir (`reveal` ile açık). Karar verilmiş
   * istekte yalnızca alan adları kalır.
   */
  private view(accountId: string, change: ChangeRow, profile: ProfileRow | null, reveal = false) {
    const pending = change.status === 'PENDING';
    const plain = (change.changes ?? {}) as PlainValues;
    const sensitive = pending ? this.open(accountId, change) : {};
    const items = pending
      ? [
          ...PLAIN_FIELDS.filter((f) => f in plain).map((f) => ({
            field: f as string,
            label: labelText(FIELD_LABELS[f]),
            sensitive: false,
            from: currentPlain(profile, f),
            to: plain[f] ?? null,
          })),
          ...SENSITIVE_FIELDS.filter((f) => change.sensitiveFields.includes(f)).map((f) => {
            const next = sensitive[f] ?? null;
            const current = tryOpenField({ accountId, ownerId: change.membershipId, field: f }, profile?.[SENSITIVE_COLUMN[f]] ?? null);
            return {
              field: f as string,
              label: labelText(FIELD_LABELS[f]),
              sensitive: true,
              from: reveal ? current : maskOf(f, current),
              to: reveal ? next : maskOf(f, next),
              /** Alan temizlenmek isteniyor. */
              clears: next === null,
            };
          }),
        ]
      : [];
    const label = (f: string) => labelText(FIELD_LABELS[f as PlainField | SensitiveField]) ?? f;
    return {
      id: change.id,
      membershipId: change.membershipId,
      source: change.source,
      status: change.status,
      note: change.note,
      fields: change.fields.map((f) => ({ field: f, label: label(f), sensitive: (SENSITIVE_FIELDS as readonly string[]).includes(f) })),
      appliedFields: change.appliedFields.map((f) => ({ field: f, label: label(f) })),
      items,
      createdAt: change.createdAt,
      updatedAt: change.updatedAt,
      decidedAt: change.decidedAt,
      decidedByName: change.decidedByName,
      decisionNote: change.decisionNote,
    };
  }

  // ---------------------------------------------------------------------------
  // Kişinin kendi dosyası
  // ---------------------------------------------------------------------------

  /**
   * "Dosyam": kişinin kendi kartı, özlük bilgileri (hassas alanlar maskeli),
   * belgeleri, kendisine açık kayıtlar, bekleyen düzeltmesi ve son karar.
   * Kişiye açık kayıtlar ilk görüldüğünde "görüldü" olarak işaretlenir.
   */
  async myFile(access: Access) {
    const today = todayDay();
    return this.db.run(access, async (tx) => {
      const ctx = await loadPerson(tx, access, access.membershipId);
      const id = ctx.member.id;
      const [profile, docs, required, records, pending, last] = await Promise.all([
        tx.memberProfile.findUnique({ where: { membershipId: id } }),
        tx.memberDocument.findMany({ where: { membershipId: id }, include: DOC_INCLUDE, orderBy: [{ expiresOn: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }] }),
        tx.personnelDocumentType.findMany({ where: { archivedAt: null, required: true }, orderBy: { sortOrder: 'asc' } }),
        tx.memberRecord.findMany({ where: { membershipId: id, visibleToMember: true }, orderBy: [{ occurredOn: 'desc' }, { createdAt: 'desc' }], take: 200 }),
        tx.memberProfileChange.findFirst({ where: { membershipId: id, status: 'PENDING' } }),
        tx.memberProfileChange.findFirst({ where: { membershipId: id, status: { in: ['APPROVED', 'REJECTED'] } }, orderBy: { decidedAt: 'desc' } }),
      ]);
      const unseen = records.filter((r) => !r.seenAt).map((r) => r.id);
      if (unseen.length) await tx.memberRecord.updateMany({ where: { id: { in: unseen } }, data: { seenAt: new Date() } });
      const have = new Set(docs.map((d) => d.typeId));
      return {
        person: personView(ctx, today),
        profile: profileView(access.accountId, id, profile, today),
        documents: docs.map((d) => documentView(d, today)),
        missingDocuments: required.filter((t) => !have.has(t.id)).map((t) => ({ typeId: t.id, typeName: t.name })),
        records: records.map((r) => ({ ...recordView(r), isNew: !r.seenAt })),
        pendingChange: pending ? this.view(access.accountId, pending, profile) : null,
        lastDecision: last ? this.view(access.accountId, last, profile) : null,
      };
    });
  }

  /**
   * Girdiden, karttaki değerden farklı olan alanları ayırır. Hassas alanlar
   * karttaki şifreli değer açılarak karşılaştırılır.
   */
  private diff(accountId: string, membershipId: string, profile: ProfileRow | null, plain: PlainValues, sensitive: SensitiveValues) {
    const outPlain: PlainValues = {};
    for (const f of PLAIN_FIELDS) {
      if (!(f in plain)) continue;
      const next = plain[f] ?? null;
      if (next !== currentPlain(profile, f)) outPlain[f] = next;
    }
    const outSensitive: SensitiveValues = {};
    for (const f of SENSITIVE_FIELDS) {
      if (sensitive[f] === undefined) continue;
      const sealed = profile?.[SENSITIVE_COLUMN[f]] ?? null;
      const current = tryOpenField({ accountId, ownerId: membershipId, field: f }, sealed);
      if ((sensitive[f] ?? null) !== current || (sealed && current === null)) outSensitive[f] = sensitive[f] ?? null;
    }
    return { plain: outPlain, sensitive: outSensitive };
  }

  /** Yeni bekleyen istek geldiğinde: kişinin özlük dosyasını düzenleyebilen yöneticilere bildirim. */
  private async notifySubmitted(tx: Tx, accountId: string, membershipId: string, name: string, source: 'SELF' | 'INVITATION', count: number) {
    const managers = (await membersCoveringPerson(tx, accountId, 'PERSONNEL_MANAGE', membershipId)).filter((id) => id !== membershipId);
    if (!managers.length) return;
    await this.notifications.notifyLocalized(tx, accountId, {
      kind: 'PERSONNEL_CHANGE_SUBMITTED',
      title: (lang) => source === 'INVITATION' ? t(lang, '{ad} özlük bilgilerini doldurdu', { ad: name }) : t(lang, '{ad} özlük bilgilerinde düzeltme istedi', { ad: name }),
      body: (lang) => t(lang, '{adet} alan onayınızı bekliyor.', { adet: count }),
      entityType: 'MEMBER',
      entityId: membershipId,
      link: `/panel/kisiler/${membershipId}?sekme=ozluk`,
      recipients: managers,
    });
  }

  /**
   * Bekleyen isteği oluşturur ya da var olanla birleştirir (aynı alan yeniden
   * gönderilirse son değer geçerlidir). Karttaki değerle aynı olan alanlar
   * isteğe girmez.
   */
  private async upsertPending(
    tx: Tx,
    accountId: string,
    membershipId: string,
    plainIn: PlainValues,
    sensitiveIn: SensitiveValues,
    note: string | null | undefined,
    source: 'SELF' | 'INVITATION',
  ): Promise<{ change: ChangeRow; created: boolean; profile: ProfileRow | null } | null> {
    // Aynı kişinin eşzamanlı iki gönderimi tek isteğe düşsün.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM memberships WHERE id = ${membershipId}::uuid FOR UPDATE`);
    const [profile, existing] = await Promise.all([
      tx.memberProfile.findUnique({ where: { membershipId } }),
      tx.memberProfileChange.findFirst({ where: { membershipId, status: 'PENDING' } }),
    ]);
    const mergedPlain: PlainValues = { ...((existing?.changes ?? {}) as PlainValues), ...plainIn };
    const mergedSensitive: SensitiveValues = { ...(existing ? this.open(accountId, existing) : {}), ...sensitiveIn };
    const { plain, sensitive } = this.diff(accountId, membershipId, profile, mergedPlain, mergedSensitive);
    const fields = [...Object.keys(plain), ...Object.keys(sensitive)];
    if (!fields.length) {
      if (existing) {
        await tx.memberProfileChange.update({ where: { id: existing.id }, data: { status: 'CANCELLED', changes: {}, sensitiveEnc: null } });
      }
      return null;
    }
    const id = existing?.id ?? randomUUID();
    const data = {
      changes: plain as Prisma.InputJsonValue,
      sensitiveEnc: this.seal(accountId, id, sensitive),
      sensitiveFields: Object.keys(sensitive),
      fields,
      ...(note === undefined ? {} : { note }),
    };
    const change = existing
      ? await tx.memberProfileChange.update({ where: { id }, data })
      : await tx.memberProfileChange.create({ data: { id, accountId, membershipId, source, ...data, note: note ?? null } });
    return { change, created: !existing, profile };
  }

  /** Kişi kendi bilgilerinde düzeltme ister. */
  async submit(access: Access, dto: ProfileInputDto & { note?: string | null }) {
    const today = todayDay();
    return this.db.run(access, async (tx) => {
      const ctx = await loadPerson(tx, access, access.membershipId);
      const id = ctx.member.id;
      const current = await tx.memberProfile.findUnique({ where: { membershipId: id }, select: { nationality: true } });
      const { plain, sensitive } = parseProfileInput(dto, today, current?.nationality);
      if (!Object.keys(plain).length && !Object.keys(sensitive).length) throw new BadRequestException('Düzeltmek istediğiniz en az bir alanı doldurun.');
      const result = await this.upsertPending(tx, access.accountId, id, plain, sensitive, dto.note, 'SELF');
      if (!result) throw new BadRequestException('Gönderdiğiniz bilgiler dosyanızdakiyle aynı; değişiklik yok.');
      await audit(tx, access, {
        action: 'personnel.change_submitted',
        entityType: 'MemberProfileChange',
        entityId: result.change.id,
        // Yalnızca alan adları: değerler kayda yazılmaz.
        meta: { email: ctx.member.user.email, fields: result.change.fields, source: 'SELF' },
      });
      if (result.created) await this.notifySubmitted(tx, access.accountId, id, ctx.member.user.fullName, 'SELF', result.change.fields.length);
      return this.view(access.accountId, result.change, result.profile);
    });
  }

  /** Kişi bekleyen düzeltmesini geri çeker. */
  async withdraw(access: Access) {
    return this.db.run(access, async (tx) => {
      const pending = await tx.memberProfileChange.findFirst({ where: { membershipId: access.membershipId, status: 'PENDING' } });
      if (!pending) throw new NotFoundException('Bekleyen bir düzeltme isteğiniz yok.');
      await tx.memberProfileChange.update({ where: { id: pending.id }, data: { status: 'CANCELLED', changes: {}, sensitiveEnc: null } });
      await audit(tx, access, {
        action: 'personnel.change_decided',
        entityType: 'MemberProfileChange',
        entityId: pending.id,
        meta: { decision: 'CANCELLED', fields: pending.fields },
      });
      return { cancelled: true };
    });
  }

  /**
   * Davet kabul edilirken doldurulan özlük bilgileri: karta doğrudan
   * yazılmaz, yönetici onayına düşer. Çağıran işlemin içinde çalışır.
   */
  async createFromInvitation(tx: Tx, accountId: string, membershipId: string, fullName: string, dto: ProfileInputDto): Promise<boolean> {
    const { plain, sensitive } = parseProfileInput(dto, todayDay(), null);
    // Boş bırakılan alanlar istek sayılmaz.
    for (const k of Object.keys(plain) as PlainField[]) if (plain[k] === null) delete plain[k];
    for (const k of Object.keys(sensitive) as SensitiveField[]) if (sensitive[k] === null) delete sensitive[k];
    if (!Object.keys(plain).length && !Object.keys(sensitive).length) return false;
    const result = await this.upsertPending(tx, accountId, membershipId, plain, sensitive, null, 'INVITATION');
    if (!result) return false;
    if (result.created) await this.notifySubmitted(tx, accountId, membershipId, fullName, 'INVITATION', result.change.fields.length);
    return true;
  }

  // ---------------------------------------------------------------------------
  // Yönetici: onay kuyruğu
  // ---------------------------------------------------------------------------

  /** Yetkilinin kapsadığı kişilerin düzeltme istekleri (varsayılan: bekleyenler). */
  async list(access: Access, q: ChangeQueryDto) {
    const today = todayDay();
    const status = q.status ?? 'PENDING';
    return this.db.run(access, async (tx) => {
      const rows = await tx.memberProfileChange.findMany({
        where: {
          ...(status === 'ALL' ? { status: { not: 'CANCELLED' as const } } : { status: status as ChangeRow['status'] }),
          ...(q.membershipId ? { membershipId: q.membershipId } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
      if (!rows.length) return { changes: [] };
      const ids = [...new Set(rows.map((r) => r.membershipId))];
      const [members, branches, profiles] = await Promise.all([
        tx.membership.findMany({ where: { id: { in: ids } }, include: PERSON_INCLUDE }),
        activeBranches(tx),
        tx.memberProfile.findMany({ where: { membershipId: { in: ids } } }),
      ]);
      const ctxOf = new Map((members as PersonRow[]).map((m) => [m.id, personCtx(access, m, branches)]));
      const profileOf = new Map(profiles.map((p) => [p.membershipId, p]));
      const changes = rows
        .map((r) => ({ r, ctx: ctxOf.get(r.membershipId) }))
        .filter((x): x is { r: ChangeRow; ctx: PersonCtx } => !!x.ctx && this.canSee(access, x.ctx))
        .map(({ r, ctx }) => {
          const rights = personRights(access, ctx);
          return {
            ...this.view(access.accountId, r, profileOf.get(r.membershipId) ?? null),
            person: { id: ctx.member.id, fullName: ctx.member.user.fullName, roleName: ctx.member.role.name, state: personView(ctx, today).state },
            can: { decide: rights.fileManage, decideSensitive: rights.sensitiveManage, reveal: rights.sensitive },
          };
        });
      return { changes };
    });
  }

  /** İstekleri özlük dosyasını görebilen yetkili görür; kendi isteğini yönetici kuyruğunda yalnızca hesap sahibi görür. */
  private canSee(access: Access, ctx: PersonCtx): boolean {
    return covers(access, 'PERSONNEL_VIEW', ctx) && !ctx.selfBlocked;
  }

  private async one(tx: Tx, access: Access, id: string) {
    const change = await tx.memberProfileChange.findUnique({ where: { id } });
    if (!change) throw new NotFoundException('Düzeltme isteği bulunamadı.');
    const ctx = await loadPerson(tx, access, change.membershipId);
    if (!this.canSee(access, ctx)) throw new NotFoundException('Düzeltme isteği bulunamadı.');
    return { change, ctx, rights: personRights(access, ctx) };
  }

  /** Tek istek; `reveal` hassas alanların eski ve yeni değerini açık verir (yetki ister, kayda geçer). */
  async get(access: Access, id: string, reveal: boolean) {
    return this.db.run(access, async (tx) => {
      const { change, ctx, rights } = await this.one(tx, access, id);
      if (reveal && !rights.sensitive) throw new ForbiddenException('Kimlik numarası ve banka bilgilerini açık görme yetkiniz yok.');
      const profile = await tx.memberProfile.findUnique({ where: { membershipId: change.membershipId } });
      if (reveal && change.status === 'PENDING' && change.sensitiveFields.length) {
        await audit(tx, access, {
          action: 'personnel.sensitive_viewed',
          entityType: 'Membership',
          entityId: change.membershipId,
          meta: { email: ctx.member.user.email, fields: change.sensitiveFields, changeId: change.id },
        });
      }
      return this.view(access.accountId, change, profile, reveal);
    });
  }

  /**
   * Onay: seçilen alanlar (verilmezse tümü) karta işlenir.
   *
   *  - Hassas alanları yalnızca PERSONNEL_SENSITIVE izni olan yetkili onaylar.
   *    İzni olmayan yetkili düz alanları onaylar; hassas alanlar yeni bir
   *    bekleyen istekte, yetkili birinin kararını bekler.
   *  - Seçilmeyen düz alanlar işlenmez (reddedilmiş sayılır).
   */
  async approve(access: Access, id: string, dto: ApproveChangeDto) {
    return this.db.run(access, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM member_profile_changes WHERE id = ${id}::uuid FOR UPDATE`);
      const { change, ctx, rights } = await this.one(tx, access, id);
      if (!rights.fileManage) {
        throw new ForbiddenException(ctx.self ? 'Kendi düzeltme isteğinizi onaylayamazsınız.' : 'Bu kişinin özlük dosyasını düzenleme yetkiniz yok.');
      }
      if (change.status !== 'PENDING') throw new ConflictException('Bu istek için daha önce karar verilmiş.');
      const plainAll = (change.changes ?? {}) as PlainValues;
      const sensitiveAll = this.open(access.accountId, change);
      if (change.sensitiveFields.some((f) => !(f in sensitiveAll))) {
        throw new ConflictException('İstekteki şifreli alanlar açılamadı. Kişiden düzeltmeyi yeniden göndermesini isteyin.');
      }
      const known = new Set(change.fields);
      const selected = dto.fields ? [...new Set(dto.fields)] : change.fields;
      const unknown = selected.filter((f) => !known.has(f));
      if (unknown.length) throw new BadRequestException('Seçilen alanlardan biri bu istekte yok.');
      if (!selected.length) throw new BadRequestException('Onaylanacak en az bir alan seçin.');
      const isSensitive = (f: string) => (SENSITIVE_FIELDS as readonly string[]).includes(f);
      if (dto.fields && selected.some(isSensitive) && !rights.sensitiveManage) {
        throw new ForbiddenException('Kimlik numarası ve banka bilgilerini onaylama yetkiniz yok.');
      }
      const applied = selected.filter((f) => !isSensitive(f) || rights.sensitiveManage);
      // Yetkisi yetmediği için karar veremediği hassas alanlar beklemeye devam eder.
      const carried = rights.sensitiveManage ? [] : change.sensitiveFields.filter((f) => !applied.includes(f));
      if (!applied.length) {
        throw new ForbiddenException('Bu istekte yalnızca kimlik ve banka bilgileri var; onaylamak için hassas veri yetkisi gerekir.');
      }
      const plain: PlainValues = {};
      for (const f of PLAIN_FIELDS) if (applied.includes(f) && f in plainAll) plain[f] = plainAll[f] ?? null;
      const sensitive: SensitiveValues = {};
      for (const f of SENSITIVE_FIELDS) if (applied.includes(f) && f in sensitiveAll) sensitive[f] = sensitiveAll[f] ?? null;
      await writeProfile(tx, access.accountId, change.membershipId, plainToData(plain), sensitive, access.userId);
      const me = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
      const updated = await tx.memberProfileChange.update({
        where: { id },
        data: {
          status: 'APPROVED',
          appliedFields: applied,
          fields: change.fields.filter((f) => !carried.includes(f)),
          sensitiveFields: change.sensitiveFields.filter((f) => !carried.includes(f)),
          changes: {},
          sensitiveEnc: null,
          decidedById: access.userId,
          decidedByName: me?.fullName ?? null,
          decidedAt: new Date(),
          decisionNote: dto.note ?? null,
        },
      });
      let carriedId: string | null = null;
      if (carried.length) {
        carriedId = randomUUID();
        const rest: SensitiveValues = {};
        for (const f of carried as SensitiveField[]) rest[f] = sensitiveAll[f] ?? null;
        await tx.memberProfileChange.create({
          data: {
            id: carriedId,
            accountId: access.accountId,
            membershipId: change.membershipId,
            source: change.source,
            note: change.note,
            changes: {},
            sensitiveEnc: this.seal(access.accountId, carriedId, rest),
            sensitiveFields: carried,
            fields: carried,
          },
        });
      }
      const declined = change.fields.filter((f) => !applied.includes(f) && !carried.includes(f));
      await audit(tx, access, {
        action: 'personnel.change_decided',
        entityType: 'MemberProfileChange',
        entityId: id,
        meta: { email: ctx.member.user.email, decision: 'APPROVED', applied, declined, carried },
      });
      await audit(tx, access, {
        action: 'personnel.profile_updated',
        entityType: 'Membership',
        entityId: change.membershipId,
        meta: { email: ctx.member.user.email, fields: applied, changeId: id },
      });
      if (!ctx.self) {
        const label = (lang: Lang) => (f: string) => (FIELD_LABELS[f as PlainField | SensitiveField] ? t(lang, FIELD_LABELS[f as PlainField | SensitiveField]) : f);
        await this.notifications.notifyLocalized(tx, access.accountId, {
          kind: 'PERSONNEL_CHANGE_APPROVED',
          title: (lang) => t(lang, 'Özlük bilgileriniz güncellendi'),
          body: (lang) =>
            t(lang, 'Onaylanan: {alanlar}.', { alanlar: applied.map(label(lang)).join(', ') }) +
            (declined.length ? ` ${t(lang, 'İşlenmeyen: {alanlar}.', { alanlar: declined.map(label(lang)).join(', ') })}` : '') +
            (carried.length ? ` ${t(lang, 'Onay bekleyen: {alanlar}.', { alanlar: carried.map(label(lang)).join(', ') })}` : ''),
          entityType: 'MEMBER',
          entityId: change.membershipId,
          link: '/m/dosyam',
          recipients: [change.membershipId],
        });
      }
      const profile = await tx.memberProfile.findUnique({ where: { membershipId: change.membershipId } });
      return { change: this.view(access.accountId, updated, profile), applied, declined, carried, carriedChangeId: carriedId };
    });
  }

  /** Ret: neden zorunlu; istekteki değerler silinir, alan adları kalır. */
  async reject(access: Access, id: string, note: string) {
    return this.db.run(access, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM member_profile_changes WHERE id = ${id}::uuid FOR UPDATE`);
      const { change, ctx, rights } = await this.one(tx, access, id);
      if (!rights.fileManage) {
        throw new ForbiddenException(ctx.self ? 'Kendi düzeltme isteğinize karar veremezsiniz.' : 'Bu kişinin özlük dosyasını düzenleme yetkiniz yok.');
      }
      if (change.status !== 'PENDING') throw new ConflictException('Bu istek için daha önce karar verilmiş.');
      const me = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
      const updated = await tx.memberProfileChange.update({
        where: { id },
        data: {
          status: 'REJECTED',
          changes: {},
          sensitiveEnc: null,
          decidedById: access.userId,
          decidedByName: me?.fullName ?? null,
          decidedAt: new Date(),
          decisionNote: note,
        },
      });
      await audit(tx, access, {
        action: 'personnel.change_decided',
        entityType: 'MemberProfileChange',
        entityId: id,
        meta: { email: ctx.member.user.email, decision: 'REJECTED', fields: change.fields },
      });
      if (!ctx.self) {
        await this.notifications.notifyLocalized(tx, access.accountId, {
          kind: 'PERSONNEL_CHANGE_REJECTED',
          title: (lang) => t(lang, 'Özlük düzeltme isteğiniz kabul edilmedi'),
          body: (lang) => t(lang, 'Neden: {neden}', { neden: note }),
          entityType: 'MEMBER',
          entityId: change.membershipId,
          link: '/m/dosyam',
          recipients: [change.membershipId],
        });
      }
      const profile = await tx.memberProfile.findUnique({ where: { membershipId: change.membershipId } });
      return this.view(access.accountId, updated, profile);
    });
  }
}

