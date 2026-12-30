/**
 * Dış asistan bağlayıcıları için OAuth akışı (ai2).
 *
 * Sohbet uygulamalarının bağlayıcısına yalnız MCP sunucu adresi yazılır;
 * bağlayıcı üst veriyi bulur, kendini kaydeder ve kişiyi paneldeki onay
 * ekranına gönderir. Kişi kapsamı (veri grupları, yazma izni, süre) seçip
 * onaylarsa bir dış asistan bağlantısı (ai_connections, client_kind OAUTH)
 * açılır ve bağlayıcı kodu jetonla değiştirir. Jeton, elle oluşturulan
 * bağlantı jetonuyla aynı kurallara tabidir: süreli, iptal edilebilir,
 * her çağrıda kişinin güncel yetkisi.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { loadAiSettings } from './ai.service';
import { hashMcpToken, MAX_ACTIVE_CONNECTIONS, MAX_CONNECTION_DAYS, newMcpToken } from './connections.service';
import { AiToolsService } from './tools';
import { allowsAllCategories, CategoryChoice, CONNECTION_CATEGORIES, chosenCategories, readableCategories, readToolViews } from './connection-scope';
import { cleanClientName, isChallenge, issueClientId, issueCode, MAX_REDIRECT_URIS, OAUTH_CODE_TTL_MS, oauthKey, pkceMatches, readClientId, readCode, redirectUriError, withParams } from './oauth';
import { newWriteGrant, usableWriteTools, writeToolView } from './write-tools';
import { tmsg } from '../i18n/msg';

const DAY = 86_400_000;

/** RFC 6749 hatası. */
export class OAuthError extends Error {
  constructor(
    readonly error: string,
    readonly description: string,
    readonly status = 400,
  ) {
    super(description);
  }
}

export interface AuthorizeParams {
  response_type?: unknown;
  client_id?: unknown;
  redirect_uri?: unknown;
  code_challenge?: unknown;
  code_challenge_method?: unknown;
  state?: unknown;
  scope?: unknown;
  resource?: unknown;
}

export interface ApproveInput extends CategoryChoice {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
  name?: string;
  write?: boolean;
  writeTools?: string[];
  days?: number;
}

@Injectable()
export class AiOAuthService {
  now: () => Date = () => new Date();
  private key = () => oauthKey();

  constructor(private readonly db: PrismaService, private readonly tools: AiToolsService) {}

  register(body: unknown) {
    const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const uris = b.redirect_uris;
    if (!Array.isArray(uris) || !uris.length) throw new OAuthError('invalid_redirect_uri', 'En az bir dönüş adresi (redirect_uris) gerekli.');
    if (uris.length > MAX_REDIRECT_URIS) throw new OAuthError('invalid_redirect_uri', `En çok ${MAX_REDIRECT_URIS} dönüş adresi kaydedilebilir.`);
    for (const u of uris) {
      const e = redirectUriError(u);
      if (e) throw new OAuthError('invalid_redirect_uri', e);
    }
    const method = b.token_endpoint_auth_method;
    if (method !== undefined && method !== 'none') throw new OAuthError('invalid_client_metadata', 'Yalnız gizlisiz istemci (token_endpoint_auth_method: none) desteklenir.');
    const grants = b.grant_types;
    if (grants !== undefined && (!Array.isArray(grants) || grants.some((g) => g !== 'authorization_code'))) {
      throw new OAuthError('invalid_client_metadata', 'Yalnız authorization_code akışı desteklenir.');
    }
    const name = cleanClientName(b.client_name);
    const issuedAt = Math.floor(this.now().getTime() / 1000);
    const clientId = issueClientId(this.key(), { name, redirectUris: uris as string[], issuedAt });
    return {
      client_id: clientId,
      client_id_issued_at: issuedAt,
      client_name: name,
      redirect_uris: uris,
      grant_types: ['authorization_code'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  /** İstemci ve dönüş adresini doğrular; dönüş adresine yönlendirmek güvenli hale gelir. */
  client(clientId: unknown, redirectUri: unknown) {
    const c = readClientId(this.key(), clientId);
    if (!c) throw new OAuthError('invalid_client', tmsg('İstemci kimliği geçersiz.'));
    if (typeof redirectUri !== 'string' || !c.redirectUris.includes(redirectUri)) throw new OAuthError('invalid_request', tmsg('Dönüş adresi bu istemci için kayıtlı değil.'));
    return c;
  }

  /**
   * /oauth/authorize: istemci hatasında yönlendirme yapılmaz (açık yönlendirmeye
   * karşı); diğer hatalar dönüş adresine `error` ile bildirilir.
   */
  authorize(q: AuthorizeParams, consentBase: string): { redirect: string } {
    this.client(q.client_id, q.redirect_uri);
    const redirectUri = q.redirect_uri as string;
    const state = typeof q.state === 'string' ? q.state.slice(0, 500) : undefined;
    const fail = (error: string, description: string) => ({ redirect: withParams(redirectUri, { error, error_description: description, state }) });
    if (q.response_type !== 'code') return fail('unsupported_response_type', 'Yalnız response_type=code desteklenir.');
    if (q.code_challenge_method !== 'S256') return fail('invalid_request', 'PKCE zorunlu: code_challenge_method=S256.');
    if (!isChallenge(q.code_challenge)) return fail('invalid_request', 'code_challenge geçersiz.');
    const params = new URLSearchParams({ client_id: q.client_id as string, redirect_uri: redirectUri, code_challenge: q.code_challenge as string });
    if (state !== undefined) params.set('state', state);
    if (typeof q.scope === 'string') params.set('scope', q.scope.slice(0, 200));
    return { redirect: `${consentBase}?${params.toString()}` };
  }

  /** Onay ekranının ihtiyacı: istemci adı, dönüş alan adı ve hesabın durumu. */
  async request(access: Access, clientId: string, redirectUri: string, state?: string) {
    let c;
    try {
      c = this.client(clientId, redirectUri);
    } catch (e) {
      throw new BadRequestException({ statusCode: 400, code: 'AI_OAUTH_CLIENT', message: (e as Error).message });
    }
    const settings = await this.db.run(access, (tx) => loadAiSettings(tx, access.accountId));
    return {
      clientName: c.name,
      redirectHost: new URL(redirectUri).host,
      connectionsEnabled: settings.connectionsEnabled,
      maxDays: MAX_CONNECTION_DAYS,
      categories: CONNECTION_CATEGORIES,
      suggestedName: c.name.slice(0, 60),
      /** Boş seçim onaylanamaz; hepsi için `allCategories: true` gönderilir. */
      requiresCategoryChoice: true,
      canWrite: ['INVOICE_CREATE', 'FINANCE_MANAGE', 'SHIFT_MANAGE'].some((p) => access.has(p)),
      /** Kişinin bu bağlantıya verebileceği yazma araçları. */
      writeTools: usableWriteTools(access).map(writeToolView),
      /** Grup yerine tek tek seçilebilen raporlar. */
      readTools: readToolViews(this.tools.available(access)),
      denyUrl: withParams(redirectUri, { error: 'access_denied', error_description: 'Kullanıcı erişimi reddetti.', state }),
    };
  }

  async approve(access: Access, input: ApproveInput) {
    let c;
    try {
      c = this.client(input.clientId, input.redirectUri);
    } catch (e) {
      throw new BadRequestException({ statusCode: 400, code: 'AI_OAUTH_CLIENT', message: (e as Error).message });
    }
    if (!isChallenge(input.codeChallenge)) throw new BadRequestException('code_challenge geçersiz.');
    const days = input.days ?? 30;
    if (!Number.isInteger(days) || days < 1 || days > MAX_CONNECTION_DAYS) throw new BadRequestException(tmsg('Süre 1 ile {gun} gün arasında olmalı.', { gun: MAX_CONNECTION_DAYS }));
    const scope = chosenCategories(input, input.name !== undefined || input.writeTools !== undefined);
    const grant = newWriteGrant(access, input);
    const now = this.now();
    const row = await this.db.run(access, async (tx) => {
      const settings = await loadAiSettings(tx, access.accountId);
      if (!settings.connectionsEnabled) throw new ForbiddenException({ statusCode: 403, code: 'AI_FEATURE_OFF', message: 'Dış asistan bağlantıları yapay zekâ ayarlarında kapalı.' });
      const active = await tx.aiConnection.count({ where: { membershipId: access.membershipId, revokedAt: null, expiresAt: { gt: now } } });
      if (active >= MAX_ACTIVE_CONNECTIONS) {
        throw new ConflictException({ statusCode: 409, code: 'AI_CONNECTION_LIMIT', message: tmsg('En çok {sayi} etkin bağlantınız olabilir. Kullanmadığınız bir bağlantıyı iptal edin.', { sayi: MAX_ACTIVE_CONNECTIONS }) });
      }
      // Jeton, kod karşılığında verilir; o ana kadar hiçbir jetonla eşleşmeyen bir yer tutucu durur.
      const placeholder = createHash('sha256').update(`pending:${randomBytes(32).toString('hex')}`).digest('hex');
      const r = await tx.aiConnection.create({
        data: {
          accountId: access.accountId,
          membershipId: access.membershipId,
          userId: access.userId,
          name: input.name ?? c.name.slice(0, 60),
          prefix: 'oauth',
          tokenHash: placeholder,
          ...scope,
          expiresAt: new Date(now.getTime() + days * DAY),
          ...grant,
          clientKind: 'OAUTH',
          oauthClientName: c.name,
          oauthRedirectHost: new URL(input.redirectUri).host.slice(0, 255),
          oauthPending: true,
        },
      });
      await audit(tx, access, {
        action: 'ai.oauth_authorized',
        entityType: 'AI_CONNECTION',
        entityId: r.id,
        meta: { client: c.name, name: r.name, redirectHost: r.oauthRedirectHost, days, categories: scope.categories, allCategories: allowsAllCategories(scope), ...(scope.readTools ? { readTools: scope.readTools } : {}), write: grant.writeEnabled, ...(grant.writeTools.length ? { writeTools: grant.writeTools } : {}) },
      });
      return r;
    });
    const code = issueCode(this.key(), {
      connectionId: row.id,
      accountId: access.accountId,
      clientId: input.clientId,
      redirectUri: input.redirectUri,
      codeChallenge: input.codeChallenge,
      expiresAt: now.getTime() + OAUTH_CODE_TTL_MS,
    });
    return { redirectTo: withParams(input.redirectUri, { code, state: input.state }) };
  }

  /** /oauth/token: kodu PKCE ile doğrular, tek kullanımlık olarak jetona çevirir. */
  async token(body: Record<string, unknown>) {
    if (body.grant_type !== 'authorization_code') throw new OAuthError('unsupported_grant_type', 'Yalnız authorization_code desteklenir.');
    const clientId = body.client_id;
    const redirectUri = body.redirect_uri;
    if (typeof clientId !== 'string' || typeof redirectUri !== 'string') throw new OAuthError('invalid_request', 'client_id ve redirect_uri gerekli.');
    const c = readClientId(this.key(), clientId);
    if (!c) throw new OAuthError('invalid_client', 'İstemci kimliği geçersiz.', 401);
    if (!c.redirectUris.includes(redirectUri)) throw new OAuthError('invalid_grant', 'Dönüş adresi bu istemci için kayıtlı değil.');
    const now = this.now();
    const code = readCode(this.key(), body.code, clientId, redirectUri, now.getTime());
    if (!code.ok) throw new OAuthError('invalid_grant', code.reason);
    if (!pkceMatches(body.code_verifier, code.codeChallenge)) throw new OAuthError('invalid_grant', 'PKCE doğrulaması başarısız.');
    const token = newMcpToken();
    const conn = await this.db.run({ accountId: code.accountId }, async (tx) => {
      const { count } = await tx.aiConnection.updateMany({
        where: { id: code.connectionId, oauthPending: true, revokedAt: null, expiresAt: { gt: now } },
        data: { oauthPending: false, tokenHash: hashMcpToken(token), prefix: token.slice(0, 10) },
      });
      if (!count) return null;
      return tx.aiConnection.findUnique({ where: { id: code.connectionId }, select: { expiresAt: true, categories: true, allCategories: true, writeEnabled: true } });
    });
    if (!conn) throw new OAuthError('invalid_grant', 'Kod daha önce kullanıldı ya da bağlantı iptal edildi.');
    const scope = [...(readableCategories(conn) ?? CONNECTION_CATEGORIES).map((x) => `read:${x.toLowerCase()}`), ...(conn.writeEnabled ? ['write:draft'] : [])].join(' ');
    return {
      access_token: token,
      token_type: 'Bearer',
      expires_in: Math.max(0, Math.floor((conn.expiresAt.getTime() - now.getTime()) / 1000)),
      scope,
    };
  }
}
