import { BadRequestException, Body, Controller, ForbiddenException, Get, Headers, NotFoundException, Post } from '@nestjs/common';
import { Equals, IsString, Length } from 'class-validator';
import { createHmac, timingSafeEqual } from 'node:crypto';

import { effectiveAccountState } from '../billing/account-state';
import { Public } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import { PrismaService, Tx } from '../db/prisma.service';
import { newMemberCode } from '../loyalty/loyalty';
import { loyaltyProducts } from '../loyalty/loyalty-scope';
import { loadModuleState } from '../modules/module-state';
import { cardLocation } from './loyalty-location';

export function joinToken(accountId: string, businessId: string) {
  const key = process.env.JWT_SECRET;
  if (!key || key.length < 32) throw new Error('Katılım bağlantısı için sunucu anahtarı gerekli.');
  const data = accountId + '.' + businessId;
  return data + '.' + createHmac('sha256', key).update('sadakat-katilim:' + data).digest('base64url');
}

export function joinScope(raw = '') {
  const invalid = () => new ForbiddenException('Katılım bağlantısı geçersiz.');
  if (raw.length > 150) throw invalid();
  const [accountId, businessId] = raw.split('.');
  if (!accountId || !businessId) throw invalid();
  const signature = Buffer.from(joinToken(accountId, businessId));
  if (signature.length !== Buffer.byteLength(raw) || !timingSafeEqual(signature, Buffer.from(raw))) throw invalid();
  return { accountId, businessId };
}

class JoinDto {
  @IsString() @Length(2, 60) name!: string;
  @Equals(true) consent!: boolean;
}

@Controller('pos/loyalty-join')
@Public()
@RateLimit({ name: 'sadakat-katilim', limit: 30, windowSec: 60, by: ['ip'] })
export class LoyaltyJoinController {
  constructor(private readonly db: PrismaService) {}

  private run<T>(token: string, work: (tx: Tx, scope: ReturnType<typeof joinScope>, name: string, program: string, codeFormat: string, type: string) => Promise<T>) {
    const scope = joinScope(token);
    const { accountId, businessId } = scope;
    return this.db.run({ accountId }, async (tx) => {
      const account = await tx.account.findUnique({ where: { id: accountId },
        select: { status: true, trialEndsAt: true, accessEndsAt: true, freeAccessFrom: true, freeAccessUntil: true, deletionScheduledFor: true },
      });
      if (!account || !['TRIAL', 'ACTIVE'].includes(effectiveAccountState(account).status)) throw new NotFoundException('Üyelik şu anda açık değil.');
      const { active } = await loadModuleState(tx, accountId);
      const business = await tx.business.findFirst({ where: { accountId, id: businessId, archivedAt: null }, select: { name: true } });
      const program = await tx.loyaltyProgram.findFirst({ where: { accountId, businessId, active: true }, select: { name: true, codeFormat: true, type: true } });
      if (!business || !program || !active.includes('POS') || !active.includes('LOYALTY')) {
        throw new NotFoundException('Üyelik şu anda açık değil.');
      }
      return work(tx, scope, business.name, program.name, program.codeFormat, program.type);
    });
  }

  @Get()
  info(@Headers('x-join-token') token: string) {
    return this.run(token, async (tx, scope, business, program, codeFormat, type) => {
      // u-sadakat-qr 15: kart ayarındaki konum metni ve seçilen şubenin harita bağlantısı.
      const policy = await tx.posOpsPolicy.findUnique({ where: { businessId: scope.businessId }, select: { loyaltyRules: true } });
      return { business, program, codeFormat, products: await loyaltyProducts(tx, scope.businessId, type), ...await cardLocation(tx, scope.businessId, policy?.loyaltyRules) };
    });
  }

  @Post()
  join(@Headers('x-join-token') token: string, @Body() dto: JoinDto) {
    const name = dto.name.trim();
    if (name.length < 2) throw new BadRequestException('En az iki karakterlik bir ad girin.');
    return this.run(token, async (tx, scope) => {
      // Telefon sahipliği doğrulanmadan mevcut karta erişim veya eşleme yapılmaz.
      for (let i = 0; i < 5; i++) {
        const code = newMemberCode();
        const result = await tx.loyaltyMember.createMany({
          data: [{ ...scope, code, name, consentAt: new Date(), createdByName: 'Katılım bağlantısı' }],
          skipDuplicates: true,
        });
        if (result.count) return { code };
      }
      throw new BadRequestException('Kart oluşturulamadı. Yeniden deneyin.');
    });
  }
}
