/**
 * Tek, global kimlik ve yetki kapısı.
 *
 * Sıra: @Public → geç. Bearer jeton doğrulanır. @UserOnly → yalnızca
 * kullanıcı kimliği yeter. Diğer her uç `X-Account-Id` başlığıyla hesap
 * seçer; kişi o hesabın aktif üyesi değilse 403. Uç bir izin bildiriyorsa
 * rol bu izni hiçbir kapsamda taşımıyorsa 403 (varsayılan kapalı).
 */
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';

import { AccessService } from '../access/access.service';
import { PERMISSION_KEY, PUBLIC_KEY, USER_ONLY_KEY } from './decorators';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly accessService: AccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const req = context.switchToHttp().getRequest();
    const userId = await this.verifyBearer(req.headers['authorization']);
    req.userId = userId;

    if (this.reflector.getAllAndOverride<boolean>(USER_ONLY_KEY, targets)) return true;

    const accountId = req.headers['x-account-id'];
    if (typeof accountId !== 'string' || !UUID.test(accountId)) {
      throw new ForbiddenException('Hesap seçilmedi.');
    }

    const loaded = await this.accessService.load(userId, accountId);
    if (!loaded.ok) throw new ForbiddenException('Bu hesaba erişiminiz yok.');
    if (loaded.accountStatus === 'SUSPENDED') {
      throw new ForbiddenException('Hesap askıya alınmış.');
    }
    if (loaded.accountStatus === 'READ_ONLY' && !SAFE_METHODS.has(req.method)) {
      throw new ForbiddenException('Hesap salt okunur durumda.');
    }
    req.access = loaded.access;

    const required = this.reflector.getAllAndOverride<string | undefined>(PERMISSION_KEY, targets);
    if (required && !loaded.access.has(required)) {
      throw new ForbiddenException('Bu işlem için yetkiniz yok.');
    }
    return true;
  }

  private async verifyBearer(header: unknown): Promise<string> {
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
      throw new UnauthorizedException();
    }
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string }>(header.slice(7));
      if (!payload?.sub || !UUID.test(payload.sub)) throw new Error('sub');
      return payload.sub;
    } catch {
      throw new UnauthorizedException();
    }
  }
}
