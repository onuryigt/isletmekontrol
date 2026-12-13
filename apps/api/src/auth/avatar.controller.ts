import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, CurrentUserId, UserOnly } from '../common/decorators';
import { AvatarUpload, AvatarService } from './avatar.service';
import { AvatarUploadInterceptor } from './avatar-upload.interceptor';

function sendImage(res: Response, file: { data: Buffer; mimeType: string }) {
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Length', String(file.data.length));
  // Kişiye özel: ortak önbelleklerde tutulmaz; istemci adrese tarih ekleyerek tazeler.
  res.setHeader('Cache-Control', 'private, no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.end(file.data);
}

/** Profil fotoğrafı (53. aşama): kişinin kendisi, hesap seçmeden. */
@Controller('me/avatar')
@UserOnly()
export class MeAvatarController {
  constructor(private readonly avatars: AvatarService) {}

  @Get()
  async get(@CurrentUserId() userId: string, @Res() res: Response) {
    sendImage(res, await this.avatars.mine(userId));
  }

  @Post()
  @HttpCode(200)
  @UseInterceptors(AvatarUploadInterceptor)
  set(@CurrentUserId() userId: string, @UploadedFile() file: AvatarUpload | undefined) {
    return this.avatars.set(userId, file);
  }

  @Delete()
  remove(@CurrentUserId() userId: string) {
    return this.avatars.remove(userId);
  }
}

/** Seçili hesaptaki bir kişinin profil fotoğrafı (kişinin kendisi ya da onu görebilen yönetici). */
@Controller('members')
export class MemberAvatarController {
  constructor(private readonly avatars: AvatarService) {}

  @Get(':id/avatar')
  async get(@CurrentAccess() access: Access, @Param('id', new ParseUUIDPipe()) id: string, @Res() res: Response) {
    sendImage(res, await this.avatars.ofMember(access, id));
  }
}
