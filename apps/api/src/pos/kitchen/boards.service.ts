import { branchModuleEnabled } from '../../modules/branch-policy';
/**
 * POS-6: numaratör (sipariş durum panosu, Kardo E·P-04/05).
 *
 * Panel (POS_MANAGE, şube kapsamında): ad, tema, hazır kalma süresi (1–120 dk),
 * ses, etkin, izlenen istasyonlar ve kanallar. Önkoşul: şubede en az bir KDS
 * ekranı (400 POS_BOARD_NEEDS_KDS). "Hızlı satışta mutfağa gönder" kapalıysa
 * yanıtta uyarı. Liste anahtarı içermez. Yetkili tekil okumada
 * panoya bağlı şifreli kopya açılır. Anahtar yenilenince eski
 * adres 404 POS_BOARD_NOT_FOUND olur.
 *
 * TV ekranı oturumsuz açılır (`/numarator/:anahtar`): anahtarın özeti
 * `pos_board_resolve` ile hesap seçilmeden panoya çözülür. Canlı akış KDS
 * olaylarıyla beslenir: KDS "hazır" deyince numara 2 sn içinde "Hazır"a geçer.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { openConnectionSecret, sealConnectionSecret } from '../../pos-hub/secret';
import { randomBytes, randomUUID } from 'node:crypto';

import { Access } from '../../access/access';
import { PrismaService, Tx } from '../../db/prisma.service';
import { loadBranch } from '../../workforce/workplace';
import { sha256 } from '../pos-auth.service';
import { DEFAULT_PRINT_SETTINGS } from '../printing/print-settings';
import { PosReceiptsService } from '../printing/receipts.service';
import { boardColumns, channelOf, type BoardColumns, type BoardDeliveryMode } from './board';
import { badgesOf, colorsOf, parseBadges, parseColors, type BoardBadges, type BoardColors } from './board-look';
import { BoardQueryDto, CreateBoardDto, UpdateBoardDto } from './kitchen.dto';
import { tmsg } from '../../i18n/msg';

/** Görünüm alanları: DTO'dan doğrulanmış veriye (yalnız gönderilenler). */
function lookData(dto: CreateBoardDto | UpdateBoardDto): Prisma.PosOrderBoardUpdateInput {
  const data: Prisma.PosOrderBoardUpdateInput = {};
  if (dto.colors !== undefined) {
    const c = parseColors(dto.colors);
    data.colors = c ? (c as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
  }
  if (dto.badges !== undefined) {
    const b = parseBadges(dto.badges);
    data.badges = b ? (b as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
  }
  for (const k of ['showLogo', 'soundKind', 'showTables', 'deliveryMode', 'soundVolume', 'soundRepeat'] as const) if (dto[k] !== undefined) (data as Record<string, unknown>)[k] = dto[k];
  return data;
}

const PERM = 'POS_MANAGE';
export const BOARD_KEY_PREFIX = 'ipb_';
const LAST_SEEN_EVERY_MS = 60_000;
/** "Son bağlantı" bundan eskiyse panelde kırmızı rozet. */
export const BOARD_STALE_MS = 2 * 60_000;
const WINDOW_MS = 12 * 3600_000;

const bad = (code: string, message: string, extra: object = {}) => new BadRequestException({ statusCode: 400, code, message, ...extra });
const notFound = (code: 'POS_BOARD_NOT_FOUND' | 'POS_BOARD_INACTIVE') =>
  new NotFoundException({ statusCode: 404, code, message: code === 'POS_BOARD_INACTIVE' ? 'Bu numaratör ekranı kapalı. Panelden etkinleştirin.' : 'Numaratör bağlantısı geçersiz ya da yenilenmiş. Panelden yeni bağlantıyı açın.' });

type BoardRow = Prisma.PosOrderBoardGetPayload<object>;

const cipherId = (accountId: string, id: string) => 'pos-board:' + accountId + ':' + id;
export const newBoardKey = () => BOARD_KEY_PREFIX + randomBytes(24).toString('base64url');

/** TV'nin çizim için ihtiyaç duyduğu görünüm. */
export interface BoardLook {
  colors: BoardColors | null;
  showLogo: boolean;
  soundKind: string;
  soundVolume: number;
  soundRepeat: number;
  showTables: boolean;
  badges: BoardBadges;
  deliveryMode: string;
  /** Panoya özel logo yüklendi mi (yoksa işletme logosu). */
  ownLogo: boolean;
}

const lookOf = (b: BoardRow): BoardLook => ({
  colors: colorsOf(b.colors),
  showLogo: b.showLogo,
  soundKind: b.soundKind,
  soundVolume: b.soundVolume,
  soundRepeat: b.soundRepeat,
  showTables: b.showTables,
  badges: badgesOf(b.badges),
  deliveryMode: b.deliveryMode,
  ownLogo: !!b.logoKey,
});

export interface BoardScreen {
  board: { id: string; name: string; theme: string; readyMinutes: number; sound: boolean } & BoardLook;
  businessName: string;
  branchName: string;
  serverNow: string;
  columns: BoardColumns;
}

@Injectable()
export class PosBoardsService {
  constructor(
    private readonly db: PrismaService,
    private readonly receipts: PosReceiptsService,
  ) {}

  private async branch(tx: Tx, access: Access, branchId: string) {
    const b = await loadBranch(tx, branchId, { active: true });
    if (!access.coversBranch(PERM, b)) throw new ForbiddenException('Bu şubenin numaratör ekranlarını yönetme yetkiniz yok.');
    return b;
  }

  private view(b: BoardRow, now = Date.now()) {
    return {
      id: b.id,
      branchId: b.branchId,
      name: b.name,
      theme: b.theme,
      readyMinutes: b.readyMinutes,
      sound: b.sound,
      active: b.active,
      stationIds: b.stationIds,
      channels: b.channels,
      keyPrefix: b.keyPrefix,
      keyRotatedAt: b.keyRotatedAt,
      lastSeenAt: b.lastSeenAt,
      /** NEVER ("Henüz bağlanmadı"), ONLINE, STALE (2 dk'dan eski). */
      connection: !b.lastSeenAt ? 'NEVER' : now - b.lastSeenAt.getTime() > BOARD_STALE_MS ? 'STALE' : 'ONLINE',
      connectionLabel: !b.lastSeenAt ? 'Henüz bağlanmadı' : null,
      createdAt: b.createdAt,
      ...lookOf(b),
    };
  }

  /** Uyarılar: hızlı satışta mutfak kapalı (numaratör hızlı satışı göstermez). */
  private async warnings(tx: Tx, businessId: string) {
    const values = { ...DEFAULT_PRINT_SETTINGS, ...(await this.receipts.printSettings(tx, businessId)).values };
    return values.quickSaleKitchen ? [] : [{ code: 'QUICK_SALE_KITCHEN_OFF', message: '"Hızlı satışta ürünleri mutfağa gönder" kapalı: hızlı satış siparişleri numaratörde görünmez.' }];
  }

  private async checkStations(tx: Tx, businessId: string, stationIds: string[] | undefined) {
    if (!stationIds?.length) return;
    const n = await tx.posStation.count({ where: { id: { in: stationIds }, businessId, archivedAt: null } });
    if (n !== new Set(stationIds).size) throw bad('POS_STATION_NOT_FOUND', tmsg('İstasyon bulunamadı.'));
  }

  list(access: Access, q: BoardQueryDto) {
    return this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, q.branchId);
      const rows = await tx.posOrderBoard.findMany({ where: { branchId: b.id, archivedAt: null }, orderBy: { createdAt: 'asc' } });
      const kds = await tx.posPrinter.count({ where: { branchId: b.id, kind: 'KDS', archivedAt: null } });
      return { boards: rows.map((r) => this.view(r)), hasKds: kds > 0, warnings: await this.warnings(tx, b.businessId) };
    });
  }

  create(access: Access, dto: CreateBoardDto) {
    return this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, dto.branchId);
      const kds = await tx.posPrinter.count({ where: { branchId: b.id, kind: 'KDS', archivedAt: null } });
      if (!kds) throw bad('POS_BOARD_NEEDS_KDS', tmsg('Numaratör mutfak ekranındaki (KDS) "hazır" bilgisini gösterir; önce bu şubeye bir KDS ekranı ekleyin.'));
      await this.checkStations(tx, b.businessId, dto.stationIds);
      const look = lookData(dto) as Prisma.PosOrderBoardUncheckedCreateInput;
      const key = newBoardKey();
      const id = randomUUID();
      const row = await tx.posOrderBoard.create({
        data: {
          ...look,
          id, keyCipher: sealConnectionSecret(cipherId(access.accountId, id), key),
          accountId: access.accountId,
          businessId: b.businessId,
          branchId: b.id,
          name: dto.name,
          theme: dto.theme ?? 'DARK',
          readyMinutes: dto.readyMinutes ?? 10,
          sound: dto.sound ?? true,
          active: dto.active ?? true,
          stationIds: dto.stationIds ?? [],
          channels: dto.channels ?? [],
          keyPrefix: key.slice(0, 8),
          keyHash: sha256(key),
        },
      });
      return { board: this.view(row), key, path: `/numarator/${key}`, warnings: await this.warnings(tx, b.businessId) };
    });
  }

  private async board(tx: Tx, access: Access, id: string) {
    const row = await tx.posOrderBoard.findUnique({ where: { id } });
    if (!row || row.archivedAt) throw new NotFoundException('Numaratör bulunamadı.');
    const b = await this.branch(tx, access, row.branchId);
    return { row, business: b.businessId };
  }

  update(access: Access, id: string, dto: UpdateBoardDto) {
    return this.db.run(access, async (tx) => {
      const { row, business } = await this.board(tx, access, id);
      await this.checkStations(tx, business, dto.stationIds);
      if (dto.archived) {
        await tx.posOrderBoard.update({ where: { id }, data: { archivedAt: new Date(), active: false } });
        return { archived: true };
      }
      const data: Prisma.PosOrderBoardUpdateInput = lookData(dto);
      for (const k of ['name', 'theme', 'readyMinutes', 'sound', 'active', 'stationIds', 'channels'] as const) if (dto[k] !== undefined) (data as Record<string, unknown>)[k] = dto[k];
      const updated = await tx.posOrderBoard.update({ where: { id: row.id }, data });
      return { board: this.view(updated), warnings: await this.warnings(tx, business) };
    });
  }

  link(access: Access, id: string) {
    return this.db.run(access, async tx => {
      const { row } = await this.board(tx, access, id);
      if (!row.keyCipher) throw new BadRequestException('Eski ekran için bağlantıyı bir kez yenileyin.');
      const key = openConnectionSecret<string>(cipherId(access.accountId, id), row.keyCipher);
      if (sha256(key) !== row.keyHash) throw notFound('POS_BOARD_NOT_FOUND');
      return { path: '/numarator/' + key };
    });
  }

  /** Anahtar değişince eski adres hemen düşer. */
  rotate(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { row } = await this.board(tx, access, id);
      const key = newBoardKey();
      const updated = await tx.posOrderBoard.update({ where: { id: row.id }, data: { keyCipher: sealConnectionSecret(cipherId(access.accountId, id), key), keyHash: sha256(key), keyPrefix: key.slice(0, 8), keyRotatedAt: new Date(), lastSeenAt: null } });
      return { board: this.view(updated), key, path: `/numarator/${key}` };
    });
  }

  // ---- Pano logosu (k-cihaz) ----

  /** Panel önizlemesi için panonun kendi logosu; yoksa null. */
  ownLogo(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { row } = await this.board(tx, access, id);
      return row.logoKey && row.logoMime ? { fileKey: row.logoKey, mime: row.logoMime } : null;
    });
  }

  /**
   * Panoya logo bağlar ya da (null) kaldırır; eski dosyanın anahtarını döner ki
   * çağıran dosyayı silsin. Logo açılınca "logo göster" de açılır.
   */
  setLogo(access: Access, id: string, logo: { fileKey: string; mime: string } | null) {
    return this.db.run(access, async (tx) => {
      const { row, business } = await this.board(tx, access, id);
      const updated = await tx.posOrderBoard.update({
        where: { id: row.id },
        data: logo ? { logoKey: logo.fileKey, logoMime: logo.mime, showLogo: true } : { logoKey: null, logoMime: null },
      });
      return { board: this.view(updated), oldKey: row.logoKey !== logo?.fileKey ? row.logoKey : null, warnings: await this.warnings(tx, business) };
    });
  }

  // ---- TV ekranı (oturumsuz) ----

  /** Anahtar → pano (hesap, şube). Bulunamazsa 404 POS_BOARD_NOT_FOUND, kapalıysa 404 POS_BOARD_INACTIVE. */
  async resolve(key: string): Promise<{ accountId: string; branchId: string; boardId: string }> {
    if (!key || !key.startsWith(BOARD_KEY_PREFIX) || key.length > 200) throw notFound('POS_BOARD_NOT_FOUND');
    const rows = await this.db.run({}, (tx) => tx.$queryRaw<{ board_id: string; account_id: string; branch_id: string }[]>(Prisma.sql`SELECT board_id, account_id, branch_id FROM pos_board_resolve(${sha256(key)})`));
    const hit = rows[0];
    if (!hit) throw notFound('POS_BOARD_NOT_FOUND');
    return { accountId: hit.account_id, branchId: hit.branch_id, boardId: hit.board_id };
  }

  /**
   * TV'deki işletme logosunun dosya anahtarı. Pano "logo göster" kapalıysa,
   * kapalı ya da silinmişse, ya da logo bu işletmenin klasöründe değilse null.
   */
  async logoKey(key: string): Promise<{ accountId: string; fileKey: string; mime: string } | null> {
    const r = await this.resolve(key);
    return this.db.run({ accountId: r.accountId }, async (tx) => {
      const b = await tx.posOrderBoard.findUnique({ where: { id: r.boardId }, select: { active: true, archivedAt: true, showLogo: true, businessId: true, logoKey: true, logoMime: true } });
      if (!b || b.archivedAt || !b.active || !b.showLogo) return null;
      // k-cihaz: panoya özel logo işletme logosundan önce gelir.
      if (b.logoKey && b.logoMime && b.logoKey.startsWith(`${r.accountId}/settings/logo/${r.boardId}/`)) return { accountId: r.accountId, fileKey: b.logoKey, mime: b.logoMime };
      const biz = await tx.business.findUnique({ where: { id: b.businessId }, select: { logoKey: true, logoMime: true } });
      if (!biz?.logoKey || !biz.logoMime || !biz.logoKey.startsWith(`${r.accountId}/settings/logo/${b.businessId}/`)) return null;
      return { accountId: r.accountId, fileKey: biz.logoKey, mime: biz.logoMime };
    });
  }

  /** Ekranın verisi: sütunlar, tema, ses; son bağlantı güncellenir. */
  async screen(key: string): Promise<BoardScreen & { accountId: string; branchId: string }> {
    const r = await this.resolve(key);
    return this.db.run({ accountId: r.accountId }, async (tx) => {
      const b = await tx.posOrderBoard.findUnique({ where: { id: r.boardId }, include: { branch: { select: { name: true, archivedAt: true, business: { select: { name: true, archivedAt: true } } } } } });
      if (!b || b.archivedAt || b.branch.archivedAt || b.branch.business.archivedAt) throw notFound('POS_BOARD_NOT_FOUND');
      if (!b.active || b.branchId !== r.branchId || !await branchModuleEnabled(tx, r.accountId, b.branchId, 'POS')) throw notFound('POS_BOARD_INACTIVE');
      const now = new Date();
      if (!b.lastSeenAt || now.getTime() - b.lastSeenAt.getTime() > LAST_SEEN_EVERY_MS) await tx.posOrderBoard.update({ where: { id: b.id }, data: { lastSeenAt: now } });
      const orders = await tx.posKitchenOrder.findMany({
        where: { branchId: b.branchId, status: { in: ['OPEN', 'DONE'] }, sentAt: { gte: new Date(now.getTime() - WINDOW_MS) } },
        select: { ticketId: true, ticketNumber: true, callNumber: true, stationId: true, orderType: true, tableName: true, sentAt: true, items: { select: { status: true, readyAt: true } } },
      });
      const kioskTickets = new Set(b.channels.length && orders.length ? (await tx.posQrRequest.findMany({
        where: { accountId: r.accountId, branchId: r.branchId, kiosk: true, ticketId: { in: orders.map(o => o.ticketId) } },
        select: { ticketId: true },
      })).map(o => o.ticketId) : []);
      const columns = boardColumns(
        orders.map((o) => ({ ticketId: o.ticketId, ticketNumber: o.ticketNumber, callNumber: o.callNumber, stationId: o.stationId, channel: kioskTickets.has(o.ticketId) ? 'KIOSK' : channelOf(o.orderType, !!o.tableName), sentAt: o.sentAt, items: o.items, tableName: o.tableName })),
        { stationIds: b.stationIds, channels: b.channels, readyMinutes: b.readyMinutes, now, showTables: b.showTables, deliveryMode: b.deliveryMode as BoardDeliveryMode },
      );
      return {
        accountId: r.accountId,
        branchId: r.branchId,
        board: { id: b.id, name: b.name, theme: b.theme, readyMinutes: b.readyMinutes, sound: b.sound, ...lookOf(b) },
        businessName: b.branch.business.name,
        branchName: b.branch.name,
        serverNow: now.toISOString(),
        columns,
      };
    });
  }
}
