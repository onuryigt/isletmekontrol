import {
  Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, Public } from '../common/decorators';
import { CurrentPlatformAdmin, type PlatformActor, PlatformOnly } from '../platform/decorators';
import { contentDisposition } from './downloads';
import { ReleaseCreateDto, ReleasePublishDto, ReleaseUpdateDto, ReleaseWithdrawDto, UploadQueryDto } from './downloads.dto';
import { DownloadsService } from './downloads.service';

/** Firma paneli: indirme merkezi. Her hesap üyesi listeyi görür; modülü olmayan ürün kilitlidir. */
@Controller('downloads')
export class DownloadsController {
  constructor(private readonly downloads: DownloadsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@CurrentAccess() access: Access) {
    return this.downloads.list(access);
  }

  @Post(':id/link')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  link(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.downloads.link(access, id);
  }

  @Get(':id/qr')
  @Header('Cache-Control', 'no-store')
  qr(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.downloads.qr(access, id);
  }

  /**
   * Kısa ömürlü imzalı bağlantıyla dosya. Oturum başlığı gerekmez (tarayıcı
   * bağlantısı); yetki jetonda ve sunucuda yeniden denetlenir. Dosya akışla
   * gönderilir, belleğe alınmaz.
   */
  @Get('file/:token')
  @Public()
  async file(@Param('token') token: string, @Res() res: Response) {
    const f = await this.downloads.openByToken(token);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader('Content-Length', String(f.size));
    res.setHeader('Content-Disposition', contentDisposition(f.fileName));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Checksum-Sha256', f.sha256);
    f.stream.on('error', () => res.destroy());
    f.stream.pipe(res);
  }
}

/** Sürüm yükleme ve yayın: yalnız platform yöneticisi (ADMIN, 2FA oturumu). */
@Controller('platform/downloads')
export class PlatformDownloadsController {
  constructor(private readonly downloads: DownloadsService) {}

  @Get()
  @PlatformOnly('ADMIN')
  list(@CurrentPlatformAdmin() actor: PlatformActor) {
    return this.downloads.listAdmin(actor);
  }

  @Post()
  @PlatformOnly('ADMIN')
  create(@CurrentPlatformAdmin() actor: PlatformActor, @Body() dto: ReleaseCreateDto) {
    return this.downloads.create(actor, dto);
  }

  @Patch(':id')
  @PlatformOnly('ADMIN')
  update(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReleaseUpdateDto) {
    return this.downloads.update(actor, id, dto);
  }

  /**
   * Dosya ham gövdeyle gelir (`Content-Type: application/octet-stream`,
   * `?ad=<dosya adı>`); çok parçalı form kullanılmaz ki dosya belleğe alınmasın.
   */
  @Put(':id/file')
  @PlatformOnly('ADMIN')
  upload(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string, @Query() q: UploadQueryDto, @Req() req: Request) {
    return this.downloads.upload(actor, id, q.ad, req);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @PlatformOnly('ADMIN')
  publish(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReleasePublishDto) {
    return this.downloads.publish(actor, id, dto.makeCurrent ?? true);
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  @PlatformOnly('ADMIN')
  withdraw(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReleaseWithdrawDto) {
    return this.downloads.withdraw(actor, id, dto.reason);
  }

  @Delete(':id')
  @PlatformOnly('ADMIN')
  remove(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.downloads.remove(actor, id);
  }
}
