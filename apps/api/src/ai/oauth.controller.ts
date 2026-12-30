/**
 * Dış asistan bağlayıcıları için OAuth uçları (ai2).
 *
 * Kök adres (issuer) sitenin kendisidir; üst veri `/.well-known/...` altında,
 * uçlar API önekinin (`/api`) altındadır. Ters vekil `/.well-known/oauth-*`
 * yollarını önek atmadan API'ye iletir (deploy/Caddyfile).
 */
import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req, Res } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import type { Request, Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, Public, RequirePermission } from '../common/decorators';
import { RATE_LIMITER, RateLimiter } from '../common/rate-limit';
import { ConnectionName, ReadToolNames, WriteToolNames } from './ai.dto';
import { CONNECTION_CATEGORIES } from './connection-scope';
import { AiOAuthService, AuthorizeParams, OAuthError } from './oauth.service';

/** Sitenin dışarıdan görünen kökü: AI_PUBLIC_ORIGIN, yoksa isteğin kendisi. */
export function publicOrigin(req: Request, env: NodeJS.ProcessEnv = process.env): string {
  const fixed = env.AI_PUBLIC_ORIGIN?.replace(/\/$/, '');
  if (fixed) return fixed;
  return `${req.protocol}://${req.get('host') ?? 'localhost'}`;
}

/** API'nin sitede sunulduğu önek (Caddy `/api` önekini atar). */
export function apiPrefix(env: NodeJS.ProcessEnv = process.env): string {
  const p = env.AI_PUBLIC_API_PREFIX ?? '/api';
  return p === '/' ? '' : p.replace(/\/$/, '');
}

export const CONSENT_PATH = '/baglan/yapay-zeka';

export function resourceMetadataUrl(req: Request): string {
  return `${publicOrigin(req)}/.well-known/oauth-protected-resource${apiPrefix()}/mcp`;
}

const ip = (req: Request) => req.ip ?? 'unknown';

function sendOAuthError(res: Response, e: unknown) {
  if (e instanceof OAuthError) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(e.status).json({ error: e.error, error_description: e.description });
    return;
  }
  throw e;
}

export class OAuthRequestQueryDto {
  @IsString() @MaxLength(4000) client_id!: string;
  @IsString() @MaxLength(500) redirect_uri!: string;
  @IsOptional() @IsString() @MaxLength(500) state?: string;
}

export class OAuthApproveDto {
  @IsString() @MaxLength(4000) clientId!: string;
  @IsString() @MaxLength(500) redirectUri!: string;
  @IsString() @MaxLength(128) codeChallenge!: string;
  @IsOptional() @IsString() @MaxLength(500) state?: string;
  /** Listede görünecek ad; verilmezse asistanın kendi adı. */
  @IsOptional() @ConnectionName() name?: string;
  /** Boş dizi reddedilir; alan hiç yoksa eski ekrandır (bütün gruplar). */
  @IsOptional() @IsArray() @ArrayMaxSize(4) @IsIn(CONNECTION_CATEGORIES, { each: true }) categories?: string[];
  /** Bütün gruplar açıkça seçildi. */
  @IsOptional() @IsBoolean() allCategories?: boolean;
  /** Grup yerine tek tek seçilen raporlar. */
  @IsOptional() @ReadToolNames() readTools?: string[];
  @IsOptional() @IsBoolean() write?: boolean;
  /** İzin verilen yazma araçları; verilirse yazma iznini bu liste belirler. */
  @IsOptional() @WriteToolNames() writeTools?: string[];
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(90) days?: number;
}

@Controller('.well-known')
@Public()
export class OAuthMetadataController {
  private resource(req: Request) {
    const origin = publicOrigin(req);
    return {
      resource: `${origin}${apiPrefix()}/mcp`,
      authorization_servers: [origin],
      bearer_methods_supported: ['header'],
      scopes_supported: [...CONNECTION_CATEGORIES.map((c) => `read:${c.toLowerCase()}`), 'write:draft'],
      resource_name: 'İşletme Kontrol',
    };
  }

  @Get('oauth-protected-resource')
  protectedResource(@Req() req: Request) {
    return this.resource(req);
  }

  @Get('oauth-protected-resource/*path')
  protectedResourcePath(@Req() req: Request) {
    return this.resource(req);
  }

  @Get('oauth-authorization-server')
  authorizationServer(@Req() req: Request) {
    const origin = publicOrigin(req);
    const api = `${origin}${apiPrefix()}`;
    return {
      issuer: origin,
      authorization_endpoint: `${api}/oauth/authorize`,
      token_endpoint: `${api}/oauth/token`,
      registration_endpoint: `${api}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [...CONNECTION_CATEGORIES.map((c) => `read:${c.toLowerCase()}`), 'write:draft'],
      service_documentation: `${origin}/panel/yapay-zeka`,
    };
  }
}

@Controller('oauth')
@Public()
export class OAuthController {
  constructor(
    private readonly oauth: AiOAuthService,
    @Inject(RATE_LIMITER) private readonly limiter: RateLimiter,
  ) {}

  private limit(res: Response, key: string, n: number): boolean {
    const hit = this.limiter.hit(key, n, 60_000);
    if (hit.allowed) return true;
    res.setHeader('Retry-After', String(hit.retryAfterSec));
    res.status(429).json({ error: 'slow_down', error_description: 'Çok fazla istek; biraz sonra yeniden deneyin.' });
    return false;
  }

  @Post('register')
  register(@Req() req: Request, @Res() res: Response, @Body() body: unknown) {
    if (!this.limit(res, `oauth-register:${ip(req)}`, 20)) return;
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json(this.oauth.register(body));
    } catch (e) {
      sendOAuthError(res, e);
    }
  }

  @Get('authorize')
  authorize(@Req() req: Request, @Res() res: Response, @Query() q: AuthorizeParams) {
    if (!this.limit(res, `oauth-authorize:${ip(req)}`, 60)) return;
    try {
      const { redirect } = this.oauth.authorize(q, `${publicOrigin(req)}${CONSENT_PATH}`);
      res.redirect(302, redirect);
    } catch (e) {
      sendOAuthError(res, e);
    }
  }

  @Post('token')
  @HttpCode(200)
  async token(@Req() req: Request, @Res() res: Response, @Body() body: Record<string, unknown>) {
    if (!this.limit(res, `oauth-token:${ip(req)}`, 30)) return;
    try {
      const out = await this.oauth.token(body ?? {});
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      res.status(200).json(out);
    } catch (e) {
      sendOAuthError(res, e);
    }
  }
}

/** Panelden: onay ekranının bilgisi ve onay. */
@Controller('ai/oauth')
export class AiOAuthConsentController {
  constructor(private readonly oauth: AiOAuthService) {}

  @Get('request')
  @RequirePermission('AI_CONNECT')
  request(@CurrentAccess() access: Access, @Query() q: OAuthRequestQueryDto) {
    return this.oauth.request(access, q.client_id, q.redirect_uri, q.state);
  }

  @Post('approve')
  @HttpCode(200)
  @RequirePermission('AI_CONNECT')
  approve(@CurrentAccess() access: Access, @Body() dto: OAuthApproveDto) {
    return this.oauth.approve(access, dto);
  }
}
