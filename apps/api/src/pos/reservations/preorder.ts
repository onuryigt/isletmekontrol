/**
 * Rezervasyonda ön sipariş (docs/sozlesme/rezervasyon-on-siparis.md). Misafir yemeğini kendi rezervasyon
 * sayfasından seçer. Fiyat ve tükenme oturduğu anda yeniden bakılır: seçim bir söz değil, hazırlıktır.
 */
import { randomUUID } from 'node:crypto';
import { ForbiddenException, HttpException, Injectable } from '@nestjs/common';
import { Prisma, type PosReservation } from '@prisma/client';
import { localClock } from '../../common/clock';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import type { CartLineDto } from '../delivery/delivery.dto';
import { json } from '../delivery/settings';
import type { StaffCtx } from '../pos-auth.service';
import { guestActor, quote, validateCart, type OrderMoment } from '../qr/cart';
import { menuToken } from '../qr/menu';
import { checkOrderRules, tableView } from '../qr/menu-rules';
import { priceSourceOf } from '../qr/price-source';
import { QrService } from '../qr/qr.service';
import type { ResolvedChild } from '../selection';
import { PosTicketsService } from '../tickets.service';
import type { BranchScope } from './holds';

export interface PreorderItem { name: string; quantity: number; /** Tartılan ürün: miktar kilogramdır. */ kg?: true; detail?: string; note?: string }
interface Saved { lines: CartLineDto[]; items: PreorderItem[]; /** Oturunca eklenemeyen ürünlerin adları. */ missing?: string[] }

const savedOf = (r: Pick<PosReservation, 'preorder'>) => r.preorder as unknown as Saved | null;
export const preorderItems = (r: Pick<PosReservation, 'preorder'>): PreorderItem[] => savedOf(r)?.items ?? [];
/** Personelin gördüğü: seçilenler ve oturttuktan sonra eklenemeyenler. */
export function preorderView(r: Pick<PosReservation, 'preorder'>): { items: PreorderItem[]; missing?: string[] } | null {
  const s = savedOf(r);
  return s && { items: s.items, ...(s.missing ? { missing: s.missing } : {}) };
}
const closed = () => new ForbiddenException({ statusCode: 403, code: 'RESERVATION_PREORDER_CLOSED', message: tmsg('Yemek önceden seçilemiyor. Siparişinizi masada verirsiniz.') });
const pickedNames = (list: ResolvedChild[]): string[] => list.flatMap((c) => [c.unitQuantity > 1 ? `${c.unitQuantity} × ${c.name}` : c.name, ...pickedNames(c.children)]);

@Injectable()
export class PreorderService {
  constructor(private readonly qr: QrService, private readonly tickets: PosTicketsService) {}

  /** Menü yayında mı; değilse misafire sorulmaz. */
  async ready(tx: Tx, s: Pick<BranchScope, 'accountId' | 'branchId'>): Promise<boolean> {
    return !!await this.context(tx, s);
  }
  private async context(tx: Tx, s: Pick<BranchScope, 'accountId' | 'branchId'>) {
    try {
      return await this.qr.context(tx, { accountId: s.accountId, branchId: s.branchId, tableId: null });
    } catch (e) {
      if (e instanceof ForbiddenException) return null;
      throw e;
    }
  }
  /** Sırada bekleyen misafir hemen oturacaktır; rezervasyonu olan kendi saatinde. */
  private moment(s: BranchScope, r: Pick<PosReservation, 'startsAt'>): OrderMoment {
    const now = new Date(), at = r.startsAt > now ? r.startsAt : now;
    return { at, stock: localClock(at, s.timezone).day === localClock(now, s.timezone).day };
  }

  async menu(s: BranchScope, r: PosReservation) {
    const menu = await this.qr.menu(menuToken({ accountId: s.accountId, branchId: s.branchId, tableId: null }), undefined, null, false, undefined, this.moment(s, r));
    if (!('items' in menu) || !('style' in menu)) throw closed();
    const { busy: _busy, loyalty: _loyalty, banners: _banners, ...rest } = menu as typeof menu & { busy?: unknown; loyalty?: unknown; banners?: unknown };
    return {
      // Sayfa yalnız seçtirir: çağrı, hesap, konum ve ad sorusu yoktur.
      menu: { ...rest, open: true, minimum: 0, wifiNetworks: [], style: { ...menu.style, orders: true, direct: true, calls: false, gps: false, showBill: false, requireName: false, validateProductRequest: false } },
      lines: savedOf(r)?.lines ?? [],
    };
  }

  private async check(tx: Tx, s: BranchScope, r: PosReservation, lines: CartLineDto[]) {
    const c = await this.context(tx, s);
    if (!c) throw closed();
    const ctx = guestActor({ accountId: s.accountId, branchId: s.branchId, businessId: s.businessId, branchName: c.branch.name, businessName: c.branch.business.name,
      currency: c.branch.business.currency, timezone: c.timezone, terminalId: '', terminalName: 'Rezervasyon' }, false);
    const moment = this.moment(s, r);
    await checkOrderRules(tx, { businessId: s.businessId, timezone: c.timezone }, c.qr, lines, null, 'QR', moment.at);
    return { qr: c.qr, ctx, moment, cart: await validateCart(tx, ctx, c.qr, lines, 'QR', undefined, null, moment) };
  }
  async quote(tx: Tx, s: BranchScope, r: PosReservation, lines: CartLineDto[]) {
    const { qr, ctx, moment, cart } = await this.check(tx, s, r, lines);
    return qr.showRequestPrice ? quote(tx, ctx, cart, undefined, null, 'DINE_IN', false, moment.at) : { total: null };
  }
  /** Boş liste seçimi siler. Rezervasyon satırı çağıranın işleminde kilitlidir. */
  async save(tx: Tx, s: BranchScope, r: PosReservation, lines: CartLineDto[]): Promise<void> {
    const cart = lines.length ? (await this.check(tx, s, r, lines)).cart : [];
    const weighed = new Set((await tx.posMenuItem.findMany({ where: { businessId: s.businessId, id: { in: lines.map((l) => l.menuItemId) }, saleUnit: 'KG' }, select: { id: true } })).map((x) => x.id));
    const items = cart.map(({ resolved }, i): PreorderItem => {
      const detail = pickedNames(resolved.children).join(', '), note = lines[i].note?.trim();
      return { name: resolved.name, quantity: lines[i].quantity, ...(weighed.has(lines[i].menuItemId) ? { kg: true as const } : {}), ...(detail ? { detail } : {}), ...(note ? { note } : {}) };
    });
    await this.write(tx, r.id, lines.length ? { lines, items } : null);
  }
  private async write(tx: Tx, id: string, value: Saved | null) {
    await tx.posReservation.update({ where: { id }, data: { preorder: value ? json(value) : Prisma.DbNull } });
  }

  /**
   * Oturan misafirin seçtikleri adisyona gönderilmemiş yazılır; personel bakıp mutfağa gönderir.
   * Artık verilemeyen ürün oturtmayı durdurmaz, adı `missing` ile döner.
   */
  async place(tx: Tx, ctx: StaffCtx, r: PosReservation, ticket: { id: string; tableId: string | null }): Promise<number | null> {
    const saved = savedOf(r);
    if (!saved?.lines.length) return null;
    const c = await this.context(tx, ctx);
    const table = ticket.tableId ? await tx.posTable.findFirst({ where: { id: ticket.tableId, branchId: ctx.branchId }, select: { id: true, areaId: true } }) : null;
    const kept: CartLineDto[] = [], missing: string[] = [];
    const nameOf = (l: CartLineDto) => saved.items[saved.lines.indexOf(l)].name;
    if (c) {
      // Erken oturan misafirin yemeği kendi rezervasyon saatinde satılıyorsa da kabul edilir: "19.00'da başlayan menü".
      const now = new Date(), times = r.startsAt > now ? [now, r.startsAt] : [now];
      const fits = async (line: CartLineDto) => {
        for (const at of times) {
          try {
            await checkOrderRules(tx, ctx, c.qr, [line], await tableView(tx, ctx, table, at, ctx.timezone), 'QR', at);
            await validateCart(tx, ctx, c.qr, [line], 'QR', undefined, ticket.tableId, { at, stock: true });
            return true;
          } catch (e) {
            if (!(e instanceof HttpException && e.getStatus() === 400)) throw e;
          }
        }
        return false;
      };
      for (const line of saved.lines) {
        if (await fits(line)) kept.push(line);
        else missing.push(nameOf(line));
      }
    } else missing.push(...saved.items.map((x) => x.name));
    let version: number | null = null;
    const write = async (lines: CartLineDto[]) => {
      await tx.$executeRaw`SAVEPOINT on_siparis`;
      try {
        version = (await this.tickets.orderLines(tx, ctx, 'DINE_IN', 'DINE_IN', lines, null, ticket.id, { addedBy: randomUUID(), draft: true, priceChannel: priceSourceOf({ qr: c!.qr }, 'QR') })).version;
        await tx.$executeRaw`RELEASE SAVEPOINT on_siparis`;
        return true;
      } catch (e) {
        // Kasanın başka bir kuralı ürünü geri çevirdi: misafir yine oturur, ürünü personel girer.
        if (!(e instanceof HttpException)) throw e;
        await tx.$executeRaw`ROLLBACK TO SAVEPOINT on_siparis`;
        return false;
      }
    };
    // Günlük sınırı dolan tek ürün bütün seçimi düşürmesin: toplu yazılamazsa tek tek denenir.
    if (kept.length && !(await write(kept))) for (const line of kept) if (kept.length === 1 || !(await write([line]))) missing.push(nameOf(line));
    await this.write(tx, r.id, { ...saved, missing: [...new Set(missing)] });
    return version;
  }
}
