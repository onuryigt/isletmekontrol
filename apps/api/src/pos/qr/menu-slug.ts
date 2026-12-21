import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Tx } from '../../db/prisma.service';
import { appUrl } from '../../mail/mail';
import { tmsg } from '../../i18n/msg';

/** Eski adres bu süre boyunca yeni adrese yönlendirir. Sonra yalnız ayrılmış kalır. */
export const SLUG_REDIRECT_DAYS = 90;
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9]|-(?!-)){1,38}[a-z0-9]$/;
/** Uygulamanın kendi yollarıyla ve yanıltıcı adlarla çakışan adresler. */
export const RESERVED_SLUGS = new Set([
  'admin', 'api', 'app', 'assets', 'auth', 'destek', 'demo', 'giris', 'help', 'kayit', 'kurye', 'login', 'm', 'menu', 'menuler',
  'numarator', 'odeme', 'panel', 'pos', 'qr', 'resmi', 'sadakat', 'satis', 'static', 'support', 'test', 'www', 'yardim', 'yonetim',
]);

export function slugUrl(slug: string) { return appUrl() + '/menu/' + slug; }

/** Panelde öneri: Türkçe harfleri sadeleştirir. Sunucu yalnız kurala uyan adı kabul eder. */
export function suggestSlug(text: string) {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', i: 'i', ö: 'o', ş: 's', ü: 'u' };
  return text.toLocaleLowerCase('tr').replace(/[çğıiöşü]/g, c => map[c] ?? c).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
}

export function slugProblem(slug: string) {
  if (!SLUG_PATTERN.test(slug)) return tmsg('Adres 3–40 karakter olmalı; yalnız küçük harf, rakam ve tek tire kullanın. Tireyle başlayıp bitemez.');
  if (RESERVED_SLUGS.has(slug)) return tmsg('Bu adres sistem tarafından ayrılmış. Başka bir ad seçin.');
  return null;
}

type Target = { accountId: string; branchId: string; viewId: string | null };
type Resolved = { account_id: string; branch_id: string; view_id: string | null; retired_at: Date | null; current_slug: string | null };

/** Misafir: adres → hedef. Eski adres yeni adrese yönlendirir. */
export async function resolveSlug(tx: Tx, raw: string, now = new Date()): Promise<Target | { redirect: string }> {
  const slug = String(raw ?? '').toLowerCase();
  const notFound = () => new NotFoundException('Menü adresi bulunamadı.');
  if (!SLUG_PATTERN.test(slug)) throw notFound();
  const [row] = await tx.$queryRaw<Resolved[]>(Prisma.sql`SELECT account_id, branch_id, view_id, retired_at, current_slug FROM pos_qr_slug_resolve(${slug})`);
  if (!row) throw notFound();
  if (row.retired_at) {
    const fresh = now.getTime() - new Date(row.retired_at).getTime() < SLUG_REDIRECT_DAYS * 86400000;
    if (fresh && row.current_slug) return { redirect: row.current_slug };
    throw notFound();
  }
  return { accountId: row.account_id, branchId: row.branch_id, viewId: row.view_id };
}

/** Panel: şubenin etkin adresleri (ana adres ve görünüm adresleri) ve yönlendiren eski adresler. */
export async function branchSlugs(tx: Tx, s: { accountId: string; branchId: string }, now = new Date()) {
  const since = new Date(now.getTime() - SLUG_REDIRECT_DAYS * 86400000);
  const rows = await tx.posQrMenuSlug.findMany({
    where: { accountId: s.accountId, branchId: s.branchId, OR: [{ retiredAt: null }, { retiredAt: { gte: since } }] },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map(r => ({
    slug: r.slug, viewId: r.viewId, url: slugUrl(r.slug), active: !r.retiredAt,
    redirectUntil: r.retiredAt ? new Date(r.retiredAt.getTime() + SLUG_REDIRECT_DAYS * 86400000).toISOString() : null,
  }));
}

/**
 * Adres atar ya da kaldırır (`slug` null). Eski adres silinmez, yönlendirme için
 * emekliye ayrılır. Masa QR'larının imzalı bağlantıları bu adresten bağımsızdır.
 */
export async function setSlug(tx: Tx, s: { accountId: string; branchId: string }, viewId: string | null, raw: string | null) {
  const { accountId, branchId } = s;
  const slug = raw == null ? null : raw.trim();
  if (slug != null) {
    const problem = slugProblem(slug);
    if (problem) throw new BadRequestException(problem);
  }
  if (viewId && !await tx.posQrMenuView.findFirst({ where: { id: viewId, accountId, branchId, archivedAt: null }, select: { id: true } })) {
    throw new NotFoundException('Menü görünümü bulunamadı.');
  }
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-qr-slug:' + branchId},0))`;
  const current = await tx.posQrMenuSlug.findFirst({ where: { accountId, branchId, viewId, retiredAt: null } });
  if (current?.slug === slug) return { slug, previous: null as string | null };
  if (slug) {
    const [{ foreign }] = await tx.$queryRaw<{ foreign: boolean }[]>(Prisma.sql`SELECT pos_qr_slug_foreign(${slug}) AS foreign`);
    if (foreign) throw new ConflictException('Bu adres kullanılıyor. Başka bir ad seçin.');
    const own = await tx.posQrMenuSlug.findFirst({ where: { accountId, slug } });
    if (own && !own.retiredAt) throw new ConflictException('Bu adres hesabınızda başka bir menüde kullanılıyor.');
    // Hesabın kendi eski adresi yeniden kullanılabilir.
    if (own) await tx.posQrMenuSlug.delete({ where: { id: own.id } });
  }
  if (current) await tx.posQrMenuSlug.update({ where: { id: current.id }, data: { retiredAt: new Date() } });
  if (slug) await tx.posQrMenuSlug.create({ data: { accountId, branchId, viewId, slug } });
  return { slug, previous: current?.slug ?? null };
}
