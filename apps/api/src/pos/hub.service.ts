/**
 * Yerel merkez, bulut tarafı (docs/pos-cevrimdisi.md §23.6, §23.9).
 *
 * - Panel: şubenin ana kasası seçilir (yalnız `hub` yeteneği bildiren, eşli
 *   Windows kasa terminali). Her seçimde ve yenilemede `epoch` artar ve iki
 *   yeni 32 baytlık sır üretilir: taşıma sırrı (ana kasa bilir, yerel ağ
 *   isteklerinin imzası) ve işlem sırrı (`opSecret`, yalnız bulutta). Son
 *   5 dönemin sırları şifreli saklanır; panele ve hiçbir yanıta sır dönmez.
 * - Terminal (`GET /pos/hub`): her terminal kendi işlem anahtarını (`opKey`)
 *   alır; ana kasa ayrıca taşıma sırrını, öteki terminaller yalnız kendi
 *   taşıma anahtarını (`deviceKey`) ve bir önceki dönemin karşılığını
 *   (`prev`). Başka şube ya da hesap hiçbir şey görmez.
 * - Köprü `hello`: ana kasanın yerel adresleri ve kapısı kaydedilir.
 * - Aktarım (`POST /pos/hub/replay`): şubenin ana kasası ya da değiştirildikten
 *   sonra 7 gün eski ana kasa. Her işlem asıl cihazın `opKey` imzasıyla
 *   doğrulanır; personel o cihazda PIN ile giriş yapmış olmalıdır; işlem o
 *   cihaz ve personel adına uygulanır.
 * - Eşlemesi kaldırılan ya da yeniden eşlenen terminal fark edildiğinde
 *   sırlar kendiliğinden yenilenir (okuma anında; kesik sürerken yayılamaz).
 */
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { AccessService } from '../access/access.service';
import { audit } from '../audit/audit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { openConnectionSecret, sealConnectionSecret } from '../pos-hub/secret';
import { loadBranch } from '../workforce/workplace';
import { deviceKey, HUB_DEFAULT_PORT, newHubSecret, opKey, parseHubReport, restoreTmp, sigMatches, TMP_LINE } from './hub.sign';
import type { ReplayDto, ReplayOpDto } from './offline.dto';
import { PosOfflineService, type ReplayError } from './offline.service';
import type { StaffCtx, TerminalCtx } from './pos-auth.service';
import type { CommandType } from './pos.dto';
import { addedLines } from './tickets.service';

const PERM = 'POS_MANAGE';

/** Ana kasa üzerinden aktarılabilen komutlar: kuyruğa girebilenler (§2) ve mutfağa gönder (§23.5). */
export const RELAYABLE_COMMANDS: ReadonlySet<CommandType> = new Set<CommandType>([
  'ADD_ITEM', 'SET_CUSTOMER', 'SET_TICKET_NOTE', 'SET_INFO', 'SET_STAGE', 'DISCARD',
  'SET_QUANTITY', 'UPDATE_LINE', 'SET_NOTE', 'REMOVE_LINE',
  'SEND',
]);

/** Saklanan dönem sayısı: taşıma ve işlem imzası bu dönemlerin hepsini kabul eder. */
export const HUB_EPOCH_WINDOW = 5;
/** Değiştirilen ana kasanın aktarım yapabileceği süre. */
export const HUB_HANDOVER_MS = 7 * 24 * 3600_000;
/** Personel kanıtı: cihazdaki çevrimdışı PIN kaydı 7 gün geçerli; aktarım gecikmesi için 7 gün daha. */
export const HUB_STAFF_PROOF_MS = 14 * 24 * 3600_000;

type HubRow = {
  branchId: string;
  accountId: string;
  hubTerminalId: string | null;
  epoch: number;
  keys: unknown;
  prevHubTerminalId: string | null;
  prevHubUntil: Date | null;
  addresses: string[];
  port: number | null;
  reportedAt: Date | null;
  rotatedAt: Date;
};

/** Bir dönemin şifreli sırları: `s` taşıma, `o` işlem. */
type KeyEntry = { e: number; s: string; o: string };

const aad = (branchId: string, epoch: number) => `pos-branch-hub:${branchId}:${epoch}`;
const opAad = (branchId: string, epoch: number) => `pos-branch-hub-op:${branchId}:${epoch}`;
const seal = (id: string, secret: Buffer) => sealConnectionSecret(id, secret.toString('base64url'));
const open = (id: string, sealed: string) => Buffer.from(openConnectionSecret<string>(id, sealed), 'base64url');

/** Pencere içindeki dönemler, yeniden eskiye. */
function entries(row: Pick<HubRow, 'keys' | 'epoch'> | null): KeyEntry[] {
  if (!row || !Array.isArray(row.keys)) return [];
  return (row.keys as unknown[])
    .filter((k): k is KeyEntry => !!k && typeof k === 'object' && Number.isInteger((k as KeyEntry).e) && typeof (k as KeyEntry).s === 'string' && typeof (k as KeyEntry).o === 'string')
    .filter((k) => k.e <= row.epoch && k.e > row.epoch - HUB_EPOCH_WINDOW)
    .sort((a, b) => b.e - a.e)
    .slice(0, HUB_EPOCH_WINDOW);
}

/** Kasa uygulamasının köprü platform adı ("windows kasa"). */
const isWindowsTill = (platform: string | null | undefined) => !!platform && /^windows\b/i.test(platform.trim());

const opError = (status: number, code: string, message: string): { error: ReplayError } => ({ error: { status, code, message } });

@Injectable()
export class PosHubService {
  constructor(
    private readonly db: PrismaService,
    private readonly accessService: AccessService,
    private readonly offline: PosOfflineService,
  ) {}

  // ---------------------------------------------------------------- panel

  /** Şubenin ana kasası ve seçilebilir terminaller (sır dönmez). */
  async panel(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      await this.branchFor(tx, access, branchId);
      const row = await this.fresh(tx, access.accountId, branchId, access.userId);
      return this.panelView(tx, branchId, row);
    });
  }

  /** Ana kasa seçimi ya da kapatma; aynı terminal yeniden verilirse sır yenilenir. */
  async set(access: Access, branchId: string, terminalId: string | null, force = false) {
    return this.db.run(access, async (tx) => {
      await this.branchFor(tx, access, branchId);
      const row = await this.locked(tx, branchId);
      if (terminalId) {
        const t = await tx.posTerminal.findUnique({ where: { id: terminalId }, select: { id: true, branchId: true, revokedAt: true, tokenHash: true } });
        if (!t || t.branchId !== branchId) throw new NotFoundException({ statusCode: 404, code: 'POS_HUB_TERMINAL_NOT_FOUND', message: 'Terminal bu şubede bulunamadı.' });
        const bridge = await tx.posBridge.findUnique({ where: { terminalId }, select: { platform: true, hubSeenAt: true } });
        const why = this.ineligible(t, bridge);
        if (why) throw new ConflictException({ statusCode: 409, code: 'POS_HUB_NOT_ELIGIBLE', message: why });
      }
      const previous = row?.hubTerminalId ?? null;
      if (previous && previous !== terminalId && !force) {
        const old = await tx.posTerminal.findUnique({ where: { id: previous }, select: { revokedAt: true, queuePending: true } });
        if (old && !old.revokedAt && old.queuePending > 0) {
          throw new ConflictException({ statusCode: 409, code: 'POS_HUB_QUEUE_NOT_EMPTY', message: 'Eski ana kasanın kuyruğunda gönderilmemiş işlem var. Önce eşitlenmesini bekleyin.', pending: old.queuePending });
        }
      }
      const next = await this.rotate(tx, access.accountId, branchId, row, terminalId);
      await audit(tx, { accountId: access.accountId, userId: access.userId }, {
        action: previous === terminalId && terminalId ? 'pos.hub_rotated' : 'pos.hub_set',
        entityType: 'Branch',
        entityId: branchId,
        meta: { terminalId, previous, epoch: next.epoch, forced: !!force && previous !== terminalId },
      });
      return this.panelView(tx, branchId, next);
    });
  }

  private async branchFor(tx: Tx, access: Access, branchId: string) {
    const b = await loadBranch(tx, branchId, { active: true });
    if (!access.coversBranch(PERM, { id: b.id, businessId: b.businessId })) throw new ForbiddenException({ statusCode: 403, code: 'POS_HUB_FORBIDDEN', message: 'Bu şubenin ana kasasını değiştirme yetkiniz yok.' });
    return b;
  }

  private ineligible(t: { revokedAt: Date | null; tokenHash: string | null }, bridge: { platform: string | null; hubSeenAt: Date | null } | null): string | null {
    if (t.revokedAt || !t.tokenHash) return 'Terminal eşli değil.';
    if (!bridge || !isWindowsTill(bridge.platform)) return 'Ana kasa yalnız kasa uygulamasıyla (Windows) bağlanmış terminal olabilir.';
    if (!bridge.hubSeenAt) return 'Kasa uygulaması ana kasa özelliğini bildirmedi; uygulamayı güncelleyin.';
    return null;
  }

  private async panelView(tx: Tx, branchId: string, row: HubRow | null) {
    const terminals = await tx.posTerminal.findMany({
      where: { branchId, revokedAt: null },
      orderBy: [{ createdAt: 'asc' }],
      select: { id: true, name: true, revokedAt: true, tokenHash: true, lastSyncAt: true, queuePending: true, queueReportedAt: true },
    });
    const bridges = new Map((await tx.posBridge.findMany({ where: { terminalId: { in: terminals.map((t) => t.id) } }, select: { terminalId: true, platform: true, hubSeenAt: true, lastSeenAt: true } })).map((b) => [b.terminalId, b]));
    const hubName = row?.hubTerminalId ? (terminals.find((t) => t.id === row.hubTerminalId)?.name ?? null) : null;
    return {
      hub: row?.hubTerminalId
        ? { terminalId: row.hubTerminalId, name: hubName, epoch: row.epoch, addresses: row.addresses, port: row.port ?? HUB_DEFAULT_PORT, reportedAt: row.reportedAt, rotatedAt: row.rotatedAt }
        : null,
      candidates: terminals.map((t) => {
        const why = this.ineligible(t, bridges.get(t.id) ?? null);
        return { id: t.id, name: t.name, eligible: !why, reason: why, lastSyncAt: t.lastSyncAt, queuePending: t.queuePending, queueReportedAt: t.queueReportedAt, bridgeSeenAt: bridges.get(t.id)?.lastSeenAt ?? null };
      }),
    };
  }

  // ---------------------------------------------------------------- terminal

  /**
   * `GET /pos/hub`. Ana kasa seçilmemişse `{ hub: null }`. Her terminal kendi
   * `opKey`'ini alır (işlem imzası). Ana kasa ayrıca taşıma sırrını
   * (`secret`), öteki terminaller kendi taşıma anahtarını (`deviceKey`) alır;
   * `prev` bir önceki saklanan dönemin taşıma karşılığıdır (yoksa null).
   */
  async forTerminal(ctx: TerminalCtx) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const row = await this.fresh(tx, ctx.accountId, ctx.branchId, null);
      const list = entries(row);
      const cur = list.find((k) => k.e === row?.epoch);
      if (!row?.hubTerminalId || !cur) return { hub: null };
      const name = (await tx.posTerminal.findUnique({ where: { id: row.hubTerminalId }, select: { name: true } }))?.name ?? null;
      const older = list.find((k) => k.e < row.epoch) ?? null;
      const secret = open(aad(ctx.branchId, cur.e), cur.s);
      const prevSecret = older ? open(aad(ctx.branchId, older.e), older.s) : null;
      const common = {
        terminalId: row.hubTerminalId,
        name,
        epoch: row.epoch,
        addresses: row.addresses,
        port: row.port ?? HUB_DEFAULT_PORT,
        opKey: opKey(open(opAad(ctx.branchId, cur.e), cur.o), ctx.terminalId).toString('base64url'),
      };
      if (ctx.terminalId === row.hubTerminalId) {
        return { hub: { role: 'hub' as const, ...common, secret: secret.toString('base64url'), prev: older && prevSecret ? { epoch: older.e, secret: prevSecret.toString('base64url') } : null } };
      }
      return {
        hub: {
          role: 'client' as const,
          ...common,
          deviceKey: deviceKey(secret, ctx.terminalId).toString('base64url'),
          prev: older && prevSecret ? { epoch: older.e, deviceKey: deviceKey(prevSecret, ctx.terminalId).toString('base64url') } : null,
        },
      };
    });
  }

  /**
   * Köprü `hello`: `hub` yeteneği kaydedilir; bildiren terminal şubenin ana
   * kasasıysa yerel adresleri ve kapısı da (rendezvous).
   */
  async noteHello(ctx: TerminalCtx, capabilities: Record<string, unknown>) {
    const report = parseHubReport(capabilities?.hub);
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const now = new Date();
      await tx.posBridge.updateMany({ where: { terminalId: ctx.terminalId }, data: { hubSeenAt: report ? now : null } });
      const row = await tx.posBranchHub.findUnique({ where: { branchId: ctx.branchId } });
      const isHub = !!row?.hubTerminalId && row.hubTerminalId === ctx.terminalId;
      if (isHub && report) {
        await tx.posBranchHub.update({ where: { branchId: ctx.branchId }, data: { addresses: report.addresses, port: report.port, reportedAt: now } });
      }
      return { isHub, epoch: isHub ? row!.epoch : null };
    });
  }

  /**
   * `POST /pos/hub/replay`: şubenin ana kasası ya da değiştirildikten sonra
   * `HUB_HANDOVER_MS` boyunca eski ana kasa; işlemler asıl cihaz ve personel adına.
   */
  async replay(ctx: TerminalCtx, dto: ReplayDto, raw: unknown) {
    const keys = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const { row, handover, list } = await this.asHub(tx, ctx);
      return { epoch: row.epoch, handover, ops: list.map((k) => ({ epoch: k.e, secret: open(opAad(ctx.branchId, k.e), k.o) })) };
    });
    const rawOps: unknown[] = raw && typeof raw === 'object' && Array.isArray((raw as { ops?: unknown }).ops) ? (raw as { ops: unknown[] }).ops : [];
    const staff = new Map<string, Promise<StaffCtx | null>>();
    return this.offline.replayRelayed(ctx, dto, (op, index) => this.origin(ctx, op, rawOps[index], keys, staff));
  }

  private async origin(
    hub: TerminalCtx,
    op: ReplayOpDto,
    rawOp: unknown,
    keys: { epoch: number; handover: boolean; ops: { epoch: number; secret: Buffer }[] },
    staff: Map<string, Promise<StaffCtx | null>>,
  ) {
    const o = op.origin;
    if (!o) return opError(400, 'HUB_ORIGIN_REQUIRED', 'Aktarılan işlemde köken (origin) gerekli.');
    if (op.kind === 'COMMAND' && !RELAYABLE_COMMANDS.has((op.body as { type: CommandType }).type)) {
      return opError(422, 'HUB_ONLINE_ONLY', 'Bu işlem ana kasa üzerinden aktarılamaz; internet gelince cihazın kendisinden gönderilmeli.');
    }
    const ticketId = op.kind === 'OPEN' ? (op.body as { id?: string }).id : op.ticketId;
    const body = rawOp && typeof rawOp === 'object' ? (rawOp as { body?: unknown }).body : undefined;
    if (!ticketId || !body || typeof body !== 'object' || Array.isArray(body)) return opError(400, 'HUB_BAD_OP', 'Aktarılan işlemde adisyon kimliği ve gövde gerekli.');

    return this.db.run({ accountId: hub.accountId }, async (tx) => {
      const term = await tx.posTerminal.findUnique({ where: { id: o.terminalId }, select: { id: true, name: true, branchId: true, pairedAt: true, revokedAt: true, staffSessionsValidAfter: true } });
      if (!term || term.branchId !== hub.branchId) return opError(403, 'HUB_ORIGIN_FOREIGN', 'İşlemi yapan cihaz bu şubenin terminali değil.');

      // Ana kasanın sunucudan aldığı gerçek kalem kimliği, imza anındaki tmp-… değerine çevrilir.
      // Kalem gerçekten o eklemeden doğmuş olmalı: eklemenin olayındaki k'ıncı kalem (istemcinin eşleme kuralı).
      const map = new Map<string, string>();
      const adds = new Map<string, string[] | null>();
      for (const l of o.lines ?? []) {
        const m = TMP_LINE.exec(l.tmp);
        const add = m?.[1]?.toLowerCase();
        if (!add) return opError(403, 'HUB_SIG_INVALID', 'İşlem imzası doğrulanamadı (geçici kalem eşleşmiyor).');
        if (!adds.has(add)) {
          const ev = await tx.posTicketEvent.findFirst({ where: { clientOpId: add, ticketId, type: 'ADD_ITEM' }, select: { type: true, payload: true } });
          adds.set(add, ev ? (addedLines(ev).addedLineIds ?? null) : null);
        }
        const ids = adds.get(add);
        const k = m?.[2] ? Number(m[2]) : 0;
        const want = ids?.length ? (ids[k] ?? ids[ids.length - 1]) : undefined;
        if (!want || want.toLowerCase() !== l.id.toLowerCase()) return opError(403, 'HUB_SIG_INVALID', 'İşlem imzası doğrulanamadı (geçici kalem eşleşmiyor).');
        map.set(l.id.toLowerCase(), l.tmp);
      }
      const signed = { opId: op.body.clientOpId, ticketId, kind: op.kind, membershipId: o.membershipId, body: restoreTmp(body, map) as Record<string, unknown> };
      const tried = o.epoch === undefined ? keys.ops : keys.ops.filter((k) => k.epoch === o.epoch);
      const hit = tried.find((k) => sigMatches(opKey(k.secret, term.id), signed, o.sig));
      if (!hit) return opError(403, 'HUB_SIG_INVALID', 'İşlem imzası doğrulanamadı.');

      const key = o.membershipId.toLowerCase();
      if (!staff.has(key)) staff.set(key, this.staffFor(hub, o.membershipId));
      const who = await staff.get(key)!;
      if (!who) return opError(403, 'HUB_STAFF_NOT_ALLOWED', 'İşlemi yapan personel etkin değil ya da bu şubede satış yetkisi yok.');
      // Personel kanıtı: bu cihazda, oturum geçerlilik eşiğinden ve eşlemeden sonra PIN ile giriş.
      const login = await tx.posStaffLogin.findUnique({ where: { terminalId_membershipId: { terminalId: term.id, membershipId: who.membershipId } }, select: { lastAt: true } });
      const floor = Math.max(term.staffSessionsValidAfter?.getTime() ?? 0, term.pairedAt?.getTime() ?? 0, Date.now() - HUB_STAFF_PROOF_MS);
      if (!login || login.lastAt.getTime() < floor) {
        return opError(403, 'HUB_STAFF_NOT_ALLOWED', 'İşlemi yapan personelin bu cihazda PIN ile giriş kaydı yok.');
      }

      const old = hit.epoch !== keys.epoch;
      if (term.revokedAt || old || keys.handover) {
        await audit(tx, { accountId: hub.accountId, userId: null }, {
          action: 'pos.hub_relay_flagged',
          entityType: 'PosTerminal',
          entityId: term.id,
          meta: { clientOpId: op.body.clientOpId, ticketId, terminal: term.name, hubTerminal: hub.terminalName, revokedTerminal: !!term.revokedAt, previousEpoch: old, epoch: hit.epoch, previousHub: keys.handover },
        });
      }
      const ctx: StaffCtx = { ...who, terminalId: term.id, terminalName: term.name, pairedAt: term.pairedAt, sessionsValidAfter: term.staffSessionsValidAfter };
      return { ctx };
    });
  }

  /** Personel bugün etkin, PIN'i duruyor ve şubede satış yetkili mi (aktarım anı). */
  private async staffFor(hub: TerminalCtx, membershipId: string): Promise<StaffCtx | null> {
    const m = await this.db.run({ accountId: hub.accountId }, (tx) =>
      tx.membership.findUnique({ where: { id: membershipId }, select: { id: true, status: true, userId: true, user: { select: { fullName: true } }, posStaffPin: { select: { id: true } } } }),
    );
    if (!m || m.status !== 'ACTIVE' || !m.posStaffPin) return null;
    const loaded = await this.accessService.load(m.userId, hub.accountId);
    if (!loaded.ok || !loaded.access.coversBranch('POS_SELL', { id: hub.branchId, businessId: hub.businessId })) return null;
    return { ...hub, membershipId: m.id, userId: m.userId, staffName: m.user.fullName, access: loaded.access };
  }

  // ---------------------------------------------------------------- sır

  private async locked(tx: Tx, branchId: string): Promise<HubRow | null> {
    await tx.$queryRaw`SELECT branch_id FROM pos_branch_hubs WHERE branch_id = ${branchId}::uuid FOR UPDATE`;
    return tx.posBranchHub.findUnique({ where: { branchId } });
  }

  /**
   * Satırı kilitleyip okur; ana kasa terminali kaldırıldıysa seçimi kapatır,
   * son yenilemeden sonra şubede eşlemesi kaldırılan ya da yeniden eşlenen
   * terminal varsa sırrı yeniler.
   */
  /**
   * `POST /pos/hub/tickets`: ana kasanın aktardığı işlemleri gönderebilmesi için
   * adisyonların yalnız sürüm ve durumu. Personel oturumu gerekmez (kilit
   * ekranında da eşitleme sürer); kalem, tutar, müşteri dönmez. Yalnız şubenin
   * ana kasası (ya da devir süresindeki eski ana kasa) ve yalnız bu şubenin
   * adisyonları; bulunmayan ya da başka şubeninki yanıtta yoktur.
   */
  async ticketHeads(ctx: TerminalCtx, ids: string[]) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await this.asHub(tx, ctx);
      const rows = await tx.posTicket.findMany({
        where: { accountId: ctx.accountId, branchId: ctx.branchId, id: { in: [...new Set(ids)] } },
        select: { id: true, version: true, status: true },
      });
      return { tickets: rows.map((r) => ({ id: r.id, version: r.version, status: r.status })) };
    });
  }

  /** Bu terminal şubenin ana kasası mı (ya da devir süresindeki eski ana kasa); değilse `HUB_NOT_HUB`. */
  private async asHub(tx: Tx, ctx: TerminalCtx) {
    const row = await this.fresh(tx, ctx.accountId, ctx.branchId, null);
    const current = !!row?.hubTerminalId && row.hubTerminalId === ctx.terminalId;
    const handover = !current && !!row?.prevHubTerminalId && row.prevHubTerminalId === ctx.terminalId && !!row.prevHubUntil && row.prevHubUntil.getTime() > Date.now();
    const list = entries(row);
    if (!row || (!current && !handover) || !list.length) {
      throw new ForbiddenException({ statusCode: 403, code: 'HUB_NOT_HUB', message: 'Bu terminal şubenin ana kasası değil; aktarım yapılamaz.' });
    }
    return { row, handover, list };
  }

  private async fresh(tx: Tx, accountId: string, branchId: string, userId: string | null): Promise<HubRow | null> {
    const row = await this.locked(tx, branchId);
    if (!row?.hubTerminalId) return row;
    const hub = await tx.posTerminal.findUnique({ where: { id: row.hubTerminalId }, select: { branchId: true, revokedAt: true } });
    if (!hub || hub.revokedAt || hub.branchId !== branchId) {
      const next = await this.rotate(tx, accountId, branchId, row, null);
      await audit(tx, { accountId, userId }, { action: 'pos.hub_set', entityType: 'Branch', entityId: branchId, meta: { terminalId: null, previous: row.hubTerminalId, epoch: next.epoch, reason: 'hub_terminal_revoked' } });
      return next;
    }
    const stale = await tx.posTerminal.findFirst({
      where: { branchId, OR: [{ revokedAt: { gt: row.rotatedAt } }, { pairedAt: { gt: row.rotatedAt }, createdAt: { lt: row.rotatedAt } }] },
      select: { id: true },
    });
    if (!stale) return row;
    const next = await this.rotate(tx, accountId, branchId, row, row.hubTerminalId);
    await audit(tx, { accountId, userId }, { action: 'pos.hub_rotated', entityType: 'Branch', entityId: branchId, meta: { terminalId: row.hubTerminalId, epoch: next.epoch, reason: 'terminal_changed', changedTerminalId: stale.id } });
    return next;
  }

  /**
   * Yeni dönem: ana kasa seçiliyse iki yeni sır eklenir; pencere dışındaki
   * dönemler düşer. Kapatmada (`null`) eski dönemler pencere içinde kalır
   * (eski ana kasanın aktarımı için). Ana kasa değişirse eskisi
   * `HUB_HANDOVER_MS` boyunca aktarım yapabilir.
   */
  private async rotate(tx: Tx, accountId: string, branchId: string, row: HubRow | null, hubTerminalId: string | null): Promise<HubRow> {
    const epoch = (row?.epoch ?? 0) + 1;
    const sameHub = !!row?.hubTerminalId && row.hubTerminalId === hubTerminalId;
    const kept = entries(row).filter((k) => k.e > epoch - HUB_EPOCH_WINDOW);
    const keys: KeyEntry[] = hubTerminalId
      ? [{ e: epoch, s: seal(aad(branchId, epoch), newHubSecret()), o: seal(opAad(branchId, epoch), newHubSecret()) }, ...kept].slice(0, HUB_EPOCH_WINDOW)
      : kept;
    const handover = row?.hubTerminalId && !sameHub
      ? { prevHubTerminalId: row.hubTerminalId, prevHubUntil: new Date(Date.now() + HUB_HANDOVER_MS) }
      : {};
    const data = {
      hubTerminalId,
      epoch,
      keys: keys as unknown as Prisma.InputJsonValue,
      ...handover,
      ...(sameHub ? {} : { addresses: [], port: null, reportedAt: null }),
      rotatedAt: new Date(),
    };
    return tx.posBranchHub.upsert({ where: { branchId }, create: { branchId, accountId, ...data }, update: data });
  }
}
