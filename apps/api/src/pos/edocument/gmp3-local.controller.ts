/**
 * Yerel GMP3 yazar kasa · kasa köprüsü uçları (docs/pos-yazarkasa.md §6).
 * Yalnız terminal cihaz anahtarı (`Authorization: Bearer ipt_...`) ve önce
 * köprü el sıkışması (`/pos/bridge/hello`). Köprü yalnız kendisine bağlı
 * (cihaz kaydında terminali kendisi olan) cihazların emirlerini görür.
 */
import { Body, Controller, Headers, HttpCode, NotFoundException, Param, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Public } from '../../common/decorators';
import { PrismaService } from '../../db/prisma.service';
import { PosAuthService } from '../pos-auth.service';
import { PosBridgeService } from '../printing/bridge.service';
import { GMP3_STATES, Gmp3Local } from './gmp3-local';
import { HuginCloud } from './hugin-cloud';

class DeviceState {
  @IsUUID() id!: string;
  @IsIn(GMP3_STATES as unknown as string[]) state!: string;
  @IsOptional() @IsString() @MaxLength(300) message?: string;
}
export class Gmp3PollDto {
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => DeviceState) devices?: DeviceState[];
}
export class Gmp3ResultDto {
  @IsIn(['DONE', 'FAILED', 'UNKNOWN']) status!: 'DONE' | 'FAILED' | 'UNKNOWN';
  @IsOptional() @IsString() @MaxLength(40) receiptNo?: string;
  @IsOptional() @IsString() @MaxLength(40) zNo?: string;
  @IsOptional() @IsInt() @Min(0) @Max(2_000_000_000) amount?: number;
  @IsOptional() @IsString() @MaxLength(40) code?: string;
  @IsOptional() @IsString() @MaxLength(300) message?: string;
  @IsOptional() @IsBoolean() recovered?: boolean;
}

const Number_ = (name = 'number') => Param(name);
const NUMBER = /^[A-F0-9]{12}$/;

@Public()
@Controller('pos/bridge/fiscal')
export class Gmp3LocalController {
  constructor(private readonly auth: PosAuthService, private readonly db: PrismaService, private readonly bridge: PosBridgeService,
    private readonly gmp3: Gmp3Local, private readonly cloud: HuginCloud) {}

  private async ctx(authorization: string | undefined) {
    const ctx = await this.auth.terminal(authorization, { write: true });
    await this.bridge.connFor(ctx);
    return ctx;
  }

  /** Cihaz durumlarını bildirir, bu kasaya bağlı cihazları ve açık emirleri alır. */
  @Post('poll')
  @HttpCode(200)
  async poll(@Headers('authorization') authorization: string | undefined, @Body() dto: Gmp3PollDto) {
    const ctx = await this.ctx(authorization);
    const b = { accountId: ctx.accountId, branchId: ctx.branchId, terminalId: ctx.terminalId };
    return this.db.run({ accountId: ctx.accountId }, tx => this.gmp3.poll(tx, b, dto.devices ?? [], (t, s) => this.cloud.expire(t, s)));
  }

  @Post('orders/:number/result')
  @HttpCode(200)
  async result(@Headers('authorization') authorization: string | undefined, @Number_() number: string, @Body() dto: Gmp3ResultDto) {
    const ctx = await this.ctx(authorization);
    if (!NUMBER.test(number)) throw new NotFoundException({ statusCode: 404, code: 'FISCAL_ORDER_NOT_FOUND', message: 'Emir bulunamadı.' });
    const b = { accountId: ctx.accountId, branchId: ctx.branchId, terminalId: ctx.terminalId };
    return this.db.run({ accountId: ctx.accountId }, tx => this.gmp3.result(tx, b, number, dto));
  }
}
