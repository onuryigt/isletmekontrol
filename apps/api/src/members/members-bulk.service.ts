/**
 * Seçilen kişilere tek istekte rol verme, pasife alma ve geri alma.
 *
 * Her kişi tek kişilik uçla (`MembersService.update`) ve kendi işleminde
 * yapılır: PIN kaldırma, kurye vardiyası, yetki ve sürüm kuralları tek
 * yerdedir, biri yapılamayınca ötekiler geri alınmaz. Yapılamayan kişi kodu
 * ve iletisiyle atlanır.
 *
 * Yarıda kalan istek aynen yinelenebilir: istenen halde olan kişi `UNCHANGED`
 * döner, ona ikinci kez yazılmaz ve kayıt düşülmez.
 */
import { ConflictException, HttpException, Injectable, Logger } from '@nestjs/common';

import type { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { translateText } from '../i18n/dictionary';
import { requestLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import type { BulkMembersDto } from './dto';
import { managedPerson } from './manage-person';
import { memberVersion } from './member-version';
import { MembersService } from './members.service';

export interface BulkResult {
  id: string;
  result: 'DONE' | 'UNCHANGED' | 'SKIPPED';
  /** Kişinin şimdiki sürümü (yapıldıysa ya da zaten öyleyse). */
  version?: string;
  /** Kişinin başkasının verdiği kasa PIN'i kalktı; yenisi verilmeli. */
  pinRemoved?: boolean;
  code?: string;
  message?: string;
}

const STATUS = { DISABLE: 'DISABLED', ENABLE: 'ACTIVE' } as const;

@Injectable()
export class MembersBulkService {
  private readonly logger = new Logger('MembersBulk');

  constructor(
    private readonly db: PrismaService,
    private readonly members: MembersService,
  ) {}

  async run(access: Access, dto: BulkMembersDto) {
    const lang = await requestLanguage();
    const items: BulkResult[] = [];
    for (const m of dto.members) {
      const r = await this.one(access, dto, m);
      items.push(r.message ? { ...r, message: translateText(lang, r.message) } : r);
    }
    const count = (result: BulkResult['result']) => items.filter((i) => i.result === result).length;
    return { done: count('DONE'), unchanged: count('UNCHANGED'), skipped: count('SKIPPED'), items };
  }

  private async one(access: Access, dto: BulkMembersDto, m: { id: string; expectedVersion: string }): Promise<BulkResult> {
    const { id } = m;
    try {
      const before = await this.reached(access, dto, id);
      if (before) return { id, result: 'UNCHANGED', version: before };
      try {
        const saved = await this.members.update(access, id, { expectedVersion: m.expectedVersion, ...(dto.action === 'ROLE' ? { roleId: dto.roleId } : { status: STATUS[dto.action] }) });
        return { id, result: 'DONE', version: saved?.version, ...(saved && 'pinRemoved' in saved ? { pinRemoved: true } : {}) };
      } catch (e) {
        // Aynı istek iki kez gelmiş olabilir: öteki bu kişiyi az önce istenen hale getirdiyse sorun yoktur.
        const now = codeOf(e) === 'MEMBER_CHANGED' ? await this.reached(access, dto, id) : null;
        if (now) return { id, result: 'UNCHANGED', version: now };
        throw e;
      }
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() < 500) return { id, result: 'SKIPPED', code: codeOf(e) ?? 'NOT_ALLOWED', message: messageOf(e) };
      this.logger.error(`Toplu kişi işlemi: ${e instanceof Error ? e.message : String(e)}`);
      return { id, result: 'SKIPPED', code: 'FAILED', message: tmsg('Bu kişi kaydedilemedi. Biraz sonra yeniden deneyin.') };
    }
  }

  /** Yönetilebilen kişi zaten istenen haldeyse sürümü. Yönetilemeyen kişide hata atar: durumu söylenmez. */
  private reached(access: Access, dto: BulkMembersDto, id: string): Promise<string | null> {
    return this.db.run(access, async (tx) => {
      const person = await managedPerson(tx, access, id, dto.action === 'ROLE' ? 'RIGHTS' : 'EMPLOYMENT');
      // Ayrılan kişiyi yeniden işe almak topluca yapılmaz: kişi kartında tarihiyle yapılır.
      if (dto.action === 'ENABLE' && person.leftOn) {
        throw new ConflictException({ statusCode: 409, code: 'MEMBER_DEPARTED', message: 'Bu kişinin işten ayrılışı kayıtlı. Yeniden çalışacaksa kişi kartından yeniden işe alın.' });
      }
      return (dto.action === 'ROLE' ? person.roleId === dto.roleId : person.status === STATUS[dto.action]) ? memberVersion(person) : null;
    });
  }
}

const bodyOf = (e: unknown) => (e instanceof HttpException && typeof e.getResponse() === 'object' ? (e.getResponse() as { code?: unknown; message?: unknown }) : null);
const codeOf = (e: unknown) => {
  const code = bodyOf(e)?.code;
  return typeof code === 'string' ? code : undefined;
};
const messageOf = (e: HttpException) => {
  const message = bodyOf(e)?.message;
  return typeof message === 'string' ? message : e.message;
};
