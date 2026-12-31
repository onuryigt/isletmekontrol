/**
 * Karta ilk bakiye yüklemesinde verilen hediye: programda seçilen ürünün puansız teslim kodu.
 * Kod, müşteri uygulamasındaki öteki hediye kodları gibi görünür ve kasada öyle kullanılır.
 */
import { randomInt } from 'node:crypto';

import type { Tx } from '../db/prisma.service';
import { lockMembers } from '../mobile-app/mobile-repeat';
import { isModuleEnabled } from '../modules/module-state';

const DAY = 86_400_000;

export interface LoadGift { name: string; code: string; expiresAt: Date }
interface Card { id: string; businessId: string; number: string; phone: string | null }

/** Kartın üyesi: kart koduyla açılan kartta o üye, yoksa kartın telefonundaki en eski üye. */
async function ownerOf(tx: Tx, c: Card) {
  const live = { businessId: c.businessId, deletedAt: null };
  return (await tx.loyaltyMember.findFirst({ where: { ...live, code: c.number } }))
    ?? (c.phone ? await tx.loyaltyMember.findFirst({ where: { ...live, archivedAt: null, phone: c.phone }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }) : null);
}

/** Yükleme yazıldıktan sonra, kart kilitliyken çağrılır. Hediye yoksa ya da bittiyse yükleme yine geçer. */
export async function giveFirstLoadGift(tx: Tx, card: Card, loadId: string, amount: number): Promise<LoadGift | null> {
  const p = await tx.loyaltyProgram.findUnique({ where: { businessId: card.businessId } });
  if (!p?.active || p.type === 'DISCOUNT' || !p.firstLoadGiftProductId || amount < p.firstLoadMinAmount || !(await isModuleEnabled(tx, 'LOYALTY'))) return null;
  const found = await ownerOf(tx, card);
  if (!found) return null;
  // Üyenin iki kartına aynı anda yükleme: ikincisi birincinin yüklemesini görür.
  await lockMembers(tx, found.id);
  const m = await tx.loyaltyMember.findUniqueOrThrow({ where: { id: found.id } });
  if (m.deletedAt || m.archivedAt || m.frozenAt) return null;
  const loads = await tx.posGiftCardEntry.findMany({
    where: { kind: 'LOAD', id: { not: loadId }, businessId: m.businessId, card: { OR: [{ id: card.id }, { number: m.code }, ...(m.phone ? [{ phone: m.phone }] : [])] } },
    select: { id: true },
  });
  if (loads.length !== await tx.posGiftCardEntry.count({ where: { reversesId: { in: loads.map((l) => l.id) } } })) return null;
  // Geri alınan yüklemenin hediyesi kullanıldıysa hak bitmiştir.
  if (await tx.mobileGiftRedemption.count({ where: { memberId: m.id, loadId: { not: null }, status: { in: ['ISSUED', 'REDEEMED'] } } })) return null;
  const g = await tx.mobileGiftProduct.findFirst({ where: { id: p.firstLoadGiftProductId, businessId: m.businessId, active: true } });
  if (!g || (g.stock !== null && !(await tx.mobileGiftProduct.updateMany({ where: { id: g.id, stock: { gt: 0 } }, data: { stock: { decrement: 1 } } })).count)) return null;
  let code: string;
  do code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  while (await tx.mobileGiftRedemption.findFirst({ where: { businessId: m.businessId, code, status: 'ISSUED' }, select: { id: true } }));
  const r = await tx.mobileGiftRedemption.create({ data: { accountId: m.accountId, businessId: m.businessId, productId: g.id, memberId: m.id, productName: g.name, points: 0, code, loadId, expiresAt: new Date(Date.now() + g.validDays * DAY) } });
  return { name: r.productName, code: r.code, expiresAt: r.expiresAt };
}

/** Yüklemenin henüz kullanılmamış hediyesi. */
export async function firstLoadGiftOf(tx: Tx, loadId: string): Promise<LoadGift | null> {
  const r = await tx.mobileGiftRedemption.findUnique({ where: { loadId } });
  return r?.status === 'ISSUED' ? { name: r.productName, code: r.code, expiresAt: r.expiresAt } : null;
}

/** Yükleme geri alındı: kullanılmamış kod düşer, stok döner. Kullanılmış hediyeye dokunulmaz. */
export async function takeBackFirstLoadGift(tx: Tx, loadId: string, by: string): Promise<string | null> {
  const r = await tx.mobileGiftRedemption.findUnique({ where: { loadId } });
  if (!r) return null;
  await lockMembers(tx, r.memberId);
  const closed = await tx.mobileGiftRedemption.updateMany({ where: { id: r.id, status: 'ISSUED' }, data: { status: 'CANCELLED', closedAt: new Date(), closedByName: by } });
  if (!closed.count) return null;
  await tx.mobileGiftProduct.updateMany({ where: { id: r.productId, stock: { not: null } }, data: { stock: { increment: 1 } } });
  return r.productName;
}
