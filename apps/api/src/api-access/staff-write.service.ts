/**
 * Dış programın (insan kaynakları, bordro) kasa personelini kendi koduyla
 * yazması (docs/sozlesme/dis-personel.md).
 *
 * Anahtar, onu açan kişinin o anki yetkisiyle ve kendi şube kapsamıyla çalışır;
 * kurallar paneldekilerle aynıdır, aynı servisler çağrılır. Yalnız e-postasız
 * kasa personeli yazılır: panele giren kişiye dokunulmaz, PIN verilmez. Her kişi
 * kendi işleminde yazılır, yapılamayan satır ötekileri durdurmaz. İkinci kez
 * gönderilen satır kodla bulunur ve değişmediyse yazılmaz.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import type { Access } from '../access/access';
import { AccessService } from '../access/access.service';
import { managesMember } from '../access/member-visibility';
import { audit } from '../audit/audit';
import type { Tx } from '../db/prisma.service';
import { currentRequestMeta, requestMetaStorage } from '../db/request-context';
import { requestLanguage } from '../i18n/language';
import { loginTypeOf } from '../members/login-type';
import { MembersService } from '../members/members.service';
import { tillRoleCheck } from '../members/till-rules';
import { externalCodeUsed, TillStaffService } from '../members/till-staff.service';
import { coversWhole } from '../personnel/person';
import { PersonnelService } from '../personnel/personnel.service';
import { isoDay } from '../personnel/validators';
import { describeError, validateBody } from '../pos-hub/source-events';
import { ApiKeyContext } from './api-key.guard';
import { type ExternalStaffDto, WriteStaffDto } from './staff-write.dto';
import { DataApiService } from './v1.service';

export const mayWriteStaff = (access: Access) => access.has('MEMBER_MANAGE') && access.has('POS_MANAGE');

const PERSON = {
  user: { select: { fullName: true, tillAccountId: true } },
  units: { select: { businessId: true, branchId: true, branch: { select: { businessId: true, archivedAt: true } } } },
  externalCode: { select: { code: true } },
} satisfies Prisma.MembershipInclude;
type Person = Prisma.MembershipGetPayload<{ include: typeof PERSON }>;
type Status = 'CREATED' | 'UPDATED' | 'UNCHANGED';

interface RowResult {
  externalId: string;
  id?: string;
  status: Status | 'FAILED';
  code?: string;
  message?: string;
}
/** İsteğin yetkisi: anahtarı açan kişi ve anahtarın şubeleri (`null`: hepsi). */
interface Caller {
  access: Access;
  scope: ReadonlySet<string> | null;
}

const missing = () => new NotFoundException({ statusCode: 404, code: 'MEMBER_NOT_FOUND', message: 'Kişi bulunamadı.' });
const sameSet = (a: string[], b: (string | null)[]) => a.length === b.length && a.every((x) => b.includes(x));

@Injectable()
export class StaffWriteService {
  constructor(
    private readonly api: DataApiService,
    private readonly accesses: AccessService,
    private readonly till: TillStaffService,
    private readonly members: MembersService,
    private readonly personnel: PersonnelService,
  ) {}

  /** Kasa personeline verilebilen roller. */
  roles(key: ApiKeyContext) {
    return this.as(key, async ({ access }) => {
      const lang = await requestLanguage();
      return this.api.run(key, ['POS'], async (tx) => {
        const rows = await tx.role.findMany({ where: { isOwner: false }, include: { permissions: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
        return { roles: rows.filter((r) => tillRoleCheck(access, r, lang).allowed).map((r) => ({ id: r.id, name: r.name })) };
      });
    });
  }

  async write(key: ApiKeyContext, body: unknown) {
    const { staff } = await validateBody(WriteStaffDto, body);
    return this.as(key, async (by) => {
      const known = await this.api.run(key, ['POS'], (tx) => this.find(tx, { externalCode: { code: { in: staff.map((r) => r.externalId) } } }));
      const byCode = new Map(known.map((p) => [p.externalCode!.code, p]));
      const results: RowResult[] = [];
      for (const row of staff) {
        try {
          results.push({ externalId: row.externalId, ...(await this.one(key, by, row, byCode.get(row.externalId))) });
        } catch (e) {
          const { code, message, status } = describeError(e);
          // Beklenmeyen hata satırın sonucu değildir; istek yeniden gönderilir.
          if (status >= 500) throw e;
          results.push({ externalId: row.externalId, status: 'FAILED', code, message });
        }
      }
      const count = (s: RowResult['status']) => results.filter((r) => r.status === s).length;
      return { received: staff.length, created: count('CREATED'), updated: count('UPDATED'), unchanged: count('UNCHANGED'), failed: count('FAILED'), results };
    });
  }

  private find(tx: Tx, where: Prisma.MembershipWhereInput): Promise<Person[]> {
    return tx.membership.findMany({ where, include: PERSON });
  }

  /** Anahtarı açan kişi ayrılmış ya da yetkisi alınmışsa anahtar da yazamaz. İşlem kaydına kişi değil anahtar düşer. */
  private async as<T>(key: ApiKeyContext, fn: (by: Caller) => Promise<T>): Promise<T> {
    const { row, scope } = await this.api.run(key, [], async (tx) => ({
      row: await tx.apiKey.findUniqueOrThrow({ where: { id: key.keyId }, select: { name: true, createdById: true } }),
      scope: await this.api.branchFilter(tx, key, undefined, 'POS'),
    }));
    const loaded = row.createdById ? await this.accesses.load(row.createdById, key.accountId) : null;
    if (!loaded?.ok || !mayWriteStaff(loaded.access)) {
      throw new ForbiddenException({ statusCode: 403, code: 'KEY_OWNER_RIGHTS', message: 'Anahtarı açan kişinin personel yönetme yetkisi kalmamış. Yetkisi olan biri anahtarı yenilemeli.' });
    }
    return requestMetaStorage.run({ ...currentRequestMeta(), apiKey: { name: row.name, prefix: key.prefix } }, () =>
      fn({ access: loaded.access, scope: scope && new Set(scope.map((id) => id.toLowerCase())) }));
  }

  private async one(key: ApiKeyContext, by: Caller, row: ExternalStaffDto, known?: Person): Promise<{ id: string; status: Status }> {
    this.assertScope(by, row.branchIds ?? []);
    if (known) {
      if (row.id && row.id !== known.id) throw externalCodeUsed();
      return { id: known.id, status: await this.change(by, row, known) };
    }
    if (row.id) {
      const person = await this.link(key, by, row.id, row.externalId);
      await this.change(by, row, person);
      return { id: person.id, status: 'UPDATED' };
    }
    // Hiç yazılmamış kişinin ayrılışı: yapılacak iş yok, kişi ayrılmış olarak açılmaz.
    if (row.leftOn) throw missing();
    if (!row.fullName || !row.roleId || !row.branchIds) {
      throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'Yeni kişide fullName, roleId ve branchIds gerekir.' });
    }
    const id = randomUUID();
    try {
      await this.till.create(by.access, { id, fullName: row.fullName, roleId: row.roleId, branchIds: row.branchIds, hiredOn: row.hiredOn ?? undefined, shiftEnabled: row.shiftEnabled }, { code: row.externalId });
      return { id, status: 'CREATED' };
    } catch (e) {
      if (!(e instanceof ConflictException) || describeError(e).code !== 'EXTERNAL_ID_CONFLICT') throw e;
    }
    // Aynı kod aynı anda başka bir istekle yazıldı.
    const [person] = await this.api.run(key, ['POS'], (tx) => this.find(tx, { externalCode: { code: row.externalId } }));
    if (!person) throw externalCodeUsed();
    return { id: person.id, status: await this.change(by, row, person) };
  }

  private assertScope({ scope }: Caller, branchIds: (string | null)[]) {
    if (scope && !branchIds.every((id) => id && scope.has(id.toLowerCase()))) {
      throw new ForbiddenException({ statusCode: 403, code: 'BRANCH_SCOPE', message: 'Kişinin şubelerinden biri bu anahtarın kapsamı dışında.' });
    }
  }

  private assertTill(by: Caller, p: Person) {
    this.assertScope(by, p.units.map((u) => u.branchId));
    // Yazılacak fark olmasa da bakılır: kod bağlamak ve "değişmedi" demek de kişiyi yönetenindir.
    if (!managesMember(by.access, p.units) && !coversWhole(by.access, 'MEMBER_MANAGE', p)) {
      throw new ForbiddenException({ statusCode: 403, code: 'MEMBER_NOT_COVERED', message: 'Bu kişiyi yönetme yetkiniz yok.' });
    }
    if (loginTypeOf(p.user) !== 'TILL') throw new ConflictException({ statusCode: 409, code: 'STAFF_PANEL_MEMBER', message: 'Panele giren kişi dışarıdan değiştirilmez; panelden düzenleyin.' });
  }

  private link(key: ApiKeyContext, by: Caller, id: string, code: string): Promise<Person> {
    return this.api.run(key, ['POS'], async (tx) => {
      const [person] = await this.find(tx, { id });
      if (!person) throw missing();
      this.assertTill(by, person);
      if (person.externalCode) throw externalCodeUsed();
      await tx.memberExternalCode.create({ data: { accountId: key.accountId, membershipId: id, code } });
      await audit(tx, by.access, { action: 'member.external_code_set', entityType: 'Membership', entityId: id, meta: { externalId: code } });
      return person;
    }).catch((e: unknown) => {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw externalCodeUsed();
      throw e;
    });
  }

  /** Yalnız farklı olan alanlar yazılır. */
  private async change(by: Caller, row: ExternalStaffDto, p: Person): Promise<Status> {
    this.assertTill(by, p);
    if (p.leftOn) {
      if (row.leftOn && row.leftOn === isoDay(p.leftOn)) return 'UNCHANGED';
      throw new ConflictException({ statusCode: 409, code: 'MEMBER_DEPARTED', message: 'Bu kişinin işten ayrılışı kayıtlı. Yeniden çalışacaksa kişi kartından yeniden işe alın.' });
    }
    const member = {
      ...(row.fullName !== undefined && row.fullName !== p.user.fullName ? { fullName: row.fullName } : {}),
      ...(row.roleId !== undefined && row.roleId !== p.roleId ? { roleId: row.roleId } : {}),
      ...(row.branchIds && !sameSet(row.branchIds, p.units.map((u) => u.branchId)) ? { units: row.branchIds.map((branchId) => ({ branchId })) } : {}),
    };
    const employment = {
      ...(row.hiredOn !== undefined && row.hiredOn !== (p.hiredOn && isoDay(p.hiredOn)) ? { hiredOn: row.hiredOn } : {}),
      ...(row.shiftEnabled !== undefined && row.shiftEnabled !== p.shiftEnabled ? { shiftEnabled: row.shiftEnabled } : {}),
    };
    const changes = [member, employment].map((x) => Object.keys(x).length > 0);
    if (changes[0]) await this.members.update(by.access, p.id, member);
    if (changes[1]) await this.personnel.updateEmployment(by.access, p.id, employment);
    if (row.leftOn) await this.personnel.depart(by.access, p.id, { leftOn: row.leftOn, reason: row.leaveReason ?? 'OTHER' });
    return changes.some(Boolean) || row.leftOn ? 'UPDATED' : 'UNCHANGED';
  }
}
