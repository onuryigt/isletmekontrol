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
 *   (`prev`). Ana kasa ayrıca şubenin geçerli terminal listesini (`terminals`)
 *   alır; yerel ağda yalnız onları kabul eder. Başka şube ya da hesap hiçbir şey görmez.
 * - Köprü `hello`: ana kasanın yerel adresleri ve kapısı kaydedilir.
 * - Aktarım (`POST /pos/hub/replay`): şubenin ana kasası ya da değiştirildikten
 *   sonra 7 gün eski ana kasalar (son 5 değişim). Her işlem asıl cihazın `opKey`
 *   imzasıyla doğrulanır; personel o cihazda işlemden önce PIN ile giriş yapmış
 *   olmalıdır; iptal edilen cihazın iptalden sonraki işlemi reddedilir; işlem o
 *   cihaz ve personel adına uygulanır.
 * - Terminal kaldırılınca sırlar hemen, yeniden eşlenen terminal fark edildiğinde
 *   okuma anında yenilenir (kesik sürerken yayılamaz).
 */
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Access } from '../access/access';
import { AccessService } from '../access/access.service';
import { PIN_SESSION_PERMISSIONS } from '../access/till-permissions';
import { audit } from '../audit/audit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { loadBranch } from '../workforce/workplace';
import { CLIENT_CLOCK_SKEW_MS, clientTime } from './offline-time';
import { deviceKey, HUB_DEFAULT_PORT, opKey, parseHubReport, restoreTmp, sigMatches, TMP_LINE } from './hub.sign';
import {
  aad, entries, HUB_OP_MAX_AGE_MS, HUB_REVOKE_GRACE_MS, type HubRow, liveHandovers, lockedHub, open, opAad, refreshBranchHub, rotateHub, staffProven,
} from './hub.state';
import type { ReplayDto, ReplayOpDto } from './offline.dto';
import { PosOfflineService, type ReplayError } from './offline.service';
import type { StaffCtx, TerminalCtx } from './pos-auth.service';
import type { CommandType, TicketCommandDto } from './pos.dto';
import { addedLines } from './tickets.service';
import { OFFLINE_AMOUNT_COMMANDS } from './ticket-ops';
import { tmsg } from '../i18n/msg';

const PERM = 'POS_MANAGE';

/** Ana kasa üzerinden aktarılabilen komutlar: kuyruğa girebilenler (§2) ve mutfağa gönder (§23.5). */
export const RELAYABLE_COMMANDS: ReadonlySet<CommandType> = new Set<CommandType>([
  'ADD_ITEM', 'SET_CUSTOMER', 'SET_TICKET_NOTE', 'SET_INFO', 'SET_STAGE', 'DISCARD',
  'SET_QUANTITY', 'UPDATE_LINE', 'SET_NOTE', 'REMOVE_LINE',
  'SEND',
]);

/**
 * Ana kasa üzerinden aktarılabilen ödeme (§24): yalnız kesintide (`offline`)
 * kuyruğa yazılmış, tutarla alınmış nakit. Yöntem ve kip denetimini `pay()`
 * kuyruk kuralıyla yapar (`POS_OFFLINE_PAYMENT_KIND`, `POS_OFFLINE_PAYMENT_MODE`);
 * "sonra eşle" kart, kalem/kişi bölme ve onaylı ödeme ana kasadan geçmez.
 */
/** §24: reddedilen ödemenin tutarı denetim kaydında görünür (para alınmış olabilir). */
function payMeta(body: unknown): Record<string, unknown> {
  const b = body as { type?: string; amount?: unknown; tendered?: unknown; tip?: unknown; paymentMethodId?: unknown } | null;
  if (b?.type !== 'PAY') return {};
  return { pay: { amount: b.amount ?? null, tendered: b.tendered ?? null, tip: b.tip ?? null, paymentMethodId: b.paymentMethodId ?? null } };
}

export function relayablePay(body: unknown): boolean {
  const b = body as { type?: string; offline?: unknown; matchLater?: unknown; lines?: unknown[]; splitLabel?: unknown; approval?: unknown; mode?: unknown } | null;
  if (!b || b.type !== 'PAY' || b.offline !== true || b.matchLater || b.approval || b.splitLabel !== undefined) return false;
  if (Array.isArray(b.lines) && b.lines.length) return false;
  return b.mode === undefined || b.mode === 'AMOUNT' || b.mode === 'FULL';
}

/** Kesintide kuyruğa yazılmış, yerinde onaysız masa taşıma ya da garson değişikliği. */
const relayableMove = (body: TicketCommandDto) => (body.type === 'MOVE_TABLE' || body.type === 'SET_WAITER') && body.offline === true && !body.approval;

/** Kesintide kuyruğa yazılmış, ekrandaki tutarıyla gelen indirim, ikram, iptal ya da zayi. PIN imzalı gövdede taşınmaz (`ReplayOpDto.approval`). */
const relayableAmountOp = (body: TicketCommandDto) => OFFLINE_AMOUNT_COMMANDS.has(body.type) && body.offline === true && body.offlineAmount !== undefined && !body.approval;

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
      const row = await refreshBranchHub(tx, access.accountId, branchId, access.userId);
      return this.panelView(tx, branchId, row);
    });
  }

  /** Ana kasa seçimi ya da kapatma; aynı terminal yeniden verilirse sır yenilenir. */
  async set(access: Access, branchId: string, terminalId: string | null, force = false) {
    return this.db.run(access, async (tx) => {
      await this.branchFor(tx, access, branchId);
      const row = await lockedHub(tx, branchId);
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
      const next = await rotateHub(tx, access.accountId, branchId, row, terminalId);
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
    if (t.revokedAt || !t.tokenHash) return tmsg('Terminal eşli değil.');
    if (!bridge || !isWindowsTill(bridge.platform)) return tmsg('Ana kasa yalnız kasa uygulamasıyla (Windows) bağlanmış terminal olabilir.');
    if (!bridge.hubSeenAt) return tmsg('Kasa uygulaması ana kasa özelliğini bildirmedi; uygulamayı güncelleyin.');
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
      const row = await refreshBranchHub(tx, ctx.accountId, ctx.branchId, null);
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
        // Ana kasa yerel ağda yalnız bu terminallerin isteğini kabul eder (iptal edilen cihaz
        // elindeki eski taşıma anahtarıyla yazamasın; §23.6 "İptal").
        const terminals = (await tx.posTerminal.findMany({ where: { branchId: ctx.branchId, revokedAt: null, tokenHash: { not: null } }, select: { id: true }, orderBy: { createdAt: 'asc' } })).map((t) => t.id.toLowerCase());
        return { hub: { role: 'hub' as const, ...common, secret: secret.toString('base64url'), prev: older && prevSecret ? { epoch: older.e, secret: prevSecret.toString('base64url') } : null, terminals } };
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
    const now = Date.now();
    const keys = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const { row, handover, list } = await this.asHub(tx, ctx);
      return {
        epoch: row.epoch,
        handover,
        ops: list.map((k) => ({ epoch: k.e, secret: open(opAad(ctx.branchId, k.e), k.o) })),
        started: new Map(list.filter((k) => typeof k.t === 'number').map((k) => [k.e, k.t!])),
        // Ana kasa saatinin sunucuya göre farkı (gönderim anında ölçülür; en çok 7 gün).
        skew: typeof dto.sentAt === 'number' && Math.abs(dto.sentAt - now) <= HUB_OP_MAX_AGE_MS ? dto.sentAt - now : null,
      };
    });
    const rawOps: unknown[] = raw && typeof raw === 'object' && Array.isArray((raw as { ops?: unknown }).ops) ? (raw as { ops: unknown[] }).ops : [];
    const staff = new Map<string, Promise<StaffCtx | null>>();
    return this.offline.replayRelayed(ctx, dto, (op, index) => this.origin(ctx, op, rawOps[index], keys, staff));
  }

  private async origin(
    hub: TerminalCtx,
    op: ReplayOpDto,
    rawOp: unknown,
    keys: { epoch: number; handover: boolean; ops: { epoch: number; secret: Buffer }[]; started: Map<number, number>; skew: number | null },
    staff: Map<string, Promise<StaffCtx | null>>,
  ) {
    const o = op.origin;
    if (!o) return opError(400, 'HUB_ORIGIN_REQUIRED', 'Aktarılan işlemde köken (origin) gerekli.');
    const priced = op.kind === 'COMMAND' && relayableAmountOp(op.body as TicketCommandDto);
    if (op.approval && !priced) return opError(422, 'HUB_ONLINE_ONLY', 'Bu işlem ana kasa üzerinden onaylanamaz; internet gelince cihazın kendisinden gönderilmeli.');
    if (op.kind === 'COMMAND' && !priced && !RELAYABLE_COMMANDS.has((op.body as { type: CommandType }).type) && !relayablePay(op.body) && !relayableMove(op.body as TicketCommandDto)) {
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

      // İşlemin zamanı: ana kasanın işlemi aldığı an (sunucu saatine çevrilmiş) ve cihazın
      // beyanı (`clientAt`); hangisi erkense, ama aktarımdan ileri ve `HUB_OP_MAX_AGE_MS`'den eski değil.
      const now = Date.now();
      const hubAt = typeof o.hubAt === 'number' ? o.hubAt - (keys.skew ?? 0) : null;
      const claimed = clientTime((op.body as { clientAt?: string }).clientAt, now)?.getTime() ?? null;
      const opAt = Math.max(now - HUB_OP_MAX_AGE_MS, Math.min(now, hubAt ?? now, claimed ?? hubAt ?? now));

      // İptal edilen cihaz (§23.6 "İptal"): iptalden sonra yapılmış işlem reddedilir; önce yapılmış
      // (kesintide alınmış) işlem kabul edilir ve işaretlenir.
      if (term.revokedAt) {
        const revokedAt = term.revokedAt.getTime();
        const epochAt = typeof o.hubEpoch === 'number' ? keys.started.get(o.hubEpoch) : undefined;
        const after =
          epochAt !== undefined && epochAt >= revokedAt ? 'hub_epoch'
          : hubAt !== null && hubAt > revokedAt + HUB_REVOKE_GRACE_MS ? 'hub_time'
          : hubAt === null && claimed !== null && claimed > revokedAt + HUB_REVOKE_GRACE_MS ? 'client_time'
          : null;
        if (after) {
          await audit(tx, { accountId: hub.accountId, userId: null }, {
            action: 'pos.hub_relay_rejected',
            entityType: 'PosTerminal',
            entityId: term.id,
            meta: { clientOpId: op.body.clientOpId, ticketId, terminal: term.name, hubTerminal: hub.terminalName, reason: 'terminal_revoked', signal: after, revokedAt: term.revokedAt.toISOString(), hubAt: hubAt === null ? null : new Date(hubAt).toISOString(), hubEpoch: o.hubEpoch ?? null, ...payMeta(op.body) },
          });
          return opError(403, 'HUB_TERMINAL_REVOKED', 'İşlemi yapan cihazın erişimi işlemden önce kaldırılmış; işlem kabul edilmedi.');
        }
      }

      const key = o.membershipId.toLowerCase();
      if (!staff.has(key)) staff.set(key, this.staffFor(hub, o.membershipId));
      const who = await staff.get(key)!;
      // §24: imza geçerli (işlem gerçekten o cihazdan) ama kalıcı ret: alınmış nakit ödemesi kasa farkına
      // yazılsın diye ret, cihaz ve personel bilgisiyle döner. İmza geçersizse buraya gelinmez.
      const refuse = (message: string) => {
        const r = opError(403, 'HUB_STAFF_NOT_ALLOWED', message);
        if (!relayablePay(op.body)) return r;
        const ctx = {
          accountId: hub.accountId, businessId: hub.businessId, branchId: hub.branchId, branchName: hub.branchName, businessName: hub.businessName,
          timezone: hub.timezone, currency: hub.currency, terminalId: term.id, terminalName: term.name, pairedAt: term.pairedAt,
          membershipId: o.membershipId, userId: who?.userId ?? '', staffName: who?.staffName ?? o.staffName ?? 'bilinmiyor', access: who?.access,
        } as unknown as StaffCtx;
        return { ...r, hold: { ctx, reason: 'UNAUTHORIZED' as const } };
      };
      if (!who) return refuse(tmsg('İşlemi yapan personel etkin değil ya da bu şubede satış yetkisi yok.'));
      // Personel kanıtı: bu cihazda, işlemden önceki 7 gün içinde, oturum geçerlilik eşiğinden
      // ve eşlemeden sonra çevrimiçi PIN ile giriş.
      const login = await tx.posStaffLogin.findUnique({ where: { terminalId_membershipId: { terminalId: term.id, membershipId: who.membershipId } }, select: { lastAt: true, recent: true } });
      if (!login || !staffProven([...login.recent, login.lastAt], opAt, [term.staffSessionsValidAfter, term.pairedAt], CLIENT_CLOCK_SKEW_MS)) {
        return refuse(tmsg('İşlemi yapan personelin bu cihazda işlemden önce PIN ile giriş kaydı yok.'));
      }

      const old = hit.epoch !== keys.epoch;
      if (term.revokedAt || old || keys.handover) {
        await audit(tx, { accountId: hub.accountId, userId: null }, {
          action: 'pos.hub_relay_flagged',
          entityType: 'PosTerminal',
          entityId: term.id,
          meta: { clientOpId: op.body.clientOpId, ticketId, terminal: term.name, hubTerminal: hub.terminalName, revokedTerminal: !!term.revokedAt, previousEpoch: old, epoch: hit.epoch, previousHub: keys.handover, ...(term.revokedAt ? { revokedAt: term.revokedAt.toISOString(), hubAt: hubAt === null ? null : new Date(hubAt).toISOString() } : {}) },
        });
      }
      // Kampanya anı (§25): ikinci kasa fiyatı kendi saatiyle gösterdi, o yüzden cihazın beyanı; ama ana kasanın
      // işlemi aldığı andan 5 dk'dan çok ileri olamaz. `opAt` burada kullanılmaz: ikisinin erkenini alır, iki
      // saat arasındaki küçük fark indirimi değiştirirdi. Ana kasa saati ölçülmemişse sınır aktarım anıdır.
      const received = hubAt !== null && keys.skew !== null ? Math.min(now, hubAt) : null;
      const at = clientTime((op.body as { clientAt?: string }).clientAt, received ?? now) ?? (received === null ? null : new Date(received));
      if (op.approval) (op.body as TicketCommandDto).approval = op.approval;
      const ctx: StaffCtx = { ...who, terminalId: term.id, terminalName: term.name, pairedAt: term.pairedAt, sessionsValidAfter: term.staffSessionsValidAfter };
      return { ctx, at };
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
    return { ...hub, membershipId: m.id, userId: m.userId, staffName: m.user.fullName, access: loaded.access.only(PIN_SESSION_PERMISSIONS) };
  }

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
    const row = await refreshBranchHub(tx, ctx.accountId, ctx.branchId, null);
    const current = !!row?.hubTerminalId && row.hubTerminalId === ctx.terminalId;
    const handover = !current && !!row && liveHandovers(row.handovers).some((h) => h.terminalId === ctx.terminalId);
    const list = entries(row);
    if (!row || (!current && !handover) || !list.length) {
      throw new ForbiddenException({ statusCode: 403, code: 'HUB_NOT_HUB', message: 'Bu terminal şubenin ana kasası değil; aktarım yapılamaz.' });
    }
    return { row, handover, list };
  }
}
