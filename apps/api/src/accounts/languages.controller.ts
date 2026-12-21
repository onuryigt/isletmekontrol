import { BadRequestException, Body, Controller, Get, Header, HttpCode, Put } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, ValidateIf } from 'class-validator';

import type { Access } from '../access/access';
import { audit } from '../audit/audit';
import { AllowWhenReadOnly, CurrentAccess, OwnerOnly } from '../common/decorators';
import { PrismaService } from '../db/prisma.service';
import { forgetAccountLanguage } from '../i18n/language';
import { effectiveLanguage, normalizeLanguages, PANEL_LANGUAGES, type PanelLanguage } from './languages';

const LANGUAGE_MESSAGE = `Dil şunlardan biri olmalı: ${PANEL_LANGUAGES.join(', ')}.`;

export class AccountLanguagesDto {
  @IsIn(PANEL_LANGUAGES, { message: LANGUAGE_MESSAGE })
  defaultLanguage!: PanelLanguage;
  @IsArray() @ArrayMaxSize(PANEL_LANGUAGES.length * 2)
  @IsIn(PANEL_LANGUAGES, { each: true, message: LANGUAGE_MESSAGE })
  languages!: PanelLanguage[];
}

export class MyLanguageDto {
  /** Boş: hesabın varsayılan diline dön. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @IsIn(PANEL_LANGUAGES, { message: LANGUAGE_MESSAGE })
  language!: PanelLanguage | null;
}

/**
 * Panel dili. Hesap sahibi varsayılan dili ve kişilerin seçebileceği dilleri
 * belirler; her kişi kendi dilini seçer (üyeliğinde saklanır, cihazdan bağımsız).
 */
@Controller('account/languages')
export class AccountLanguagesController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  read(@CurrentAccess() access: Access) {
    return this.db.run(access, async (tx) => {
      const account = await tx.account.findUniqueOrThrow({ where: { id: access.accountId }, select: { defaultLanguage: true, languages: true } });
      const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { language: true } });
      return {
        available: PANEL_LANGUAGES,
        defaultLanguage: effectiveLanguage(account),
        languages: normalizeLanguages(effectiveLanguage(account), account.languages),
        myLanguage: me?.language ?? null,
        language: effectiveLanguage(account, me?.language),
      };
    });
  }

  @Put()
  @OwnerOnly()
  @HttpCode(200)
  update(@CurrentAccess() access: Access, @Body() dto: AccountLanguagesDto) {
    const languages = normalizeLanguages(dto.defaultLanguage, dto.languages);
    return this.db.run(access, async (tx) => {
      const before = await tx.account.findUniqueOrThrow({ where: { id: access.accountId }, select: { defaultLanguage: true, languages: true } });
      await tx.account.update({ where: { id: access.accountId }, data: { defaultLanguage: dto.defaultLanguage, languages } });
      // Kapatılan dili seçmiş kişiler varsayılana döner (kayıt boşaltılır).
      const cleared = await tx.membership.updateMany({
        where: { accountId: access.accountId, language: { notIn: languages } },
        data: { language: null },
      });
      await audit(tx, access, {
        action: 'account.languages_changed', entityType: 'Account', entityId: access.accountId,
        meta: { from: { defaultLanguage: before.defaultLanguage, languages: before.languages }, to: { defaultLanguage: dto.defaultLanguage, languages }, cleared: cleared.count },
      });
      return { defaultLanguage: dto.defaultLanguage, languages };
    }).finally(() => forgetAccountLanguage(access.accountId));
  }

  /** Kişinin kendi seçimi. Salt okunur hesapta da çalışır: yalnız görünümü değiştirir. */
  @Put('me')
  @AllowWhenReadOnly()
  @HttpCode(200)
  choose(@CurrentAccess() access: Access, @Body() dto: MyLanguageDto) {
    return this.db.run(access, async (tx) => {
      const account = await tx.account.findUniqueOrThrow({ where: { id: access.accountId }, select: { defaultLanguage: true, languages: true } });
      const language = dto.language ?? null;
      if (language && !normalizeLanguages(effectiveLanguage(account), account.languages).includes(language)) {
        throw new BadRequestException('Bu dil hesabınızda açık değil.');
      }
      await tx.membership.update({ where: { id: access.membershipId }, data: { language } });
      return { myLanguage: language, language: effectiveLanguage(account, language) };
    });
  }
}
