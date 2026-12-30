/**
 * Genel merkez ↔ şube yazışması.
 *
 *  - Yazışma tek şubeyle genel merkez arasındadır; genel merkez aynı
 *    konuyu birden çok şubeye tek seferde açabilir (her şubeye ayrı dizi,
 *    ortak `groupId`).
 *  - "Başka şubelerle yazışma başlat" izni olan kişi başka bir şubeye de
 *    yazar. İki şube yazışır, genel merkez izler, üçüncü şube görmez.
 *  - İki yön de yazar; her mesajda en çok 5 dosya (JPG, PNG, GIF, WebP, PDF).
 *  - Her yan kendi sorumlusunu seçer; yeni mesaj bildirimi ona gider.
 *  - Okundu bilgisi yan başına tutulur (kim, ne zaman); mesajın karşı yanca
 *    görüldüğü buna göre gösterilir.
 *  - "Yanıt beklenen zaman" verilebilir; geçince yazışma "gecikti" olur.
 *  - Genel merkez yazışmayı şubeye göreve çevirebilir; her iki yan da destek
 *    ekibine talebe çevirebilir (destek talebi izni gerekir).
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access, BranchRef } from '../access/access';
import { AccountFileStorage } from '../account/account-files';
import { audit } from '../audit/audit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses } from '../notifications/recipients';
import { storeSupportFile, SupportService, UploadedSupportFile } from '../support/support.service';
import { TasksService } from '../workforce/tasks.service';
import { HqListQueryDto, HqToTaskDto, HqToTicketDto, StartConversationDto, StartPeerConversationDto } from './dto';
import { HQ_CATEGORY_LABELS, firstReply, HqSide, otherSide, sideFor, unreadFor, waitState } from './hq-side';
import { t, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { notifyLocalized, type Localized } from '../notices/localized-notify';
import { trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

type ConvRow = Prisma.HqConversationGetPayload<object>;
type BranchInfo = BranchRef & { name: string; archivedAt?: Date | null };
type StoredFile = NonNullable<Awaited<ReturnType<typeof storeSupportFile>>>;
type Where = Prisma.HqConversationWhereInput;

/** Bir mesajdaki en çok dosya. */
export const HQ_MESSAGE_FILES = 5;
/** Aynı anda çok şubeye açılan yazışmada diske yazılacak toplam. */
const START_MAX_BYTES = 2048 * 1024 * 1024;

/**
 * Kişinin yazışmadaki yeri. `side` boşsa yalnız okur. İki şubeyi de yöneten
 * kişi (`both`) sırası gelen yandadır; son mesajı kendi yazdıysa o yanda kalır.
 */
interface Seat {
  side: HqSide | null;
  both: boolean;
}
interface Loaded {
  c: ConvRow;
  branch: BranchInfo;
  peer: BranchInfo | null;
  seat: Seat;
}
interface Mine extends BranchInfo {
  /** Boşsa kişi bu şubenin yazışmalarını yalnız okur. */
  side: HqSide | null;
}

const SIDE_NAME: Record<HqSide, string> = { HQ: 'Genel merkez', BRANCH: 'Şube' };

@Injectable()
export class HqMessagesService {
  constructor(
    private readonly db: PrismaService,
    private readonly files: AccountFileStorage,
    private readonly notifications: NotificationsService,
    private readonly tasks: TasksService,
    private readonly support: SupportService,
  ) {}

  /** Kişinin yazıştığı ya da yazışmalarını okuduğu şubeler. */
  private async myBranches(tx: Tx, access: Access): Promise<Map<string, Mine>> {
    const rows = await tx.branch.findMany({ where: { archivedAt: null }, select: { id: true, businessId: true, name: true }, orderBy: { name: 'asc' } });
    const out = new Map<string, Mine>();
    for (const b of rows) {
      const side = sideFor(access, b);
      if (side || access.coversBranch('HQ_MESSAGE_VIEW', b)) out.set(b.id, { ...b, side });
    }
    return out;
  }

  /** Kişinin yazışmadaki yeri; hiç göremiyorsa boş. */
  private seat(access: Access, branch: BranchInfo, peer: BranchInfo | null, last: Pick<ConvRow, 'lastMessageSide' | 'lastMessageById'>): Seat | null {
    const own = sideFor(access, branch);
    const reads = (b: BranchRef) => access.coversBranch('HQ_MESSAGE_VIEW', b);
    if (!peer) return own ? { side: own, both: false } : reads(branch) ? { side: null, both: false } : null;
    const other = sideFor(access, peer);
    // Arşivdeki şube adına yazılmaz; yetkilisi yazışmayı yalnız okur.
    const asBranch = own === 'BRANCH' && !branch.archivedAt, asPeer = other === 'BRANCH' && !peer.archivedAt;
    if (asBranch && asPeer) {
      const wrote = last.lastMessageSide as HqSide;
      return { side: last.lastMessageById === access.membershipId ? wrote : otherSide(wrote), both: true };
    }
    if (asBranch) return { side: 'BRANCH', both: false };
    if (asPeer) return { side: 'HQ', both: false };
    return own || other || reads(branch) || reads(peer) ? { side: null, both: false } : null;
  }

  private async userName(tx: Tx, access: Access) {
    const u = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
    return u?.fullName ?? 'Kişi';
  }

  private async load(tx: Tx, access: Access, id: string): Promise<Loaded> {
    const c = await tx.hqConversation.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Yazışma bulunamadı.');
    const rows = await tx.branch.findMany({ where: { id: { in: [c.branchId, ...(c.peerBranchId ? [c.peerBranchId] : [])] } }, select: { id: true, businessId: true, name: true, archivedAt: true } });
    const branch = rows.find((b) => b.id === c.branchId);
    const peer = rows.find((b) => b.id === c.peerBranchId) ?? null;
    const seat = branch && this.seat(access, branch, peer, c);
    if (!branch || !seat) throw new NotFoundException('Yazışma bulunamadı.');
    return { c, branch, peer, seat };
  }

  /** Yazacak ya da değiştirecek kişi: yalnız okuyan geçemez. */
  private async loadToWrite(tx: Tx, access: Access, id: string): Promise<Loaded & { side: HqSide }> {
    const r = await this.load(tx, access, id);
    if (!r.seat.side) throw new ForbiddenException('Bu yazışmayı yalnız okuyabilirsiniz.');
    return { ...r, side: r.seat.side };
  }

  /** Yanın okuma bilgisi. İki yanı da yöneten kişi yalnız sırası gelen yan adına okur; karşı şubenin öteki yetkilisi mesajı görmüş sayılmaz. */
  private readData(seat: Seat, now: Date, name: string) {
    return {
      ...(seat.side === 'HQ' ? { hqReadAt: now, hqReadByName: name } : {}),
      ...(seat.side === 'BRANCH' ? { branchReadAt: now, branchReadByName: name } : {}),
    };
  }

  private view(c: ConvRow, seat: Seat, branchName: string, peerName: string | null, now = new Date()) {
    const { side } = seat;
    const assignee = (s: HqSide) => {
      const [id, name] = s === 'HQ' ? [c.hqAssigneeId, c.hqAssigneeName] : [c.branchAssigneeId, c.branchAssigneeName];
      return id ? { membershipId: id, name: name ?? 'Kişi' } : null;
    };
    const wait = waitState(c, side ?? 'HQ', now);
    return {
      id: c.id,
      number: c.number,
      branchId: c.branchId,
      branchName,
      subject: c.subject,
      category: c.category,
      categoryLabel: labelText(HQ_CATEGORY_LABELS[c.category as keyof typeof HQ_CATEGORY_LABELS]) ?? c.category,
      urgent: c.priority === 'URGENT',
      status: c.status,
      startedBy: c.startedBy,
      createdByName: c.createdByName,
      groupId: c.groupId,
      replyDueAt: c.replyDueAt,
      messageCount: c.messageCount,
      lastMessageAt: c.lastMessageAt,
      lastMessageSide: c.lastMessageSide,
      hqReadAt: c.hqReadAt,
      hqReadByName: c.hqReadByName,
      branchReadAt: c.branchReadAt,
      branchReadByName: c.branchReadByName,
      taskId: c.taskId,
      supportTicketId: c.supportTicketId,
      closedAt: c.closedAt,
      createdAt: c.createdAt,
      /** Boşsa genel merkezle yazışmadır. */
      peerBranchId: c.peerBranchId,
      peerBranchName: peerName,
      mySide: side,
      readOnly: !side,
      unread: !!side && unreadFor(c, side),
      ...wait,
      waitingOnMe: !!side && wait.waitingOnMe,
      waitingOnName: wait.waitingOn && this.sideName(wait.waitingOn, branchName, peerName),
      /** İki yanı da yöneten kişide yanı boşsa öteki yanın sorumlusu. */
      assignee: side && (assignee(side) ?? (seat.both ? assignee(otherSide(side)) : null)),
      /** Karşı yanın sorumlusu; yalnız okuyan iki yanı da `assignees` içinde görür. */
      otherAssignee: side && assignee(otherSide(side)),
      assignees: { HQ: assignee('HQ'), BRANCH: assignee('BRANCH') },
      resolveDueAt: c.resolveDueAt,
      resolveOverdue: c.status === 'OPEN' && !!c.resolveDueAt && c.resolveDueAt.getTime() < now.getTime(),
      firstReplyAt: c.firstReplyAt,
      firstReply: firstReply(c, now),
    };
  }

  private sideName(side: HqSide, branchName: string, peerName: string | null) {
    return side === 'HQ' ? (peerName ?? SIDE_NAME.HQ) : peerName ? branchName : SIDE_NAME.BRANCH;
  }

  /** Yazışmanın bir yanındaki kişiler: o yan bir şubeyse şubenin yazışmaya yetkili çalışanları. */
  private async sideMembers(tx: Tx, accountId: string, branch: BranchRef, peer: BranchRef | null, side: HqSide) {
    const all = await memberAccesses(tx, accountId, true);
    if (!peer) return all.filter((a) => sideFor(a, branch) === side).map((a) => a.membershipId);
    const own = side === 'HQ' ? peer : branch;
    return all.filter((a) => sideFor(a, own) === 'BRANCH').map((a) => a.membershipId);
  }

  private async notify(tx: Tx, access: Access, r: Pick<Loaded, 'c' | 'branch' | 'peer'>, to: HqSide, title: Localized, body: string, recipients: string[]) {
    // Karşı yan genel merkezse bildirim bir şubenin sessiz saatine bağlı değildir.
    const target = to === 'BRANCH' ? r.branch : r.peer;
    await notifyLocalized(this.notifications, tx, access.accountId, {
      kind: 'HQ_MESSAGE',
      title,
      body: body.slice(0, 200),
      link: `/panel/sube-yazismalari/${r.c.id}`,
      entityType: 'BRANCH',
      entityId: (target ?? r.branch).id,
      branchId: target?.id ?? null,
      recipients,
      exclude: access.membershipId,
    });
  }

  /** Karşı yana haber verir: sorumlusu varsa ona, yoksa (ya da artık yetkisi kalmadıysa, ya da konu acilse) hepsine. */
  private async notifyOther(tx: Tx, access: Access, r: Pick<Loaded, 'c' | 'branch' | 'peer'>, from: HqSide, title: Localized, body: string) {
    const to = otherSide(from);
    const members = await this.sideMembers(tx, access.accountId, r.branch, r.peer, to);
    const assignee = to === 'HQ' ? r.c.hqAssigneeId : r.c.branchAssigneeId;
    const only = assignee && r.c.priority !== 'URGENT' && members.includes(assignee);
    await this.notify(tx, access, r, to, title, body, only ? [assignee] : members);
  }

  async branches(access: Access) {
    return this.db.run(access, async (tx) => {
      const mine = await this.myBranches(tx, access);
      return { items: [...mine.values()].filter((b) => b.side).map((b) => ({ id: b.id, name: b.name, side: b.side })) };
    });
  }

  /** Şubeler arası yazışma açabilen kişi için: hangi şube adına, hangi şubelere. */
  async peers(access: Access) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.branch.findMany({ where: { archivedAt: null }, select: { id: true, businessId: true, name: true }, orderBy: { name: 'asc' } });
      const from = rows.filter((b) => this.canStartPeer(access, b));
      if (!from.length) return { from: [], to: [] };
      const members = await memberAccesses(tx, access.accountId, true);
      return {
        from: from.map((b) => ({ id: b.id, name: b.name })),
        // Yazışmaya yetkili kimsesi olmayan şubeye yazılamaz: mesajı kimse görmez.
        to: rows.map((b) => ({ id: b.id, name: b.name, reachable: members.some((m) => sideFor(m, b) === 'BRANCH') })),
      };
    });
  }

  private canStartPeer(access: Access, b: BranchRef) {
    return sideFor(access, b) === 'BRANCH' && access.coversBranch('BRANCH_MESSAGE', b);
  }

  async list(access: Access, q: HqListQueryDto) {
    return this.db.run(access, async (tx) => {
      const mine = await this.myBranches(tx, access);
      if (q.branchId && !mine.has(q.branchId)) throw new NotFoundException('Şube bulunamadı.');
      const now = new Date();
      const all = [...mine.keys()];
      const hq = all.filter((id) => mine.get(id)!.side === 'HQ');
      const own = all.filter((id) => mine.get(id)!.side === 'BRANCH');
      // Kişinin hangi yanda durduğu; şubeler arası yazışmada karşı şube "HQ" yanındadır.
      const asBranch: Where = { branchId: { in: own } };
      const asHq: Where = { OR: [{ peerBranchId: null, branchId: { in: hq } }, { peerBranchId: { in: own } }] };
      const f = tx.hqConversation.fields;
      const kind = q.kind ?? 'hq';
      const seen = (ids: string[]): Where => {
        const withHq: Where = { peerBranchId: null, branchId: { in: ids } };
        const between: Where = { peerBranchId: { not: null }, OR: [{ branchId: { in: ids } }, { peerBranchId: { in: ids } }] };
        return kind === 'hq' ? withHq : kind === 'branch' ? between : { OR: [withHq, between] };
      };
      // İki şubeyi de yöneten kişi kendi yazdığı mesajı beklemez.
      const notMine: Where = { OR: [{ peerBranchId: null }, { lastMessageById: null }, { lastMessageById: { not: access.membershipId } }] };
      const waiting: Where = { status: 'OPEN', AND: [notMine], OR: [{ AND: [asBranch, { lastMessageSide: 'HQ' }] }, { AND: [asHq, { lastMessageSide: 'BRANCH' }] }] };
      const unread: Where = {
        AND: [notMine],
        OR: [
          { AND: [asBranch, { lastMessageSide: 'HQ', OR: [{ branchReadAt: null }, { branchReadAt: { lt: f.lastMessageAt } }] }] },
          { AND: [asHq, { lastMessageSide: 'BRANCH', OR: [{ hqReadAt: null }, { hqReadAt: { lt: f.lastMessageAt } }] }] },
        ],
      };
      const assigned = (id: string): Where => ({ OR: [{ AND: [asBranch, { branchAssigneeId: id }] }, { AND: [asHq, { hqAssigneeId: id }] }] });
      // Üyeliği biten sorumlu yok sayılır; yoksa yazışma sahipsiz kalır.
      const members = q.assignee === 'none' ? (await tx.membership.findMany({ where: { accountId: access.accountId, status: 'ACTIVE' }, select: { id: true } })).map((m) => m.id) : [];
      const freeBranch: Where = { OR: [{ branchAssigneeId: null }, { branchAssigneeId: { notIn: members } }] };
      const freeHq: Where = { OR: [{ hqAssigneeId: null }, { hqAssigneeId: { notIn: members } }] };
      // İki şubeyi de yönetende iki yanın da sorumlusu olmamalı.
      const unassigned: Where = {
        OR: [
          { AND: [asBranch, freeBranch, { OR: [{ peerBranchId: null }, { peerBranchId: { notIn: own } }] }] },
          { AND: [asHq, freeHq, { branchId: { notIn: own } }] },
          { AND: [asBranch, { peerBranchId: { in: own } }, freeBranch, freeHq] },
        ],
      };
      const late: Where = { status: 'OPEN', OR: [{ replyDueAt: { lt: now } }, { resolveDueAt: { lt: now } }] };
      const status = q.status ?? 'active';
      const where: Where = {
        AND: [
          seen(q.branchId ? [q.branchId] : all),
          status === 'closed' ? { status: 'CLOSED' } : status === 'all' ? {} : { status: 'OPEN' },
          status === 'waiting' ? waiting : status === 'unread' ? unread : status === 'overdue' ? late : {},
          q.assignee === 'none' ? unassigned : q.assignee ? assigned(q.assignee === 'me' ? access.membershipId : q.assignee.toLowerCase()) : {},
          q.q ? { OR: [trContains('subject', q.q), trContains('createdByName', q.q)] } : {},
        ],
      };
      const pageSize = q.pageSize ?? 20;
      const rows = await tx.hqConversation.findMany({
        where,
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        ...(q.page ? { skip: (q.page - 1) * pageSize, take: pageSize } : { take: 300 }),
      });
      // Sayaçlar süzgeçten bağımsız: kişinin bütün açık yazışmaları.
      const count = (...w: Where[]) => tx.hqConversation.count({ where: { AND: [seen(all), { status: 'OPEN' }, ...w] } });
      const counts = {
        open: await count(),
        unread: await count(unread),
        waitingOnMe: await count(waiting),
        overdue: await count(waiting, { replyDueAt: { lt: now } }),
        resolveOverdue: await count({ resolveDueAt: { lt: now } }),
        /** `status=overdue` listesinin tam karşılığı. */
        overdueAll: await count(late),
        assignedToMe: await count(assigned(access.membershipId)),
      };
      const names = await this.namesOf(tx, rows);
      const previews = await this.previews(tx, rows.map((c) => c.id));
      const items = rows.map((c) => {
        const branch = names.get(c.branchId)!;
        const peer = c.peerBranchId ? names.get(c.peerBranchId)! : null;
        const seat = this.seat(access, branch, peer, c) ?? { side: null, both: false };
        return { ...this.view(c, seat, branch.name, peer?.name ?? null, now), preview: previews.get(c.id) ?? null };
      });
      const sides = new Set([...mine.values()].flatMap((b) => (b.side ? [b.side] : [])));
      return { items, counts, sides: [...sides], ...(q.page ? { page: q.page, pageSize, total: await tx.hqConversation.count({ where }) } : {}) };
    });
  }

  private async namesOf(tx: Tx, rows: ConvRow[]) {
    const ids = [...new Set(rows.flatMap((c) => [c.branchId, ...(c.peerBranchId ? [c.peerBranchId] : [])]))];
    const branches = ids.length ? await tx.branch.findMany({ where: { id: { in: ids } }, select: { id: true, businessId: true, name: true, archivedAt: true } }) : [];
    return new Map(branches.map((b) => [b.id, b]));
  }

  /** Yazışmaların son mesajından kısa bölüm. */
  private async previews(tx: Tx, ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const rows = await tx.$queryRaw<{ id: string; body: string }[]>`
      SELECT w.id, m.body FROM unnest(${ids}::uuid[]) AS w(id)
      CROSS JOIN LATERAL (SELECT left(x.body, 140) AS body FROM hq_messages x WHERE x.conversation_id = w.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1) m`;
    return new Map(rows.map((r) => [r.id, r.body]));
  }

  async detail(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { c, branch, peer, seat } = await this.load(tx, access, id);
      const { side } = seat;
      const messages = await tx.hqMessage.findMany({ where: { conversationId: c.id }, orderBy: { createdAt: 'asc' } });
      const extra = await tx.hqMessageFile.findMany({ where: { messageId: { in: messages.map((m) => m.id) } }, orderBy: { sortOrder: 'asc' } });
      const filesOf = (m: (typeof messages)[number]) => [
        ...(m.fileKey ? [{ id: m.id, name: m.fileName, mime: m.fileMime, size: m.fileSize }] : []),
        ...extra.filter((x) => x.messageId === m.id).map((x) => ({ id: x.id, name: x.fileName, mime: x.fileMime, size: x.fileSize })),
      ];
      const otherRead = side === 'HQ' ? c.branchReadAt : c.hqReadAt;
      const otherReadBy = side === 'HQ' ? c.branchReadByName : c.hqReadByName;
      const canTask = side === 'HQ' && !peer && access.coversBranch('TASK_MANAGE', branch);
      const canTicket = !!side && (access.isOwner || access.has('SUPPORT_CREATE'));
      return {
        ...this.view(c, seat, branch.name, peer?.name ?? null),
        canConvertToTask: canTask && !c.taskId,
        canConvertToTicket: canTicket && !c.supportTicketId,
        messages: messages.map((m) => ({
          id: m.id,
          side: m.side,
          sideLabel: this.sideName(m.side as HqSide, branch.name, peer?.name ?? null),
          mine: m.side === side,
          authorName: m.authorName,
          body: m.body,
          createdAt: m.createdAt,
          file: m.fileKey ? { name: m.fileName, mime: m.fileMime, size: m.fileSize } : null,
          /** Bütün dosyalar; her biri `attachments/<id>` ile iner. `file` ilk dosyadır. */
          files: filesOf(m),
          // Karşı yan bu mesajı gördü mü (yalnız kendi yanımızın mesajları için).
          seenAt: m.side === side && otherRead && otherRead.getTime() >= m.createdAt.getTime() ? otherRead : null,
          seenBy: m.side === side && otherRead && otherRead.getTime() >= m.createdAt.getTime() ? otherReadBy : null,
        })),
      };
    });
  }

  async markRead(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { c, seat } = await this.load(tx, access, id);
      // Yalnız okuyan kişi karşı yana "görüldü" yazmaz.
      if (!seat.side) return { readAt: null };
      const name = await this.userName(tx, access);
      const now = new Date();
      await tx.hqConversation.update({ where: { id: c.id }, data: this.readData(seat, now, name) });
      return { readAt: now };
    });
  }

  private dates(dto: { replyDueAt?: string; resolveDueAt?: string }) {
    const replyDueAt = dto.replyDueAt ? new Date(dto.replyDueAt) : null;
    const resolveDueAt = dto.resolveDueAt ? new Date(dto.resolveDueAt) : null;
    if (replyDueAt && replyDueAt.getTime() < Date.now()) throw new BadRequestException('Yanıt beklenen zaman geçmişte olamaz.');
    if (resolveDueAt && resolveDueAt.getTime() < Date.now()) throw new BadRequestException('Çözüm hedefi geçmişte olamaz.');
    return { replyDueAt, resolveDueAt };
  }

  /** Dosyaları diske yazar, işi çalıştırır; iş olmazsa dosyaları siler. */
  private async withFiles<T>(accountId: string, conversationIds: string[], files: UploadedSupportFile[], work: (stored: Map<string, StoredFile[]>) => Promise<T>): Promise<T> {
    if (files.reduce((n, f) => n + f.size, 0) * conversationIds.length > START_MAX_BYTES) {
      throw new BadRequestException('Dosyalar bu kadar şubeye birden gönderilemeyecek kadar büyük. Daha az şube ya da daha küçük dosya seçin.');
    }
    const stored = new Map<string, StoredFile[]>();
    try {
      for (const cid of conversationIds) {
        const own: StoredFile[] = [];
        stored.set(cid, own);
        for (const f of files) {
          const s = await storeSupportFile(this.files, accountId, cid, f);
          if (!s) throw new BadRequestException('Boş dosya eklenemez.');
          own.push(s);
        }
      }
      return await work(stored);
    } catch (e) {
      for (const s of [...stored.values()].flat()) await this.files.remove(s.key);
      throw e;
    }
  }

  /** Mesajı yazar: ilk dosya mesaj satırında, ötekiler ayrı satırlarda. */
  private async addMessage(tx: Tx, access: Access, conversationId: string, side: HqSide, name: string, body: string, files: StoredFile[] = []) {
    const [first, ...rest] = files;
    const m = await tx.hqMessage.create({
      data: {
        accountId: access.accountId,
        conversationId,
        side,
        authorMembershipId: access.membershipId,
        authorName: name,
        body,
        ...(first ? { fileKey: first.key, fileName: first.name, fileMime: first.mime, fileSize: first.size } : {}),
      },
    });
    if (rest.length) {
      await tx.hqMessageFile.createMany({
        data: rest.map((f, i) => ({ id: f.id, accountId: access.accountId, messageId: m.id, fileKey: f.key, fileName: f.name, fileMime: f.mime, fileSize: f.size, sortOrder: i + 1 })),
      });
    }
    return m;
  }

  private async nextNumber(tx: Tx, access: Access) {
    await tx.$queryRaw`SELECT id FROM accounts WHERE id = ${access.accountId}::uuid FOR UPDATE`;
    const last = await tx.hqConversation.aggregate({ _max: { number: true } });
    return (last._max.number ?? 0) + 1;
  }

  private async open(
    tx: Tx,
    access: Access,
    dto: Omit<StartConversationDto, 'branchIds'>,
    p: { id: string; branch: BranchInfo; peer: BranchInfo | null; side: HqSide; number: number; groupId: string | null; name: string; now: Date; files: StoredFile[]; seat: Seat },
  ) {
    const c = await tx.hqConversation.create({
      data: {
        id: p.id,
        accountId: access.accountId,
        branchId: p.branch.id,
        peerBranchId: p.peer?.id ?? null,
        number: p.number,
        subject: dto.subject,
        category: dto.category ?? 'GENERAL',
        priority: dto.urgent ? 'URGENT' : 'NORMAL',
        startedBy: p.side,
        createdById: access.membershipId,
        createdByName: p.name,
        groupId: p.groupId,
        ...this.dates(dto),
        messageCount: 1,
        createdAt: p.now,
        lastMessageAt: p.now,
        lastMessageSide: p.side,
        lastMessageById: access.membershipId,
        ...this.readData(p.seat, p.now, p.name),
      },
    });
    await this.addMessage(tx, access, c.id, p.side, p.name, dto.body, p.files);
    await audit(tx, access, {
      action: p.peer ? 'hq_message.peer_started' : 'hq_message.started',
      entityType: 'HQ_CONVERSATION',
      entityId: c.id,
      meta: { branchId: p.branch.id, ...(p.peer ? { peerBranchId: p.peer.id } : {}), number: p.number, title: dto.subject },
    });
    const title = (l: Lang) =>
      (dto.urgent ? t(l, 'Acil · ') : '') +
      (p.side === 'HQ' ? t(l, 'Genel merkezden yeni yazışma: {konu}', { konu: dto.subject }) : t(l, '{sube} şubesinden yeni yazışma: {konu}', { sube: p.branch.name, konu: dto.subject }));
    await this.notifyOther(tx, access, { c, branch: p.branch, peer: p.peer }, p.side, title, dto.body);
    return c;
  }

  async start(access: Access, dto: StartConversationDto, files: UploadedSupportFile[]) {
    const branchIds = [...new Set(dto.branchIds)];
    this.dates(dto);
    // Dosya her şubenin dizisine ayrı kopyalanır (bir dizi silinse öbürü etkilenmez).
    const ids = branchIds.map(() => randomUUID());
    const check = async (tx: Tx) => {
      const mine = await this.myBranches(tx, access);
      const targets = branchIds.map((b) => mine.get(b));
      if (targets.some((t) => !t?.side)) throw new ForbiddenException('Bu şubeyle yazışma yetkiniz yok.');
      const sides = new Set(targets.map((t) => t!.side!));
      if (sides.size > 1) throw new BadRequestException('Genel merkez ve şube yazışmaları ayrı açılmalı.');
      const side = targets[0]!.side!;
      if (side === 'BRANCH' && branchIds.length > 1) throw new BadRequestException('Şube yalnız kendi adına yazışma açar.');
      return { targets: targets as Mine[], side };
    };
    // Yetkisiz istek diske yazmaz.
    await this.db.run(access, check);
    return this.withFiles(access.accountId, ids, files, (stored) =>
      this.db.run(access, async (tx) => {
        const { targets, side } = await check(tx);
        let number = await this.nextNumber(tx, access);
        const name = await this.userName(tx, access);
        const groupId = branchIds.length > 1 ? randomUUID() : null;
        const now = new Date();
        const seat: Seat = { side, both: false };
        const items: ReturnType<HqMessagesService['view']>[] = [];
        for (let i = 0; i < targets.length; i++) {
          const branch = targets[i];
          const c = await this.open(tx, access, dto, { id: ids[i], branch, peer: null, side, number: number++, groupId, name, now, files: stored.get(ids[i]) ?? [], seat });
          items.push(this.view(c, seat, branch.name, null));
        }
        return { items, count: items.length };
      }),
    );
  }

  /** Şubeden başka bir şubeye yazışma açar. */
  async startPeer(access: Access, dto: StartPeerConversationDto, files: UploadedSupportFile[]) {
    if (dto.fromBranchId.toLowerCase() === dto.toBranchId.toLowerCase()) throw new BadRequestException('Şube kendisine yazamaz.');
    this.dates(dto);
    const id = randomUUID();
    const check = async (tx: Tx) => {
      const rows = await tx.branch.findMany({ where: { id: { in: [dto.fromBranchId, dto.toBranchId] }, archivedAt: null }, select: { id: true, businessId: true, name: true } });
      const branch = rows.find((b) => b.id === dto.fromBranchId.toLowerCase());
      if (!branch || !this.canStartPeer(access, branch)) throw new ForbiddenException('Bu şube adına başka şubeye yazma yetkiniz yok.');
      const peer = rows.find((b) => b.id === dto.toBranchId.toLowerCase());
      if (!peer) throw new NotFoundException('Şube bulunamadı.');
      if (!(await this.sideMembers(tx, access.accountId, branch, peer, 'HQ')).length) {
        throw new ConflictException({ statusCode: 409, code: 'HQ_PEER_UNREACHABLE', message: 'Bu şubede yazışmaya yetkili kimse yok. Genel merkeze yazın.' });
      }
      return { branch, peer };
    };
    await this.db.run(access, check);
    return this.withFiles(access.accountId, [id], files, (stored) =>
      this.db.run(access, async (tx) => {
        const { branch, peer } = await check(tx);
        const number = await this.nextNumber(tx, access);
        const name = await this.userName(tx, access);
        const seat: Seat = { side: 'BRANCH', both: false };
        const c = await this.open(tx, access, dto, { id, branch, peer, side: 'BRANCH', number, groupId: null, name, now: new Date(), files: stored.get(id) ?? [], seat });
        return this.view(c, seat, branch.name, peer.name);
      }),
    );
  }

  async reply(access: Access, id: string, body: string, files: UploadedSupportFile[]) {
    await this.db.run(access, (tx) => this.loadToWrite(tx, access, id));
    return this.withFiles(access.accountId, [id], files, (stored) =>
      this.db.run(access, async (tx) => {
        await tx.$queryRaw`SELECT id FROM hq_conversations WHERE id = ${id}::uuid FOR UPDATE`;
        const r = await this.loadToWrite(tx, access, id);
        const { c, branch, peer, side, seat } = r;
        const gone = peer && (branch.archivedAt ? branch : peer.archivedAt ? peer : null);
        if (gone) throw new ConflictException({ statusCode: 409, code: 'HQ_PEER_ARCHIVED', message: tmsg('{sube} şubesi arşivde; yazışmaya yanıt yazılamaz.', { sube: gone.name }) });
        const name = await this.userName(tx, access);
        const now = new Date();
        await this.addMessage(tx, access, c.id, side, name, body, stored.get(id));
        const reopened = c.status === 'CLOSED';
        const u = await tx.hqConversation.update({
          where: { id: c.id },
          data: {
            messageCount: { increment: 1 },
            lastMessageAt: now,
            lastMessageSide: side,
            lastMessageById: access.membershipId,
            // Yanıt gelince beklenen zaman yerine geldi; yeni bir bekleme yoksa temizlenir.
            ...(c.lastMessageSide !== side ? { replyDueAt: null } : {}),
            ...(!c.firstReplyAt && side !== c.startedBy ? { firstReplyAt: now } : {}),
            ...this.readData(seat, now, name),
            ...(reopened ? { status: 'OPEN', closedAt: null } : {}),
          },
        });
        await audit(tx, access, { action: reopened ? 'hq_message.reopened' : 'hq_message.replied', entityType: 'HQ_CONVERSATION', entityId: c.id, meta: { branchId: branch.id, number: c.number } });
        const title = (l: Lang) =>
          side === 'HQ' && !peer
            ? t(l, 'Genel merkez yanıt yazdı: {konu}', { konu: c.subject })
            : t(l, '{sube} şubesi yanıt yazdı: {konu}', { sube: side === 'HQ' ? peer!.name : branch.name, konu: c.subject });
        await this.notifyOther(tx, access, { c: u, branch, peer }, side, title, body);
        return this.view(u, seat, branch.name, peer?.name ?? null);
      }),
    );
  }

  /** Kişinin kendi yanında yazışmaya yetkili olanlar. */
  async assignees(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { branch, peer, side } = await this.loadToWrite(tx, access, id);
      const ids = await this.sideMembers(tx, access.accountId, branch, peer, side);
      const rows = await tx.membership.findMany({ where: { id: { in: ids } }, select: { id: true, user: { select: { fullName: true } }, role: { select: { name: true } } } });
      return {
        items: rows
          .map((m) => ({ membershipId: m.id, name: m.user.fullName, role: m.role.name, me: m.id === access.membershipId }))
          .sort((a, b) => a.name.localeCompare(b.name, 'tr')),
      };
    });
  }

  /** Her yan yalnız kendi sorumlusunu seçer. */
  async assign(access: Access, id: string, membershipId: string | null) {
    return this.db.run(access, async (tx) => {
      await tx.$queryRaw`SELECT id FROM hq_conversations WHERE id = ${id}::uuid FOR UPDATE`;
      const { c, branch, peer, side, seat } = await this.loadToWrite(tx, access, id);
      const target = membershipId?.toLowerCase() ?? null;
      const before = side === 'HQ' ? c.hqAssigneeId : c.branchAssigneeId;
      let name: string | null = null;
      if (target) {
        const members = await this.sideMembers(tx, access.accountId, branch, peer, side);
        const m = members.includes(target) && (await tx.membership.findUnique({ where: { id: target }, select: { user: { select: { fullName: true } } } }));
        if (!m) throw new BadRequestException('Bu kişi yazışmanın sizin yanınızda yetkili değil.');
        name = m.user.fullName;
      }
      if (before === target && !(seat.both && !target)) return this.view(c, seat, branch.name, peer?.name ?? null);
      const u = await tx.hqConversation.update({
        where: { id: c.id },
        data: {
          ...(side === 'HQ' || (seat.both && !target) ? { hqAssigneeId: target, hqAssigneeName: name } : {}),
          ...(side === 'BRANCH' || (seat.both && !target) ? { branchAssigneeId: target, branchAssigneeName: name } : {}),
        },
      });
      await audit(tx, access, { action: 'hq_message.assigned', entityType: 'HQ_CONVERSATION', entityId: c.id, meta: { branchId: (side === 'HQ' && peer ? peer : branch).id, number: c.number, name } });
      if (target) await this.notify(tx, access, { c: u, branch, peer }, side, (l) => t(l, 'Yazışmanın sorumlusu oldunuz: {konu}', { konu: c.subject }), c.subject, [target]);
      return this.view(u, seat, branch.name, peer?.name ?? null);
    });
  }

  /** Çözüm hedefini açan yan ya da genel merkez koyar. */
  async setTarget(access: Access, id: string, resolveDueAt: string | null) {
    const due = resolveDueAt ? new Date(resolveDueAt) : null;
    if (due && due.getTime() < Date.now()) throw new BadRequestException('Çözüm hedefi geçmişte olamaz.');
    return this.db.run(access, async (tx) => {
      const { c, branch, peer, side, seat } = await this.loadToWrite(tx, access, id);
      if (!seat.both && side !== c.startedBy && (peer || side !== 'HQ')) throw new ForbiddenException('Çözüm hedefini yazışmayı açan yan ya da genel merkez değiştirir.');
      const u = await tx.hqConversation.update({ where: { id: c.id }, data: { resolveDueAt: due } });
      await audit(tx, access, { action: 'hq_message.target_set', entityType: 'HQ_CONVERSATION', entityId: c.id, meta: { branchId: branch.id, number: c.number, date: due?.toISOString() ?? null } });
      return this.view(u, seat, branch.name, peer?.name ?? null);
    });
  }

  async setStatus(access: Access, id: string, status: 'OPEN' | 'CLOSED') {
    return this.db.run(access, async (tx) => {
      await tx.$queryRaw`SELECT id FROM hq_conversations WHERE id = ${id}::uuid FOR UPDATE`;
      const { c, branch, peer, side, seat } = await this.loadToWrite(tx, access, id);
      if (c.status === status) return this.view(c, seat, branch.name, peer?.name ?? null);
      const name = await this.userName(tx, access);
      const now = new Date();
      await tx.hqMessage.create({
        data: { accountId: access.accountId, conversationId: c.id, side, authorMembershipId: access.membershipId, authorName: name, body: status === 'CLOSED' ? 'Yazışma kapatıldı.' : 'Yazışma yeniden açıldı.' },
      });
      const u = await tx.hqConversation.update({
        where: { id: c.id },
        data: { status, closedAt: status === 'CLOSED' ? now : null, messageCount: { increment: 1 }, lastMessageAt: now, lastMessageSide: side, lastMessageById: access.membershipId },
      });
      await audit(tx, access, { action: status === 'CLOSED' ? 'hq_message.closed' : 'hq_message.reopened', entityType: 'HQ_CONVERSATION', entityId: c.id, meta: { branchId: branch.id, number: c.number } });
      return this.view(u, seat, branch.name, peer?.name ?? null);
    });
  }

  async setDue(access: Access, id: string, replyDueAt: string | null | undefined) {
    return this.db.run(access, async (tx) => {
      const { c, branch, peer, side, seat } = await this.loadToWrite(tx, access, id);
      const due = replyDueAt ? new Date(replyDueAt) : null;
      const u = await tx.hqConversation.update({ where: { id: c.id }, data: { replyDueAt: due } });
      return this.view(u, seat, branch.name, peer?.name ?? null);
    });
  }

  /**
   * Yazışmayı kilitler ve yeniden okur: iki kez basılınca ikinci istek ilkini
   * bekler, tek kayıt açılır. Kilit hesap satırından önce alınır (yanıt da bu
   * sırayı izler: önce yazışma, sonra hesaba bağlı mesaj satırı).
   */
  private async lockToWrite(tx: Tx, access: Access, id: string) {
    await tx.$queryRaw`SELECT id FROM hq_conversations WHERE id = ${id}::uuid FOR UPDATE`;
    return this.loadToWrite(tx, access, id);
  }

  /** Genel merkez yazışmayı şubeye göreve çevirir; görev şubedeki ekibe açılır. */
  async toTask(access: Access, id: string, dto: HqToTaskDto) {
    const check = (r: Loaded & { side: HqSide }) => {
      if (r.side !== 'HQ' || r.peer) throw new ForbiddenException('Yazışmayı göreve yalnız genel merkez çevirir.');
      if (r.c.taskId) throw new BadRequestException('Bu yazışmadan zaten görev açıldı.');
    };
    const { c, branch, last } = await this.db.run(access, async (tx) => {
      const r = await this.loadToWrite(tx, access, id);
      check(r);
      const msgs = await tx.hqMessage.findMany({ where: { conversationId: r.c.id }, orderBy: { createdAt: 'desc' }, take: 3 });
      return { ...r, last: msgs.reverse() };
    });
    const description = [`Genel merkez yazışması #${c.number}: ${c.subject}`, ...last.map((m) => `${m.authorName}: ${m.body}`)].join('\n\n').slice(0, 2000);
    const task = await this.tasks.create(
      access,
      { branchId: branch.id, title: (dto.title ?? c.subject).slice(0, 160), description, dueAt: dto.dueAt, urgent: dto.urgent ?? c.priority === 'URGENT' },
      {
        link: {
          before: async (tx) => check(await this.lockToWrite(tx, access, id)),
          after: async (tx, made) => {
            const name = await this.userName(tx, access);
            const now = new Date();
            await tx.hqMessage.create({
              data: { accountId: access.accountId, conversationId: c.id, side: 'HQ', authorMembershipId: access.membershipId, authorName: name, body: `Yazışmadan şubeye görev açıldı: ${made.title}` },
            });
            await tx.hqConversation.update({ where: { id: c.id }, data: { taskId: made.id, messageCount: { increment: 1 }, lastMessageAt: now, lastMessageSide: 'HQ', lastMessageById: access.membershipId, hqReadAt: now, hqReadByName: name } });
            await audit(tx, access, { action: 'hq_message.to_task', entityType: 'HQ_CONVERSATION', entityId: c.id, meta: { branchId: branch.id, number: c.number, taskId: made.id } });
          },
        },
      },
    );
    return { taskId: task.id };
  }

  /** Yazışmayı destek ekibine talebe çevirir; son mesajlar talebin açıklaması olur. */
  async toTicket(access: Access, id: string, dto: HqToTicketDto) {
    const check = (r: Loaded) => {
      if (r.c.supportTicketId) throw new BadRequestException('Bu yazışmadan zaten destek talebi açıldı.');
    };
    const { c, branch, peer, side, last } = await this.db.run(access, async (tx) => {
      const r = await this.loadToWrite(tx, access, id);
      check(r);
      const msgs = await tx.hqMessage.findMany({ where: { conversationId: r.c.id }, orderBy: { createdAt: 'desc' }, take: 5 });
      return { ...r, last: msgs.reverse() };
    });
    const body = [`Şube: ${side === 'HQ' && peer ? peer.name : branch.name}`, ...last.map((m) => `${this.sideName(m.side as HqSide, branch.name, peer?.name ?? null)} · ${m.authorName}: ${m.body}`)].join('\n\n').slice(0, 5000);
    const ticket = await this.support.create(
      access,
      { category: dto.category, subject: c.subject.length >= 3 ? c.subject : `Yazışma #${c.number}`, body, context: { page: `/panel/sube-yazismalari/${c.id}` } },
      undefined,
      undefined,
      {
        before: async (tx) => check(await this.lockToWrite(tx, access, id)),
        after: async (tx, made) => {
          const name = await this.userName(tx, access);
          const now = new Date();
          await tx.hqMessage.create({
            data: { accountId: access.accountId, conversationId: c.id, side, authorMembershipId: access.membershipId, authorName: name, body: `Yazışma destek ekibine talep olarak iletildi (#${made.number}).` },
          });
          await tx.hqConversation.update({ where: { id: c.id }, data: { supportTicketId: made.id, messageCount: { increment: 1 }, lastMessageAt: now, lastMessageSide: side, lastMessageById: access.membershipId } });
          await audit(tx, access, { action: 'hq_message.to_ticket', entityType: 'HQ_CONVERSATION', entityId: c.id, meta: { branchId: branch.id, number: c.number, ticket: made.number } });
        },
      },
    );
    return { ticketId: ticket.id, ticketNumber: ticket.number };
  }

  async attachment(access: Access, fileId: string) {
    const m = await this.db.run(access, async (tx) => {
      // Kimlik ilk dosyada mesajın, ötekilerde dosyanın kendisidir.
      const extra = await tx.hqMessageFile.findUnique({ where: { id: fileId } });
      const row = await tx.hqMessage.findUnique({ where: { id: extra?.messageId ?? fileId } });
      const file = extra ?? row;
      if (!row || !file?.fileKey) throw new NotFoundException('Dosya bulunamadı.');
      await this.load(tx, access, row.conversationId);
      return file;
    });
    const data = await this.files.read(m.fileKey!).catch(() => null);
    if (!data) throw new NotFoundException('Dosya bulunamadı.');
    return { data, mime: m.fileMime ?? 'application/octet-stream', name: m.fileName ?? 'ek' };
  }
}
