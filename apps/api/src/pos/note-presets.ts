/**
 * Hazır notların kapsamı ve kullanım sırası (u-sadakat-qr 9).
 *
 * Kapsam: not yalnız seçilen ürünlerde ya da seçilen kategorilerde (alt
 * kategoriler dahil) çıkar; ikisi de boşsa her üründe. Kullanım: son 30
 * tamamlanmış günde satırlara yazılan notlarda geçme sayısı. Pencere bugünün
 * başında biter; böylece terminal paketi gün içinde her not kullanımında
 * değişmez (paket özeti gün boyu sabit kalır).
 */
import { BadRequestException } from '@nestjs/common';

import { Tx } from '../db/prisma.service';

export const NOTE_USAGE_DAYS = 30;
/** Satış ekranında öne alınan en çok kullanılan not sayısı; gerisi elle verilen sırada. */
export const NOTE_TOP = 5;
export const NOTE_SCOPE_MAX = 200;

const DAY = 86_400_000;

export interface NoteRow { id: string; text: string; sortOrder: number; itemIds: string[]; categoryIds: string[] }

/** Kullanım penceresi: [bugün − 30 gün, bugün) (UTC gün başı). */
export function usageWindow(now: Date) {
  const lt = new Date(Math.floor(now.getTime() / DAY) * DAY);
  return { gte: new Date(lt.getTime() - NOTE_USAGE_DAYS * DAY), lt };
}

/** Not kimliği → pencere içindeki satır notlarında geçme sayısı (büyük/küçük harf duyarsız). */
export async function noteUsage(tx: Tx, accountId: string, businessId: string, now = new Date()): Promise<Map<string, number>> {
  const { gte, lt } = usageWindow(now);
  const rows = await tx.$queryRaw<{ id: string; uses: number }[]>`
    SELECT p.id, count(l.id)::int AS uses
    FROM pos_note_presets p
    JOIN pos_ticket_lines l ON l.account_id = p.account_id AND l.created_at >= ${gte} AND l.created_at < ${lt}
      AND l.note IS NOT NULL AND strpos(lower(l.note), lower(p.text)) > 0
    JOIN pos_tickets t ON t.account_id = l.account_id AND t.id = l.ticket_id AND t.business_id = p.business_id
    WHERE p.account_id = ${accountId}::uuid AND p.business_id = ${businessId}::uuid AND p.archived_at IS NULL
    GROUP BY p.id`;
  return new Map(rows.map((r) => [r.id, r.uses]));
}

/**
 * Satış ekranı sırası: hiç kullanılmamış not öne çıkmaz; en çok kullanılan
 * ilk `NOTE_TOP` not kullanım sayısına göre başa, gerisi elle verilen sırada.
 */
export function rankNotes<T extends { id: string; sortOrder: number; text: string }>(rows: T[], usage: Map<string, number>, top = NOTE_TOP): T[] {
  const manual = [...rows].sort((a, b) => a.sortOrder - b.sortOrder || a.text.localeCompare(b.text, 'tr'));
  const lead = manual.filter((r) => (usage.get(r.id) ?? 0) > 0)
    .sort((a, b) => (usage.get(b.id) ?? 0) - (usage.get(a.id) ?? 0) || manual.indexOf(a) - manual.indexOf(b))
    .slice(0, top);
  const ids = new Set(lead.map((r) => r.id));
  return [...lead, ...manual.filter((r) => !ids.has(r.id))];
}

/** Terminal paketine giden biçim: kapsam yalnız doluysa yazılır. */
export function packageNote(n: NoteRow) {
  return { id: n.id, text: n.text, ...(n.itemIds.length ? { itemIds: n.itemIds } : {}), ...(n.categoryIds.length ? { categoryIds: n.categoryIds } : {}) };
}

/** Kapsamdaki ürün ve kategoriler bu işletmenin arşivlenmemiş kayıtları olmalı. */
export async function checkNoteScope(tx: Tx, businessId: string, itemIds: string[], categoryIds: string[]) {
  const items = [...new Set(itemIds)];
  const cats = [...new Set(categoryIds)];
  if (items.length !== itemIds.length || cats.length !== categoryIds.length) throw new BadRequestException({ statusCode: 400, code: 'POS_OPTIONS_INVALID', message: 'Kapsamda aynı kayıt iki kez seçilmiş.' });
  if (items.length && await tx.posMenuItem.count({ where: { businessId, archivedAt: null, id: { in: items } } }) !== items.length) {
    throw new BadRequestException({ statusCode: 400, code: 'POS_OPTIONS_INVALID', message: 'Not kapsamındaki ürün bu işletmede bulunamadı.' });
  }
  if (cats.length && await tx.posMenuCategory.count({ where: { businessId, archivedAt: null, id: { in: cats } } }) !== cats.length) {
    throw new BadRequestException({ statusCode: 400, code: 'POS_OPTIONS_INVALID', message: 'Not kapsamındaki kategori bu işletmede bulunamadı.' });
  }
}
