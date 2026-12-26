/** Üyenin uygulamadan gönderdiği öneri: şubenin şikâyet akışına ayrı türle (`fromApp`) düşer; yanıt üyenin telefonuna gider. */
import { ConflictException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';

import { PrismaService, Tx } from '../db/prisma.service';
import { accountLanguage } from '../i18n/language';
import { t } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { branchModuleEnabled } from '../modules/branch-policy';
import { isModuleEnabled } from '../modules/module-state';
import { fromMember } from '../pos/complaints/complaints';
import { MobileAppService } from './mobile-app.service';
import { lockMembers, lockRequest, refuseReused, requestReused } from './mobile-repeat';

/** Üye başına 24 saatte. */
export const SUGGESTIONS_PER_DAY = 3;

@Injectable()
export class MobileSuggestionsService {
  constructor(private readonly app: MobileAppService) {}

  create(raw: string | undefined, dto: { message: string; branchId?: string | null; clientRequestId?: string | null }) {
    const message = dto.message.trim();
    return refuseReused(this.app.member(raw, async (tx, { member }) => {
      const id = await lockRequest(tx, dto.clientRequestId);
      const prev = id && (await tx.posComplaint.findUnique({ where: { id }, select: { id: true, memberId: true, summary: true, createdAt: true } }));
      if (prev) {
        if (prev.memberId !== member.id || prev.summary !== message) requestReused();
        return { id: prev.id, createdAt: prev.createdAt, duplicate: true };
      }
      // Sınır kilitten sonra sayılır: aynı anda gelen istekler onu aşamaz.
      await lockMembers(tx, member.id);
      const today = await tx.posComplaint.count({ where: { memberId: member.id, createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
      if (today >= SUGGESTIONS_PER_DAY) throw new HttpException({ statusCode: 429, code: 'SUGGESTION_LIMIT', message: tmsg('Günde en çok {sayi} öneri gönderebilirsiniz.', { sayi: SUGGESTIONS_PER_DAY }) }, 429);
      const branchId = await this.branchFor(tx, member, dto.branchId);
      return fromMember(tx, { accountId: member.accountId, branchId }, { id, memberId: member.id, message, general: !dto.branchId });
    }));
  }

  /** Üyenin önerileri ve verilen yanıtlar. */
  list(raw: string | undefined) {
    return this.app.member(raw, async (tx, { member }) => {
      const rows = await tx.posComplaint.findMany({
        where: { memberId: member.id, fromApp: true }, orderBy: { createdAt: 'desc' }, take: 50,
        select: { id: true, branchId: true, summary: true, createdAt: true, events: { where: { kind: { in: ['OPENED', 'REPLIED'] } }, orderBy: { createdAt: 'asc' }, select: { kind: true, note: true, data: true, createdAt: true } } },
      });
      const names = new Map((await tx.branch.findMany({ where: { businessId: member.businessId }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
      const flag = (data: unknown, key: string) => !!(data as Record<string, unknown> | null)?.[key];
      return {
        items: rows.map((r) => ({
          id: r.id, message: r.summary, createdAt: r.createdAt,
          // Şube seçilmeden gönderilen öneri bir şubeye düşer; üyeye o şube söylenmez.
          branchName: r.events.some((e) => e.kind === 'OPENED' && flag(e.data, 'general')) ? null : (names.get(r.branchId) ?? null),
          // Telefonla ya da yüz yüze dönüşün notu iç kayıttır, üyeye gösterilmez.
          replies: r.events.filter((e) => e.kind === 'REPLIED' && flag(e.data, 'toApp')).map((e) => ({ text: e.note, createdAt: e.createdAt })),
        })),
      };
    });
  }

  /** Seçilen şube; seçilmediyse üyenin son gittiği, yoksa üye olduğu, yoksa işletmenin ilk şubesi. */
  private async branchFor(tx: Tx, member: { id: string; accountId: string; businessId: string; branchId: string | null }, chosen?: string | null) {
    const off = () => new ConflictException({ statusCode: 409, code: 'SUGGESTIONS_OFF', message: 'Öneri gönderimi şu anda kapalı.' });
    if (!(await isModuleEnabled(tx, 'POS'))) throw off();
    const branches = await tx.branch.findMany({ where: { businessId: member.businessId, archivedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } });
    if (chosen && !branches.some((b) => b.id === chosen)) throw new NotFoundException('Şube bulunamadı.');
    const last = chosen ? null : await tx.loyaltyTransaction.findFirst({ where: { memberId: member.id, branchId: { not: null } }, orderBy: { createdAt: 'desc' }, select: { branchId: true } });
    const order = chosen ? [chosen] : [last?.branchId, member.branchId, ...branches.map((b) => b.id)];
    for (const id of new Set(order)) if (id && branches.some((b) => b.id === id) && (await branchModuleEnabled(tx, member.accountId, id, 'POS'))) return id;
    throw off();
  }
}

/** Şikâyet ekranından yazılan yanıt üyenin telefonuna gider; bildirim gidemese de yanıt kayıtlıdır ve uygulamada görünür. */
export async function notifySuggestionReply(db: PrismaService, app: MobileAppService, accountId: string, complaintId: string, text: string) {
  try {
    const to = await db.run({ accountId }, async (tx) => {
      const c = await tx.posComplaint.findUnique({ where: { id: complaintId }, select: { memberId: true } });
      const m = c?.memberId && (await tx.loyaltyMember.findUnique({ where: { id: c.memberId }, select: { id: true, businessId: true } }));
      return m ? { ...m, lang: await accountLanguage(tx, accountId) } : null;
    });
    if (!to) return false;
    const r = await app.notifyMembers(accountId, to.businessId, [to.id], { title: t(to.lang, 'Önerinize yanıt'), body: text.slice(0, 160), url: '/uye' }, { kind: 'REPLY' });
    return r.delivered > 0;
  } catch {
    Logger.warn('Öneri yanıtı bildirimi gönderilemedi.');
    return false;
  }
}
