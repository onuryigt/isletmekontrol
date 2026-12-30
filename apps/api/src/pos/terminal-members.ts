/**
 * Kasadan sadakat üyesi açma (docs/sozlesme/kasadan-uye.md). İlk kez gelen
 * müşteriye paket satılabilsin ve puan yazılsın diye. Üyelik panelden açılanla
 * aynı kuralla yazılır; kasada telefon zorunludur, adisyonda üye onunla bulunur.
 */
import { BadRequestException, Body, ConflictException, Controller, Headers, HttpCode, Injectable, Post } from '@nestjs/common';
import { Equals, IsString, Length } from 'class-validator';

import { Public } from '../common/decorators';
import { PrismaService } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { LOYALTY_ALL, LoyaltyService, requireLoyalty } from '../loyalty/loyalty.service';
import { maskCustomer, normalizeMobile, phoneRefHash } from '../sales/customer-ref';
import { PosAuthService, type StaffCtx } from './pos-auth.service';
import { shortName } from './tickets.service';

export class TerminalMemberDto {
  @IsString() @Length(2, 120) name!: string;
  @IsString() @Length(10, 30) phone!: string;
  /** Müşteri, bilgilerinin sadakat programı için işlenmesine açık rıza verdi. */
  @Equals(true, { message: 'Üyenin açık rızası alınmadan kayıt yapılamaz.' }) consent!: boolean;
}

@Injectable()
export class TerminalMembersService {
  constructor(private readonly db: PrismaService, private readonly loyalty: LoyaltyService) {}

  async add(ctx: StaffCtx, dto: TerminalMemberDto) {
    requireLoyalty(ctx.access, LOYALTY_ALL);
    const phone = normalizeMobile(dto.phone);
    if (!phone) throw new BadRequestException({ statusCode: 400, code: 'MEMBER_PHONE_INVALID', message: tmsg('Cep telefonunu 05xx xxx xx xx biçiminde girin.') });
    if (dto.name.trim().length < 2) throw new BadRequestException({ statusCode: 400, code: 'MEMBER_NAME_INVALID', message: tmsg('Müşterinin adını girin.') });
    const view = (name: string, created: boolean) => ({ created, label: `${shortName(name)} · ${maskCustomer(phone)}` });
    try {
      const m = await this.loyalty.createMember(ctx.access, { businessId: ctx.businessId, branchId: ctx.branchId, name: dto.name, phone, consent: true });
      return view(m.name, true);
    } catch (e) {
      if (!(e instanceof ConflictException) && (e as { code?: string }).code !== 'P2002') throw e;
      // Numara kayıtlıysa (yanıtı kaybolan istek de böyle döner) ikinci kart açılmaz, var olan üye kullanılır.
      const old = await this.db.run({ accountId: ctx.accountId }, (tx) => tx.loyaltyMember.findFirst({ where: { businessId: ctx.businessId, phoneHash: phoneRefHash(phone), deletedAt: null }, select: { name: true, archivedAt: true } }));
      if (!old) throw e;
      if (old.archivedAt) throw new ConflictException({ statusCode: 409, code: 'MEMBER_ARCHIVED', message: tmsg('Bu numaranın üyeliği arşivde; panelden yeniden açılmalı.') });
      return view(old.name, false);
    }
  }
}

@Controller('pos/terminal/members')
@Public()
export class TerminalMembersController {
  constructor(private readonly auth: PosAuthService, private readonly members: TerminalMembersService) {}

  @Post()
  @HttpCode(200)
  async add(@Headers('authorization') a: string | undefined, @Headers('x-pos-session') s: string | undefined, @Body() dto: TerminalMemberDto) {
    return this.members.add(await this.auth.staff(a, s), dto);
  }
}
