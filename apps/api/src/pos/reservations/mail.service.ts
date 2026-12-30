import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { effectiveAccountState } from '../../billing/account-state';
import { PrismaService, type Tx } from '../../db/prisma.service';
import type { Lang } from '../../i18n/dictionary';
import { MAIL_SENDER, type MailSender } from '../../mail/mail';
import { branchModuleEnabled } from '../../modules/branch-policy';
import { loadModuleState } from '../../modules/module-state';
import { OnlineReservationsService } from './online.service';
import { canMail, mailDue, type MailKind, openEmail, reservationIcs, reservationMail, soon, stateKey, type Visit } from './reservation-mail';

const MINUTE = 60_000;
/** Ziyaret bittikten bu kadar sonra adres silinir; `pos_reservation_mail_due` ile aynı. */
const KEEP = 24 * 60 * MINUTE;
/** Gönderilemeyen e-postanın yeniden deneme aralıkları (dakika); biterse o haberden vazgeçilir. */
const RETRY = [1, 5, 30, 120];

interface Job { kind: MailKind; key: string; to: string; lang: Lang; visit: Visit; before: { sentKey: string | null; remindedFor: Date | null; tries: number } }

/**
 * Misafirin rezervasyon haberleri: onay, ret, işletmenin iptali, gün, saat ya da kişi değişikliği ve bir gün önce
 * hatırlatma. Durumdan okunur: rezervasyonu kim, hangi ekrandan değiştirirse değiştirsin haber gider, arada kalan
 * değişiklikler tek e-postada toplanır.
 */
@Injectable()
export class ReservationMailService {
  private readonly logger = new Logger('PosReservationMail');

  constructor(private readonly db: PrismaService, private readonly online: OnlineReservationsService, @Inject(MAIL_SENDER) private readonly sender: MailSender) {}

  /** Bütün hesaplar; giden e-posta sayısını döner. */
  async run(now = new Date()): Promise<number> {
    const due = await this.db.run({}, (tx) => tx.$queryRaw<{ account_id: string; reservation_id: string }[]>(Prisma.sql`SELECT account_id, reservation_id FROM pos_reservation_mail_due(${now.toISOString()}::timestamp)`));
    const accounts = new Map<string, string[]>();
    for (const r of due) accounts.set(r.account_id, [...(accounts.get(r.account_id) ?? []), r.reservation_id]);
    let sent = 0;
    for (const [accountId, ids] of accounts) {
      try {
        if (!await this.db.run({ accountId }, (tx) => this.prepare(tx, accountId, now))) continue;
        for (const id of ids) sent += await this.deliver(accountId, id, now);
      } catch (e) {
        // Bir hesaptaki hata öteki hesapların e-postasını engellemez.
        this.logger.error(`Rezervasyon e-postaları çalışmadı (${accountId}): ${(e as Error).message}`);
      }
    }
    return sent;
  }

  /** Süresi dolan adresleri siler (hesap kapalıyken de); hesap e-posta gönderebiliyorsa `true`. */
  private async prepare(tx: Tx, accountId: string, now: Date): Promise<boolean> {
    await tx.posReservationMail.deleteMany({ where: { accountId, reservation: { endsAt: { lt: new Date(+now - KEEP) } } } });
    if (!canMail(this.sender)) return false;
    const account = await tx.account.findUnique({ where: { id: accountId } });
    return !!account && ['TRIAL', 'ACTIVE'].includes(effectiveAccountState(account, now).status) && (await loadModuleState(tx, accountId, now)).active.includes('RESERVATION');
  }

  /** Haber göndermeden önce verilmiş sayılır: iki sunucu aynı e-postayı göndermez. Gönderilemezse geri alınır. */
  private async deliver(accountId: string, id: string, now: Date): Promise<number> {
    const job = await this.db.run({ accountId }, (tx) => this.claim(tx, accountId, id, now));
    if (!job) return 0;
    const mark = (data: Prisma.PosReservationMailUpdateManyMutationInput) => this.db.run({ accountId }, (tx) => tx.posReservationMail.updateMany({ where: { reservationId: id, sentKey: job.key }, data }));
    try {
      const calendar = job.kind === 'CONFIRMED' || job.kind === 'CHANGED';
      await this.sender.send({
        to: job.to, ...reservationMail(job.kind, job.visit, job.lang),
        ...(calendar ? { attachments: [{ filename: 'rezervasyon.ics', contentType: 'text/calendar; charset=utf-8', content: Buffer.from(reservationIcs(job.visit, now, job.lang)) }] } : {}),
      });
    } catch (e) {
      const wait = RETRY[job.before.tries];
      // Sağlayıcının iletisi adresi taşıyabilir; günlüğe yalnız kayıt yazılır.
      this.logger.warn(`Rezervasyon e-postası gönderilemedi (${id}, ${(e as Error).name}): ${wait ? `${wait} dakika sonra yeniden denenecek` : 'vazgeçildi'}.`);
      await mark(wait ? { sentKey: job.before.sentKey, remindedFor: job.before.remindedFor, tries: job.before.tries + 1, retryAt: new Date(+now + wait * MINUTE) } : { tries: 0 });
      return 0;
    }
    if (job.before.tries) await mark({ tries: 0 });
    return 1;
  }

  private async claim(tx: Tx, accountId: string, id: string, now: Date): Promise<Job | null> {
    const [locked] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT reservation_id AS id FROM pos_reservation_mails WHERE account_id = ${accountId}::uuid AND reservation_id = ${id}::uuid FOR UPDATE SKIP LOCKED`);
    if (!locked) return null;
    const m = await tx.posReservationMail.findUniqueOrThrow({ where: { reservationId: id }, include: { reservation: true } });
    const r = m.reservation;
    const kind = mailDue(r, m, now);
    if (!kind || (m.retryAt && m.retryAt > now) || !await branchModuleEnabled(tx, accountId, r.branchId, 'RESERVATION')) return null;
    const visit = await this.online.visit(tx, accountId, r);
    if (!visit) return null;
    const key = stateKey(r);
    await tx.posReservationMail.update({ where: { reservationId: id }, data: { sentKey: key, retryAt: null, ...(soon(r.startsAt, now) ? { remindedFor: r.startsAt } : {}) } });
    return { kind, key, to: openEmail(id, m.emailCipher), lang: m.lang as Lang, visit, before: { sentKey: m.sentKey, remindedFor: m.remindedFor, tries: m.tries } };
  }
}
