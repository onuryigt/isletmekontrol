import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';

import { PrismaService, type Tx } from '../../db/prisma.service';
import { t } from '../../i18n/dictionary';
import { accountLanguage } from '../../i18n/language';
import { asciiOnly, RESEND_COOLDOWN_SECONDS, smsText } from '../../phone/phone-code';
import { SMS_SENDER, type SmsSender } from '../../phone/sms';
import { pastBaskets } from '../../mobile-app/past-baskets';
import { normalizeMobile } from '../../sales/customer-ref';
import { activeProgram } from '../loyalty-pay';
import type { TerminalCtx } from '../pos-auth.service';
import { CODE_TTL_MS, type KioskSession, loginByCard, loginByCode, loginView, prepareCode } from './kiosk-members';
import type { KioskCardDto, KioskCodeDto, KioskPhoneDto } from './kiosk-members.dto';
import { checkInService, memberLoginOf } from './kiosk-settings';
import { QrService } from './qr.service';

/** Kioskta kart kodu ve SMS koduyla üye girişi. Siparişe yazılması `QrService.submit` içindedir. */
@Injectable()
export class KioskMembersService {
  constructor(private readonly db: PrismaService, private readonly qr: QrService, @Inject(SMS_SENDER) private readonly sms: SmsSender) {}

  /** Kiosk, oturum, ayar ve sadakat programı denetlenir; sonra iş yapılır. */
  private run<T>(term: TerminalCtx, dto: { session: string; ticketToken: string }, way: 'card' | 'sms',
    work: (tx: Tx, s: KioskSession, program: NonNullable<Awaited<ReturnType<typeof activeProgram>>>, spend: boolean) => Promise<T>) {
    return this.db.run({ accountId: term.accountId }, async (tx) => {
      const { kiosk, session } = await this.qr.kioskSession(tx, term, dto);
      checkInService(kiosk);
      const program = await activeProgram(tx, term.businessId, term.branchId);
      if (!program) throw new ConflictException({ statusCode: 409, code: 'LOYALTY_PROGRAM_INACTIVE', message: 'Sadakat programı etkin değil.' });
      const wanted = memberLoginOf(kiosk, true);
      if (!wanted?.[way]) throw new ForbiddenException({ statusCode: 403, code: 'POS_KIOSK_MEMBER_OFF', message: 'Bu kioskta üye girişi kapalı. Menüyü yenileyin.' });
      if (way === 'sms' && !this.sms.enabled) throw new ConflictException({ statusCode: 409, code: 'SMS_DISABLED', message: 'SMS gönderimi kapalı. Kart kodunuzla giriş yapın.' });
      return work(tx, session, program, !!memberLoginOf(kiosk, this.sms.enabled)?.spend);
    });
  }

  async card(term: TerminalCtx, dto: KioskCardDto) {
    const r = await this.run(term, dto, 'card', async (tx, s, program, spend) => {
      const m = await loginByCard(tx, s, dto.code);
      return m instanceof Error ? m : loginView(tx, m, program, 'CARD', spend);
    });
    if (r instanceof Error) throw r;
    return r;
  }

  /** Kayıtlı numaraya kod gönderir. Numara kayıtlı değilse de aynı yanıt döner. */
  async sendCode(term: TerminalCtx, dto: KioskPhoneDto) {
    const phone = normalizeMobile(dto.phone);
    const prepared = await this.run(term, dto, 'sms', async (tx, s) => {
      if (!phone) throw new BadRequestException({ statusCode: 400, code: 'PHONE_INVALID', message: 'Geçerli bir cep telefonu girin.' });
      const p = await prepareCode(tx, s, phone);
      return p && { ...p, lang: await accountLanguage(tx, term.accountId) };
    });
    if (prepared) {
      try {
        const name = asciiOnly(term.businessName).trim().slice(0, 40) || 'Kiosk';
        const text = t(prepared.lang, '{isletme} kiosk kodunuz: {kod}. Kod 5 dakika gecerlidir, yalnizca kiosk ekranina yazin.', { isletme: name, kod: prepared.code });
        await this.sms.send({ to: phone!, text: smsText(text, prepared.lang) });
      } catch {
        await this.db.run({ accountId: term.accountId }, (tx) => tx.posKioskMember.update({ where: { id: prepared.id }, data: { usedAt: new Date() } }));
        throw new ConflictException({ statusCode: 409, code: 'SMS_FAILED', message: 'SMS gönderilemedi. Biraz sonra yeniden deneyin.' });
      }
    }
    return { sent: true, expiresInSeconds: CODE_TTL_MS / 1000, retryAfterSec: RESEND_COOLDOWN_SECONDS };
  }

  async verify(term: TerminalCtx, dto: KioskCodeDto) {
    const r = await this.run(term, dto, 'sms', async (tx, s, program, spend) => {
      const m = await loginByCode(tx, s, dto.code);
      // Kart başkasının elinde olabilir: geçen siparişler yalnız telefonunu doğrulayana gösterilir.
      return m instanceof Error ? m : { ...(await loginView(tx, m, program, 'SMS', spend)), past: await pastBaskets(tx, m.id, { branchId: term.branchId, member: m }) };
    });
    if (r instanceof Error) throw r;
    return r;
  }
}
