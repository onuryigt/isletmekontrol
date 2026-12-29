/**
 * POS-6: müşteri ekranı (Kardo `/customer-display`, `K pos/11:58-59`).
 *
 * - Ekran, rolü "Müşteri ekranı" (`CUSTOMER_DISPLAY`) olan eşlenmiş terminaldir;
 *   cihaz anahtarıyla konuşur, personel oturumu istemez. Eşlenmemişse 401,
 *   rolü başkaysa 403 `TERMINAL_ROLE`.
 * - Panelde ekran bir satış terminaline bağlanır (`PosCustomerDisplay.sourceTerminalId`).
 *   Bağlanmamışsa durum `UNCONFIGURED` ve kurulum adımları (Kardo'da boş ekran).
 * - Satış terminali `POST /pos/customer-display/push` ile kipi bildirir:
 *   IDLE (boşta slayt), CART (canlı adisyon), PAYING (ödeme; QR 60 sn sonra
 *   kalkar, `K kod/C:367`), DONE (teşekkür, para üstü büyük puntoyla).
 * - "Arka ekranda adisyon göster" (Kardo Genel ayarı; bizde
 *   `customerDisplayTicket`) kapalıysa ekran her zaman boşta slayt gösterir.
 * - Bağlantı kopunca istemci son sepeti dondurmaz; yeniden bağlanınca durumu tazeler.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { audit } from '../../audit/audit';
import { DEFAULT_DESIGN, parseDesign } from './customer-display-design';
import { Access } from '../../access/access';
import { PrismaService, Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import type { StaffCtx, TerminalCtx } from '../pos-auth.service';
import { assertTicketsVisible } from '../ticket-visibility';
import { QR_TIMEOUT_MS } from '../card-terminal';
import { FEE_KIND } from '../delivery-fee';
import { paymentSums } from '../payments';
import { priceOf } from '../pricing';
import { terminalSettings } from '../profiles.service';
import { canSell, ROLE_LABEL, type TerminalRole } from '../settings';
import { PosCustomerDisplayEvents } from './customer-display-events';
import { effectivePrintSettings } from './print-settings';
import { parseWifi } from './receipts.service';
import QRCode from 'qrcode';
import { activeSlides } from './slides.service';

const PERM = 'POS_MANAGE';
export const DISPLAY_MODES = ['IDLE', 'CART', 'PAYING', 'DONE'] as const;
export type DisplayMode = (typeof DISPLAY_MODES)[number];
/** Ödeme QR'ı ekranda bu kadar kalır (Kardo `K kod/C:367`: 60 sn). */
export const PAYMENT_QR_TTL_MS = QR_TIMEOUT_MS;
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });
const roleError = (role: TerminalRole, what: string) =>
  new ForbiddenException({ statusCode: 403, code: 'TERMINAL_ROLE', role, message: tmsg('Bu terminal "{rol}" olarak ayarlı; {neden}.', { rol: ROLE_LABEL[role], neden: what }) });

export const SETUP_STEPS = [
  'Panelde Satış ekranı › Terminaller sayfasında bu cihaza "Müşteri ekranı" rolü olan bir profil verin.',
  'Panelde Satış ekranı › Müşteri ekranları sayfasında bu ekranı kasadaki satış terminaline bağlayın.',
  'Ekran bağlanınca kasada açılan adisyon burada canlı görünür; boşta slaytlar döner.',
];

export interface PushInput {
  displayId?: string;
  ticketId?: string | null;
  mode: DisplayMode;
  qr?: string | null;
  changeDue?: number | null;
}

@Injectable()
export class PosCustomerDisplayService {
  constructor(
    private readonly db: PrismaService,
    private readonly events: PosCustomerDisplayEvents,
  ) {}

  /** Cihaz anahtarı çözülmüş terminalin müşteri ekranı olduğunu denetler. */
  async assertDisplay(ctx: TerminalCtx) {
    const role = await this.db.run({ accountId: ctx.accountId }, async (tx) => (await terminalSettings(tx, ctx.terminalId)).role);
    if (role !== 'CUSTOMER_DISPLAY') throw roleError(role, tmsg('müşteri ekranı olarak kullanılamaz'));
  }

  local(ctx: StaffCtx) {
    return this.db.run({ accountId: ctx.accountId }, async tx => {
      const pref = await tx.posPrintSettings.findUnique({ where: { businessId: ctx.businessId }, select: { settings: true, customerDisplay: true } });
      const business = await tx.business.findUnique({ where: { id: ctx.businessId }, select: { logoKey: true, logoUpdatedAt: true } });
      const info = await tx.posBranchInfo.findUnique({ where: { branchId: ctx.branchId }, select: { wifi: true } });
      const links = await tx.posCustomerDisplay.findMany({
        where: { accountId: ctx.accountId, branchId: ctx.branchId, sourceTerminalId: ctx.terminalId },
        select: { terminalId: true },
      });
      const displays = await tx.posTerminal.findMany({
        where: { accountId: ctx.accountId, branchId: ctx.branchId, revokedAt: null, id: { in: links.map(l => l.terminalId) } },
        select: { id: true, name: true }, orderBy: { name: 'asc' },
      });
      return {
        displays,
        business: { name: ctx.businessName, hasLogo: !!business?.logoKey, logoUpdatedAt: business?.logoUpdatedAt ?? null },
        design: parseDesign(pref?.customerDisplay) ?? DEFAULT_DESIGN,
        showTicket: effectivePrintSettings(pref?.settings).customerDisplayTicket,
        slides: await activeSlides(tx, ctx.businessId, ctx.branchId),
        wifi: parseWifi(info?.wifi),
      };
    });
  }

  state(ctx: TerminalCtx, now = new Date()) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const [row, settings, info, business, slides] = await Promise.all([
        tx.posCustomerDisplay.findUnique({ where: { terminalId: ctx.terminalId } }),
        tx.posPrintSettings.findUnique({ where: { businessId: ctx.businessId }, select: { settings: true, customerDisplay: true } }),
        tx.posBranchInfo.findUnique({ where: { branchId: ctx.branchId }, select: { wifi: true } }),
        tx.business.findUnique({ where: { id: ctx.businessId }, select: { id: true, name: true, logoKey: true, logoUpdatedAt: true } }),
        activeSlides(tx, ctx.businessId, ctx.branchId, now),
      ]);
      const base = {
        serverNow: now.toISOString(),
        terminal: { id: ctx.terminalId, name: ctx.terminalName },
        business: { name: business?.name ?? ctx.businessName, hasLogo: !!business?.logoKey, logoUpdatedAt: business?.logoUpdatedAt ?? null },
        design: parseDesign(settings?.customerDisplay) ?? DEFAULT_DESIGN,
        branchName: ctx.branchName,
        currency: ctx.currency,
        wifi: parseWifi(info?.wifi).map((w) => ({ ssid: w.ssid, password: w.password, label: w.label })),
        slides,
      };
      if (!row || !row.sourceTerminalId) {
        return { ...base, mode: 'UNCONFIGURED' as const, source: null, setup: { steps: SETUP_STEPS, terminalName: ctx.terminalName }, cart: null, qr: null, changeDue: null };
      }
      const source = await tx.posTerminal.findUnique({ where: { id: row.sourceTerminalId }, select: { id: true, name: true, revokedAt: true } });
      if (!source || source.revokedAt) {
        return { ...base, mode: 'UNCONFIGURED' as const, source: null, setup: { steps: SETUP_STEPS, terminalName: ctx.terminalName }, cart: null, qr: null, changeDue: null };
      }
      const showTicket = effectivePrintSettings(settings?.settings).customerDisplayTicket;
      const idle = { ...base, mode: 'IDLE' as DisplayMode, source: { id: source.id, name: source.name }, setup: null, cart: null, qr: null, changeDue: null, showTicket };
      let mode = (DISPLAY_MODES as readonly string[]).includes(row.mode) ? (row.mode as DisplayMode) : 'IDLE';
      if (!showTicket || mode === 'IDLE') return idle;
      const data = (row.data ?? {}) as { qr?: { value: string; expiresAt: string } | null; changeDue?: number | null };
      const cart = row.ticketId ? await this.cart(tx, row.ticketId, ctx.branchId) : null;
      // A stale PAYING push may outlive cancellation or a merge. Only a settled
      // ticket authorizes a success message, even when the caller requested DONE.
      if (!cart) return idle;
      if (mode === 'DONE' || cart.status !== 'OPEN') {
        if (cart.status !== 'PAID' || mode === 'CART') return idle;
        mode = 'DONE';
      }
      let qr = mode === 'PAYING' && data.qr && new Date(data.qr.expiresAt).getTime() > now.getTime() ? data.qr : null;
      if (mode === 'PAYING' && cart) {
        // Ekran yeniden açılsa da süre, bankaya ilk istekten başlar.
        const payment = await tx.posTicketPayment.findFirst({
          where: { accountId: ctx.accountId, ticketId: cart.ticketId, source: 'QR', ticket: { branchId: ctx.branchId } },
          select: { status: true, qrPayload: true, requestedAt: true }, orderBy: { createdAt: 'desc' },
        });
        if (payment) {
          const expires = payment.requestedAt && +payment.requestedAt + PAYMENT_QR_TTL_MS;
          qr = payment.status === 'PENDING' && payment.qrPayload && expires && expires > +now
            ? { value: payment.qrPayload, expiresAt: new Date(expires).toISOString() } : null;
        }
      }
      return { ...idle, mode, cart, qr: qr ? { ...qr, image: await QRCode.toDataURL(qr.value) } : null, changeDue: mode === 'DONE' ? (cart?.changeDue ?? 0) : null };
    });
  }

  /** Adisyonun müşteriye gösterilen özeti: kalemler (seçimlerle) ve toplamlar. */
  private async cart(tx: Tx, ticketId: string, branchId: string) {
    const t = await tx.posTicket.findUnique({ where: { id: ticketId }, include: {
      lines: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
      payments: { orderBy: { createdAt: 'asc' }, select: { status: true, amount: true, change: true, tip: true, foreignCode: true, foreignAmount: true, foreignRate: true } },
    } });
    if (!t || t.branchId !== branchId) return null;
    const live = t.lines.filter((l) => !l.removedAt);
    const pricing = priceOf(t);
    const sums = paymentSums(t.payments);
    const last = t.payments.filter((p) => p.status === 'SUCCESS').at(-1);
    const kids = new Map<string, typeof live>();
    for (const l of live) if (l.parentLineId) kids.set(l.parentLineId, [...(kids.get(l.parentLineId) ?? []), l]);
    const names = (id: string): string[] => (kids.get(id) ?? []).flatMap((c) => [c.name, ...names(c.id)]);
    const lines = live
      .filter((l) => !l.parentLineId)
      .map((l) => {
        const p = pricing.tops.get(l.id);
        return { id: l.id, name: l.name, quantity: Number(l.quantity), detail: names(l.id), total: p?.gross ?? l.total, net: p ? p.net : l.total, treat: l.treat };
      });
    return {
      ticketId: t.id,
      number: t.number,
      status: t.status,
      lines,
      itemCount: live.reduce((a, l) => a + (l.parentLineId || l.kind === FEE_KIND ? 0 : Number(l.quantity)), 0),
      subtotal: pricing.subtotal,
      discountTotal: pricing.discountTotal + pricing.promoTotal,
      treatTotal: pricing.treatTotal,
      serviceCharge: pricing.serviceCharge,
      total: t.status === 'OPEN' ? pricing.total : t.total,
      paidTotal: sums.paid,
      remaining: Math.max(0, (t.status === 'OPEN' ? pricing.total : t.total) - sums.paid - sums.pending),
      changeDue: last?.change ?? 0,
      /** Son ödeme dövizle alındıysa; tutar dövizin yüzde biridir. */
      foreign: last?.foreignCode ? { code: last.foreignCode, amount: last.foreignAmount, rate: Number(last.foreignRate) } : null,
    };
  }

  /** Satış terminali: bağlı müşteri ekranlarının kipini bildirir. */
  async push(ctx: StaffCtx, dto: PushInput) {
    const res = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const role = (await terminalSettings(tx, ctx.terminalId)).role;
      if (!canSell(role)) throw roleError(role, tmsg('müşteri ekranına adisyon gönderemez'));
      if (dto.ticketId) {
        const t = await tx.posTicket.findUnique({ where: { id: dto.ticketId }, select: { branchId: true } });
        if (!t || t.branchId !== ctx.branchId) throw new NotFoundException('Adisyon bulunamadı.');
        await assertTicketsVisible(tx, ctx, [dto.ticketId]);
      }
      if ((dto.mode === 'CART' || dto.mode === 'PAYING') && !dto.ticketId) throw bad('POS_DISPLAY_INVALID', tmsg('Adisyon gösterilecekse adisyon seçin.'));
      const data: Record<string, unknown> = {};
      if (dto.mode === 'PAYING' && dto.qr) data.qr = { value: dto.qr, expiresAt: new Date(Date.now() + PAYMENT_QR_TTL_MS).toISOString() };
      const source = { accountId: ctx.accountId, branchId: ctx.branchId, sourceTerminalId: ctx.terminalId };
      const displays = await tx.posCustomerDisplay.findMany({ where: source, select: { terminalId: true } });
      if (dto.displayId) {
        if (!displays.some(d => d.terminalId === dto.displayId) ||
            !await tx.posTerminal.count({ where: { id: dto.displayId, accountId: ctx.accountId, branchId: ctx.branchId, revokedAt: null } }) ||
            (await terminalSettings(tx, dto.displayId)).role !== 'CUSTOMER_DISPLAY') throw new NotFoundException('Bağlı ekran bulunamadı.');
        await tx.posCustomerDisplay.updateMany({
          where: { ...source, terminalId: { not: dto.displayId } },
          data: { mode: 'IDLE', ticketId: null, data: Prisma.DbNull },
        });
      }
      if (displays.length) {
        await tx.posCustomerDisplay.updateMany({
          where: dto.displayId ? { ...source, terminalId: dto.displayId } : source,
          data: { mode: dto.mode, ticketId: dto.mode === 'IDLE' ? null : (dto.ticketId ?? null), data: data as Prisma.InputJsonValue },
        });
      }
      return displays.map((d) => d.terminalId);
    });
    if (res.length) this.events.publish(res, { type: 'state', mode: dto.mode });
    return { displays: dto.displayId ? 1 : res.length, mode: dto.mode, qrExpiresInSec: dto.mode === 'PAYING' && dto.qr ? PAYMENT_QR_TTL_MS / 1000 : null };
  }

  // ---- Panel: ekran ↔ satış terminali ----

  private assert(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin müşteri ekranlarını yönetme yetkiniz yok.');
  }

  list(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      this.assert(access, businessId);
      const b = await tx.business.findUnique({ where: { id: businessId }, select: { archivedAt: true, logoKey: true, logoUpdatedAt: true, posPrintSettings: { select: { customerDisplay: true } } } });
      if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
      const terms = await tx.posTerminal.findMany({ where: { revokedAt: null, branch: { businessId, archivedAt: null } }, select: { id: true, name: true, branchId: true, lastSeenAt: true, branch: { select: { name: true } } }, orderBy: [{ branchId: 'asc' }, { name: 'asc' }] });
      const roles = new Map<string, TerminalRole>();
      for (const t of terms) roles.set(t.id, (await terminalSettings(tx, t.id)).role);
      const rows = await tx.posCustomerDisplay.findMany({ where: { terminalId: { in: terms.map((t) => t.id) } } });
      const byTerminal = new Map(rows.map((r) => [r.terminalId, r]));
      const name = new Map(terms.map((t) => [t.id, t.name]));
      return {
        hasLogo: !!b.logoKey, logoUpdatedAt: b.logoUpdatedAt,
        design: parseDesign(b.posPrintSettings?.customerDisplay) ?? DEFAULT_DESIGN,
        displays: terms
          .filter((t) => roles.get(t.id) === 'CUSTOMER_DISPLAY')
          .map((t) => {
            const r = byTerminal.get(t.id);
            return { terminalId: t.id, name: t.name, branchId: t.branchId, branchName: t.branch.name, lastSeenAt: t.lastSeenAt, sourceTerminalId: r?.sourceTerminalId ?? null, sourceTerminalName: r?.sourceTerminalId ? (name.get(r.sourceTerminalId) ?? null) : null, mode: r?.mode ?? null };
          }),
        sources: terms.filter((t) => canSell(roles.get(t.id)!)).map((t) => ({ terminalId: t.id, name: t.name, branchId: t.branchId })),
      };
    });
  }

  async saveDesign(access: Access, businessId: string, input: unknown) {
    this.assert(access, businessId);
    const design = parseDesign(input);
    if (!design) throw bad('POS_DISPLAY_DESIGN_INVALID', tmsg('Görünüm, renk, logo ve karşılama metnini kontrol edin.'));
    const targets = await this.db.run(access, async tx => {
      const business = await tx.business.findUnique({ where: { id: businessId }, select: { archivedAt: true } });
      if (!business || business.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
      await tx.posPrintSettings.upsert({
        where: { businessId },
        create: { businessId, accountId: access.accountId, settings: {}, customerDisplay: design },
        update: { customerDisplay: design },
      });
      await audit(tx, access, {
        action: 'pos.settings_updated', entityType: 'PosPrintSettings', entityId: businessId,
        meta: { section: 'customer_display', layout: design.layout, showLogo: design.showLogo, fit: design.fit },
      });
      return tx.posTerminal.findMany({
        where: { accountId: access.accountId, revokedAt: null, branch: { businessId, archivedAt: null } },
        select: { id: true },
      });
    });
    this.events.publish(targets.map(t => t.id), { type: 'config' });
    return { design };
  }

  async assign(access: Access, dto: { terminalId: string; sourceTerminalId: string | null }) {
    const id = await this.db.run(access, async (tx) => {
      const t = await tx.posTerminal.findUnique({ where: { id: dto.terminalId }, select: { id: true, branchId: true, revokedAt: true, branch: { select: { businessId: true } } } });
      if (!t || t.revokedAt) throw new NotFoundException('Terminal bulunamadı.');
      this.assert(access, t.branch.businessId);
      if ((await terminalSettings(tx, t.id)).role !== 'CUSTOMER_DISPLAY') throw bad('POS_DISPLAY_ROLE', tmsg('Bu terminalin rolü "Müşteri ekranı" değil; önce profilini değiştirin.'));
      if (dto.sourceTerminalId) {
        if (dto.sourceTerminalId === t.id) throw bad('POS_DISPLAY_INVALID', tmsg('Ekran kendisine bağlanamaz.'));
        const s = await tx.posTerminal.findUnique({ where: { id: dto.sourceTerminalId }, select: { branchId: true, revokedAt: true } });
        if (!s || s.revokedAt || s.branchId !== t.branchId) throw bad('POS_DISPLAY_INVALID', tmsg('Satış terminali aynı şubede olmalı.'));
        if (!canSell((await terminalSettings(tx, dto.sourceTerminalId)).role)) throw bad('POS_DISPLAY_INVALID', tmsg('Seçilen terminal satış yapmıyor.'));
      }
      await tx.posCustomerDisplay.upsert({
        where: { terminalId: t.id },
        create: { accountId: access.accountId, branchId: t.branchId, terminalId: t.id, sourceTerminalId: dto.sourceTerminalId, mode: 'IDLE' },
        update: { branchId: t.branchId, sourceTerminalId: dto.sourceTerminalId, mode: 'IDLE', ticketId: null, data: Prisma.DbNull },
      });
      return t.branch.businessId;
    });
    this.events.publish([dto.terminalId], { type: 'config' });
    return (await this.list(access, id)).displays.find((d) => d.terminalId === dto.terminalId) ?? null;
  }
}
