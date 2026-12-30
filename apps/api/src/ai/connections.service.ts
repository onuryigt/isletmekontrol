/**
 * Dış asistan bağlantıları (MCP): ChatGPT, Claude gibi bir asistanın,
 * kişinin kendi yetkisiyle işletme verisini OKUMASI için kişiye özel jeton.
 *
 *  - Jeton yalnızca oluşturulurken bir kez gösterilir; veritabanında
 *    SHA-256 özeti tutulur.
 *  - En çok 90 gün geçerlidir; süresi dolan ya da iptal edilen jeton çalışmaz.
 *  - Jeton yetki taşımaz: her çağrıda kişinin güncel yetkisi yeniden okunur.
 *    Rolü daraltılan, hesaptan çıkarılan ya da modülü kapatılan kişinin
 *    jetonu da aynı anda daralır ya da durur.
 *  - Yazma araçları bağlantı başına kapalı başlar; açılınca yalnız taslak
 *    yazar ya da panelde onay bekleyen öneri bırakır (write-actions.service.ts).
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changed } from '../audit/changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { loadAiSettings } from './ai.service';
import { ConnectionCallQueryDto, ConnectionQueryDto, CreateConnectionDto } from './ai.dto';
import { assistantChanges } from './assistant-changes';
import { allowsAllCategories, chosenCategories, readableCategories } from './connection-scope';
import { reportPeriod } from '../reports/period';
import { grantedWriteTools, newWriteGrant } from './write-tools';
import { tmsg } from '../i18n/msg';
import { labelText } from '../i18n/label-text';

export const MCP_TOKEN_PREFIX = 'ikm_';
/** Kişi başı aynı anda etkin bağlantı sayısı. */
export const MAX_ACTIVE_CONNECTIONS = 10;
export const MAX_CONNECTION_DAYS = 90;
const DEFAULT_DAYS = 30;
const DAY = 86_400_000;

export function hashMcpToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function newMcpToken(): string {
  return MCP_TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

export interface ResolvedConnection {
  connection_id: string;
  account_id: string;
  membership_id: string;
  user_id: string;
  expires_at: Date;
}

export type ConnectionStatus = 'ACTIVE' | 'EXPIRED' | 'REVOKED';

export const CONNECTION_STATUS_LABEL: Record<ConnectionStatus, string> = {
  ACTIVE: 'Etkin',
  EXPIRED: 'Süresi doldu',
  REVOKED: 'İptal edildi',
};

type ConnectionRow = Prisma.AiConnectionGetPayload<object>;

const TIME_ZONE = 'Europe/Istanbul';

interface CallRow {
  id: string;
  connection_id: string;
  connection_name: string;
  membership_id: string;
  method: string;
  tool: string | null;
  ok: boolean;
  error: string | null;
  duration_ms: number;
  /** Saat dilimsiz UTC. */
  created_at: string;
}

const statusOf = (c: Pick<ConnectionRow, 'revokedAt' | 'expiresAt'>, now: Date): ConnectionStatus =>
  c.revokedAt ? 'REVOKED' : c.expiresAt <= now ? 'EXPIRED' : 'ACTIVE';

@Injectable()
export class AiConnectionsService {
  now: () => Date = () => new Date();

  constructor(private readonly db: PrismaService) {}

  private view(c: ConnectionRow, now: Date, names: Map<string, string>, access: Access) {
    const status = statusOf(c, now);
    return {
      id: c.id,
      name: c.name,
      prefix: c.prefix,
      categories: c.categories,
      allCategories: allowsAllCategories(c),
      /** Tek tek seçilen raporlar; boşsa gruptaki hepsi. */
      readTools: c.readTools,
      writeEnabled: c.writeEnabled,
      /** İzinli yazma araçları; yazma kapalıyken anahtar açılınca kullanılacaklar. */
      writeTools: grantedWriteTools(c.writeTools),
      clientKind: c.clientKind,
      oauthClientName: c.oauthClientName,
      oauthRedirectHost: c.oauthRedirectHost,
      oauthPending: c.oauthPending,
      membershipId: c.membershipId,
      personName: names.get(c.membershipId) ?? 'Ayrılan kişi',
      /** Bağlantıya izin veren kişi; yalnız yapay zekâ yöneticisine görünür. */
      approvedBy: access.has('AI_MANAGE') ? { membershipId: c.membershipId, name: names.get(c.membershipId) ?? 'Ayrılan kişi', at: c.createdAt } : null,
      mine: c.membershipId === access.membershipId,
      status,
      statusLabel: labelText(CONNECTION_STATUS_LABEL[status]),
      createdAt: c.createdAt,
      expiresAt: c.expiresAt,
      daysLeft: status === 'ACTIVE' ? Math.max(0, Math.ceil((c.expiresAt.getTime() - now.getTime()) / DAY)) : 0,
      lastUsedAt: c.lastUsedAt,
      lastTool: c.lastTool,
      callCount: c.callCount,
      revokedAt: c.revokedAt,
      archivedAt: c.archivedAt,
    };
  }

  private async names(tx: Tx, ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const rows = await tx.membership.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, user: { select: { fullName: true } } } });
    return new Map(rows.map((r) => [r.id, r.user.fullName]));
  }

  async list(access: Access, q: ConnectionQueryDto) {
    const all = q.all === 'true';
    if (all && !access.has('AI_MANAGE')) throw new ForbiddenException('Hesaptaki bütün bağlantıları görmek için yapay zekâ yönetimi yetkisi gerekir.');
    const archived = q.archived === 'true';
    const now = this.now();
    return this.db.run(access, async (tx) => {
      const settings = await loadAiSettings(tx, access.accountId);
      const rows = await tx.aiConnection.findMany({
        where: { ...(all ? {} : { membershipId: access.membershipId }), archivedAt: archived ? { not: null } : null },
        orderBy: [{ createdAt: 'desc' }],
        take: 500,
      });
      const names = await this.names(tx, rows.map((r) => r.membershipId));
      const items = rows.map((r) => this.view(r, now, names, access));
      const ids = rows.map((r) => r.id);
      const calls = ids.length
        ? await tx.aiConnectionCall.findMany({ where: { connectionId: { in: ids } }, orderBy: { createdAt: 'desc' }, take: 30 })
        : [];
      const byId = new Map(items.map((i) => [i.id, i]));
      const counts = await tx.aiConnection.groupBy({
        by: ['archivedAt'],
        where: all ? {} : { membershipId: access.membershipId },
        _count: { _all: true },
      });
      const archivedCount = counts.filter((c) => c.archivedAt !== null).reduce((a, c) => a + c._count._all, 0);
      const pendingWrites = await tx.aiWriteAction.count({ where: { ...(all ? {} : { membershipId: access.membershipId }), status: 'PENDING' } });
      return {
        connectionsEnabled: settings.connectionsEnabled,
        canManage: access.has('AI_MANAGE'),
        maxActive: MAX_ACTIVE_CONNECTIONS,
        maxDays: MAX_CONNECTION_DAYS,
        items,
        changes: assistantChanges(access),
        totals: {
          active: items.filter((i) => i.status === 'ACTIVE').length,
          revoked: items.filter((i) => i.status === 'REVOKED').length,
          expired: items.filter((i) => i.status === 'EXPIRED').length,
          archived: archivedCount,
          pendingWrites,
        },
        recentCalls: calls.map((c) => ({
          id: c.id,
          connectionId: c.connectionId,
          connectionName: byId.get(c.connectionId)?.name ?? '',
          personName: byId.get(c.connectionId)?.personName ?? '',
          method: c.method,
          tool: c.tool,
          ok: c.ok,
          error: c.error,
          durationMs: c.durationMs,
          createdAt: c.createdAt,
        })),
      };
    });
  }

  async create(access: Access, dto: CreateConnectionDto) {
    const now = this.now();
    const days = dto.days ?? DEFAULT_DAYS;
    if (days > MAX_CONNECTION_DAYS) throw new BadRequestException('Bağlantı en çok 90 gün geçerli olabilir.');
    const scope = chosenCategories(dto, dto.writeTools !== undefined);
    const grant = newWriteGrant(access, dto);
    return this.db.run(access, async (tx) => {
      const settings = await loadAiSettings(tx, access.accountId);
      if (!settings.connectionsEnabled) {
        throw new ForbiddenException({ statusCode: 403, code: 'AI_FEATURE_OFF', message: 'Dış asistan bağlantıları yapay zekâ ayarlarında kapalı.' });
      }
      const active = await tx.aiConnection.count({ where: { membershipId: access.membershipId, revokedAt: null, expiresAt: { gt: now } } });
      if (active >= MAX_ACTIVE_CONNECTIONS) {
        throw new ConflictException({ statusCode: 409, code: 'AI_CONNECTION_LIMIT', message: tmsg('En çok {sayi} etkin bağlantınız olabilir. Kullanmadığınız bir bağlantıyı iptal edin.', { sayi: MAX_ACTIVE_CONNECTIONS }) });
      }
      const token = newMcpToken();
      const row = await tx.aiConnection.create({
        data: {
          accountId: access.accountId,
          membershipId: access.membershipId,
          userId: access.userId,
          name: dto.name,
          prefix: token.slice(0, 10),
          tokenHash: hashMcpToken(token),
          ...scope,
          ...grant,
          expiresAt: new Date(now.getTime() + days * DAY),
        },
      });
      await audit(tx, access, {
        action: 'ai.connection_created',
        entityType: 'AI_CONNECTION',
        entityId: row.id,
        meta: { name: row.name, days, categories: row.categories, allCategories: allowsAllCategories(row), ...(row.readTools.length ? { readTools: row.readTools } : {}), ...(row.writeEnabled ? { writeTools: row.writeTools } : {}) },
      });
      const names = await this.names(tx, [row.membershipId]);
      return { connection: this.view(row, now, names, access), token };
    });
  }

  private async editable(tx: Tx, access: Access, id: string) {
    const c = await tx.aiConnection.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Bağlantı bulunamadı.');
    if (c.membershipId !== access.membershipId && !access.has('AI_MANAGE')) throw new NotFoundException('Bağlantı bulunamadı.');
    return c;
  }

  /**
   * Çağrı kaydı: tarih, bağlantı, araç ve sonuçla süzülür, sayfalanır. Günlük
   * sayılar listeyle aynı koşuldan, aynı anlık görüntüden gelir; toplam onların
   * toplamıdır.
   */
  async calls(access: Access, q: ConnectionCallQueryDto) {
    const all = q.all === 'true';
    if (all && !access.has('AI_MANAGE')) throw new ForbiddenException('Hesaptaki bütün bağlantıları görmek için yapay zekâ yönetimi yetkisi gerekir.');
    const period = reportPeriod(q.from, q.to, TIME_ZONE, this.now());
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 50;
    return this.db.run(access, async (tx) => {
      if (q.connectionId && !(await tx.aiConnection.count({ where: { id: q.connectionId, ...(all ? {} : { membershipId: access.membershipId }) } }))) {
        throw new NotFoundException('Bağlantı bulunamadı.');
      }
      const where = Prisma.sql`k.account_id = ${access.accountId}::uuid
        AND k.created_at >= ${period.start.toISOString()}::timestamp AND k.created_at < ${period.end.toISOString()}::timestamp
        ${all ? Prisma.empty : Prisma.sql`AND c.membership_id = ${access.membershipId}::uuid`}
        ${q.connectionId ? Prisma.sql`AND k.connection_id = ${q.connectionId}::uuid` : Prisma.empty}
        ${q.result ? Prisma.sql`AND k.ok = ${q.result === 'ok'}` : Prisma.empty}
        ${q.tool ? Prisma.sql`AND k.tool = ${q.tool}` : Prisma.empty}`;
      // Tek cümle: arada düşen çağrı listeyle günlük sayıyı ayırmaz.
      const [r] = await tx.$queryRaw<{ days: { day: string; calls: number; errors: number }[] | null; items: CallRow[] | null }[]>`
        SELECT
          (SELECT json_agg(d ORDER BY d.day) FROM (
            SELECT to_char((k.created_at AT TIME ZONE 'UTC') AT TIME ZONE ${TIME_ZONE}, 'YYYY-MM-DD') AS day, count(*)::int AS calls, (count(*) FILTER (WHERE NOT k.ok))::int AS errors
              FROM ai_connection_calls k JOIN ai_connections c ON c.id = k.connection_id
             WHERE ${where} GROUP BY 1) d) AS days,
          (SELECT json_agg(i ORDER BY i.created_at DESC, i.id DESC) FROM (
            SELECT k.id, k.connection_id, c.name AS connection_name, c.membership_id, k.method, k.tool, k.ok, k.error, k.duration_ms, k.created_at
              FROM ai_connection_calls k JOIN ai_connections c ON c.id = k.connection_id
             WHERE ${where}
             ORDER BY k.created_at DESC, k.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}) i) AS items`;
      const items = r.items ?? [];
      const found = new Map((r.days ?? []).map((d) => [d.day, d]));
      const days: { day: string; calls: number; errors: number }[] = [];
      for (let t = period.firstDay.getTime(); t <= period.lastDay.getTime(); t += DAY) {
        const day = new Date(t).toISOString().slice(0, 10);
        days.push(found.get(day) ?? { day, calls: 0, errors: 0 });
      }
      const names = await this.names(tx, items.map((i) => i.membership_id));
      return {
        from: period.fromDay,
        to: period.toDay,
        page,
        pageSize,
        total: days.reduce((a, d) => a + d.calls, 0),
        errors: days.reduce((a, d) => a + d.errors, 0),
        days,
        items: items.map((i) => ({
          id: i.id,
          connectionId: i.connection_id,
          connectionName: i.connection_name,
          personName: names.get(i.membership_id) ?? 'Ayrılan kişi',
          method: i.method,
          tool: i.tool,
          ok: i.ok,
          error: i.error,
          durationMs: i.duration_ms,
          createdAt: new Date(`${i.created_at}Z`),
        })),
      };
    });
  }

  /** Listede görünen ad; eski ve yeni ad işlem geçmişinde kalır. */
  async rename(access: Access, id: string, name: string) {
    return this.db.run(access, async (tx) => {
      const c = await this.editable(tx, access, id);
      const names = await this.names(tx, [c.membershipId]);
      if (c.name === name) return this.view(c, this.now(), names, access);
      const row = await tx.aiConnection.update({ where: { id }, data: { name } });
      await audit(tx, access, {
        action: 'ai.connection_renamed',
        entityType: 'AI_CONNECTION',
        entityId: id,
        meta: { name, owner: c.membershipId, byManager: c.membershipId !== access.membershipId, ...changed(c, { name }) },
      });
      return this.view(row, this.now(), names, access);
    });
  }

  async revoke(access: Access, id: string) {
    const now = this.now();
    return this.db.run(access, async (tx) => {
      const c = await this.editable(tx, access, id);
      if (c.revokedAt) return { ok: true, alreadyRevoked: true };
      await tx.aiConnection.update({ where: { id }, data: { revokedAt: now, revokedById: access.membershipId } });
      await audit(tx, access, {
        action: 'ai.connection_revoked',
        entityType: 'AI_CONNECTION',
        entityId: id,
        meta: { name: c.name, owner: c.membershipId, byManager: c.membershipId !== access.membershipId },
      });
      return { ok: true, alreadyRevoked: false };
    });
  }

  async archive(access: Access, id: string) {
    const now = this.now();
    return this.db.run(access, async (tx) => {
      const c = await this.editable(tx, access, id);
      if (statusOf(c, now) === 'ACTIVE') {
        throw new ConflictException({ statusCode: 409, code: 'AI_CONNECTION_ACTIVE', message: 'Etkin bağlantı arşivlenemez; önce iptal edin.' });
      }
      if (c.archivedAt) return { ok: true, archived: 0 };
      await tx.aiConnection.update({ where: { id }, data: { archivedAt: now } });
      await audit(tx, access, { action: 'ai.connection_archived', entityType: 'AI_CONNECTION', entityId: id, meta: { name: c.name, count: 1 } });
      return { ok: true, archived: 1 };
    });
  }

  /** İptal edilen ve süresi dolan bağlantıları topluca arşivler. */
  async archiveInactive(access: Access, all: boolean) {
    if (all && !access.has('AI_MANAGE')) throw new ForbiddenException('Hesaptaki bütün bağlantılar için yapay zekâ yönetimi yetkisi gerekir.');
    const now = this.now();
    return this.db.run(access, async (tx) => {
      const where: Prisma.AiConnectionWhereInput = {
        ...(all ? {} : { membershipId: access.membershipId }),
        archivedAt: null,
        OR: [{ revokedAt: { not: null } }, { expiresAt: { lte: now } }],
      };
      const { count } = await tx.aiConnection.updateMany({ where, data: { archivedAt: now } });
      if (count) {
        await audit(tx, access, { action: 'ai.connection_archived', entityType: 'AI_CONNECTION', entityId: access.accountId, meta: { count, all } });
      }
      return { ok: true, archived: count };
    });
  }

  /** Jetonu çözer; geçersiz ya da iptal edilmişse null. */
  async resolve(raw: string | null): Promise<ResolvedConnection | null> {
    if (!raw || !raw.startsWith(MCP_TOKEN_PREFIX) || raw.length > 200) return null;
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<ResolvedConnection[]>(Prisma.sql`SELECT connection_id, account_id, membership_id, user_id, expires_at FROM ai_connection_resolve(${hashMcpToken(raw)})`),
    );
    return rows[0] ?? null;
  }

  /** MCP çağrısında gereken bağlantı bilgisi: kapsam, ad ve yazma izni. */
  async infoOf(accountId: string, connectionId: string): Promise<{ categories: string[] | null; readTools: string[]; name: string; writeEnabled: boolean; writeTools: string[] }> {
    const c = await this.db.run({ accountId }, (tx) => tx.aiConnection.findUnique({ where: { id: connectionId }, select: { categories: true, allCategories: true, readTools: true, name: true, writeEnabled: true, writeTools: true } }));
    return { categories: c ? readableCategories(c) : [], readTools: c?.readTools ?? [], name: c?.name ?? '', writeEnabled: c?.writeEnabled ?? false, writeTools: grantedWriteTools(c?.writeTools ?? []) };
  }

  /** Her çağrı kaydedilir; bağlantının son kullanımı güncellenir. */
  async record(accountId: string, connectionId: string, call: { method: string; tool: string | null; ok: boolean; error: string | null; durationMs: number }) {
    const now = this.now();
    await this.db.run({ accountId }, async (tx) => {
      await tx.aiConnectionCall.create({
        data: { accountId, connectionId, method: call.method, tool: call.tool, ok: call.ok, error: call.error?.slice(0, 300) ?? null, durationMs: Math.max(0, Math.round(call.durationMs)), createdAt: now },
      });
      await tx.aiConnection.update({
        where: { id: connectionId },
        data: { lastUsedAt: now, callCount: { increment: 1 }, ...(call.tool ? { lastTool: call.tool } : {}) },
      });
    });
  }
}
