import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, Min, ValidateIf } from 'class-validator';
import type { Response } from 'express';

import { Access } from '../../access/access';
import { CurrentAccess, Public } from '../../common/decorators';
import { RateLimit } from '../../common/rate-limit';
import { MAX_AMOUNT } from './party-relations.calc';
import { StatementMailService } from './statement-mail.service';
import { DisputeMailService } from './dispute-mail.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());
const nullable = (_: unknown, v: unknown) => v !== null;
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);

export class EmailLetterDto {
  /** Cari kartındaki adres yerine kullanılacak adres. */
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(3, 200) to?: string | null;
}

export class RoundMailSettingsDto {
  @IsBoolean() attachPdf!: boolean;
}

export class EmailRoundDto {
  /** Daha önce gönderilenleri de yeniden gönder. */
  @IsOptional() @Transform(bool) @IsBoolean() resend?: boolean;
}

export class LinkAnswerDto {
  @IsIn(['AGREED', 'DISAGREED']) response!: 'AGREED' | 'DISAGREED';
  /** Mutabık değilse kendi kayıtlarındaki net bakiye (kuruş; artı: firmaya borçlu). */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(-MAX_AMOUNT) @Max(MAX_AMOUNT) reportedBalance?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 1000) note?: string | null;
  /** Cevabı veren kişinin adı. */
  @IsString() @Length(2, 80) name!: string;
}

/** Mutabakat mektubunu e-postayla gönderme (FINANCE modülü, cari yazma izni). */
@Controller('finance')
export class StatementMailController {
  constructor(private readonly svc: StatementMailService) {}

  @Post('statement-letters/:id/email')
  @HttpCode(200)
  email(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: EmailLetterDto) {
    return this.svc.emailLetter(access, id, dto.to);
  }

  @Post('statement-rounds/:id/email')
  @HttpCode(200)
  emailRound(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: EmailRoundDto) {
    return this.svc.emailRound(access, id, dto.resend === true);
  }

  @Post('statement-rounds/:id/email-settings')
  @HttpCode(200)
  emailSettings(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RoundMailSettingsDto) {
    return this.svc.roundEmailSettings(access, id, dto.attachPdf);
  }
}

/** Karşı tarafın oturumsuz cevap sayfası (imzalı bağlantı). */
@Controller('public/mutabakat')
@Public()
@RateLimit({ name: 'mutabakat-baglanti', limit: 30, windowSec: 60, by: ['ip'] })
export class StatementLinkController {
  constructor(private readonly svc: StatementMailService) {}

  @Get(':token')
  view(@Param('token') token: string) {
    return this.svc.publicLetter(token);
  }

  @Get(':token/pdf')
  async pdf(@Param('token') token: string, @Res() res: Response) {
    const file = await this.svc.publicPdf(token);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  @Post(':token/answer')
  @HttpCode(200)
  answer(@Param('token') token: string, @Body() dto: LinkAnswerDto) {
    return this.svc.publicAnswer(token, dto);
  }
}

// ---------------------------------------------------------------------------
// u-muhasebe B15: fatura itirazının tedarikçiye e-postası ve cevap bağlantısı
// ---------------------------------------------------------------------------

export class DisputeLinkAnswerDto {
  @IsIn(['ACCEPTED', 'REJECTED']) reply!: 'ACCEPTED' | 'REJECTED';
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 1000) note?: string | null;
  @IsString() @Length(2, 80) name!: string;
}

@Controller('finance')
export class DisputeMailController {
  constructor(private readonly svc: DisputeMailService) {}

  @Post('invoice-disputes/:id/email')
  @HttpCode(200)
  email(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: EmailLetterDto) {
    return this.svc.email(access, id, dto.to);
  }
}

/** Karşı tarafın oturumsuz itiraz cevap sayfası (imzalı bağlantı). */
@Controller('public/itiraz')
@Public()
@RateLimit({ name: 'itiraz-baglanti', limit: 30, windowSec: 60, by: ['ip'] })
export class DisputeLinkController {
  constructor(private readonly svc: DisputeMailService) {}

  @Get(':token')
  view(@Param('token') token: string) {
    return this.svc.publicDispute(token);
  }

  @Post(':token/answer')
  @HttpCode(200)
  answer(@Param('token') token: string, @Body() dto: DisputeLinkAnswerDto) {
    return this.svc.publicAnswer(token, dto);
  }
}
