/**
 * Hediye ve ön ödemeli kart uçları (docs/sozlesme/hediye-karti.md).
 *
 * Panel (`/finance/gift-cards/...`): cari okuma izinleriyle görülür,
 * FINANCE_MANAGE ile düzenlenir. Satış ekranı (`/pos/gift-cards/...`): kart
 * okutma, para yükleme, yüklemeyi geri alma, SMS kodu. Harcama ödeme
 * komutuyladır (PAY + sağlayıcısı GIFT_CARD olan yöntem + `giftCardNumber`).
 */
import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../../access/access';
import { AuditService } from '../../audit/audit.service';
import { CurrentAccess, Public } from '../../common/decorators';
import type { LedgerFile } from '../../finance/ledger-common';
import { requestLanguage } from '../../i18n/language';
import { ReverseCollectionDto } from '../pos5-extras.dto';
import { PosAuthService } from '../pos-auth.service';
import { CardExportQueryDto, CardListQueryDto, CreateGiftGroupDto, GenerateCardsDto, GiftBusinessQueryDto, GiftLoadDto, GiftLookupDto, GrantDto, ImportCardsDto, MovementExportQueryDto, MovementQueryDto, UpdateCardDto, UpdateGiftGroupDto } from './gift-cards.dto';
import { GiftCardsService } from './gift-cards.service';

const Id = () => Param('id', new ParseUUIDPipe());
type H = string | undefined;

@Controller('finance/gift-cards')
export class GiftCardPanelController {
  constructor(
    private readonly gifts: GiftCardsService,
    private readonly audit: AuditService,
  ) {}

  private async send(access: Access, res: Response, file: LedgerFile, report: string) {
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: report, meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  @Get('groups')
  groups(@CurrentAccess() access: Access, @Query() q: GiftBusinessQueryDto) {
    return this.gifts.groups(access, q);
  }

  @Post('groups')
  createGroup(@CurrentAccess() access: Access, @Body() dto: CreateGiftGroupDto) {
    return this.gifts.createGroup(access, dto);
  }

  @Patch('groups/:id')
  updateGroup(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateGiftGroupDto) {
    return this.gifts.updateGroup(access, id, dto);
  }

  /** Kartla gelen hesapların ve kullanılmayan kartların özeti. */
  @Get('results')
  results(@CurrentAccess() access: Access, @Query() q: GiftBusinessQueryDto) {
    return this.gifts.results(access, q.businessId);
  }

  @Get('cards')
  cards(@CurrentAccess() access: Access, @Query() q: CardListQueryDto) {
    return this.gifts.cards(access, q);
  }

  @Post('cards/generate')
  generate(@CurrentAccess() access: Access, @Body() dto: GenerateCardsDto) {
    return this.gifts.generate(access, dto);
  }

  @Post('cards/import')
  import(@CurrentAccess() access: Access, @Body() dto: ImportCardsDto) {
    return this.gifts.import(access, dto);
  }

  @Post('cards/grant')
  @HttpCode(200)
  grant(@CurrentAccess() access: Access, @Body() dto: GrantDto) {
    return this.gifts.grant(access, dto);
  }

  @Get('cards/export')
  async exportCards(@CurrentAccess() access: Access, @Query() q: CardExportQueryDto, @Res() res: Response) {
    await this.send(access, res, await this.gifts.exportCards(access, q, await requestLanguage()), 'gift-cards');
  }

  @Patch('cards/:id')
  updateCard(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateCardDto) {
    return this.gifts.updateCard(access, id, dto);
  }

  @Get('movements')
  movements(@CurrentAccess() access: Access, @Query() q: MovementQueryDto) {
    return this.gifts.movements(access, q);
  }

  @Get('movements/export')
  async exportMovements(@CurrentAccess() access: Access, @Query() q: MovementExportQueryDto, @Res() res: Response) {
    await this.send(access, res, await this.gifts.exportMovements(access, q, await requestLanguage()), 'gift-card-movements');
  }
}

/** Satış terminali: cihaz anahtarı + personel oturumu. */
@Controller('pos/gift-cards')
@Public()
export class GiftCardTerminalController {
  constructor(
    private readonly auth: PosAuthService,
    private readonly gifts: GiftCardsService,
  ) {}

  @Post('lookup')
  @HttpCode(200)
  async lookup(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Body() dto: GiftLookupDto) {
    return this.gifts.lookup(await this.auth.staff(a, s), dto.number);
  }

  @Post(':id/load')
  @HttpCode(200)
  async load(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string, @Body() dto: GiftLoadDto) {
    return this.gifts.load(await this.auth.staff(a, s), id, dto);
  }

  @Post(':id/code')
  @HttpCode(200)
  async code(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string) {
    return this.gifts.sendCode(await this.auth.staff(a, s), id);
  }

  /** `id`: yüklemenin istek kimliği (`clientRequestId`). */
  @Get('loads/:id')
  async result(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string) {
    return this.gifts.loadResult(await this.auth.staff(a, s), id);
  }

  /** `id`: yükleme hareketi. */
  @Post('loads/:id/reverse')
  @HttpCode(200)
  async reverse(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Id() id: string, @Body() dto: ReverseCollectionDto) {
    return this.gifts.reverseLoad(await this.auth.staff(a, s), id, dto);
  }
}
