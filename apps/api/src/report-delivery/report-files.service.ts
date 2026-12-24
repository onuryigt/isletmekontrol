/**
 * Arka planda hazırlanan rapor dosyaları (rapor3).
 *
 * Büyük dışa aktarma istek anında beklenmez: kayıt "bekliyor" olarak açılır,
 * aynı sunucu hemen işe koyulur; sunucu yeniden başlarsa zamanlayıcı kalan
 * işleri alır. Dosya, isteyen kişinin O ANKİ yetkisiyle üretilir (izni
 * kaldırılmışsa dosya hata ile biter). Dosyayı yalnız isteyen kişi ve hesap
 * sahibi görür, indirir ve siler. Hazır dosya 7 gün sonra kendiliğinden silinir.
 *
 * Bir sunucu dosyaları sırayla hazırlar; uzun raporlar aynı anda en çok bir
 * veritabanı bağlantısı tutar. Sonucu yalnız durumu değiştiren deneme yazar:
 * kayıt, içerik ve isteyen kişiye giden bildirim aynı işlemdedir, bu yüzden
 * dosya başına tek bildirim oluşur. İndirirken kişinin dosyadaki bütün
 * şubelere (maliyet yazıyorsa maliyete de) hâlâ erişip erişmediği yeniden denetlenir.
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type ReportFile } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { Access } from '../access/access';
import { AccessService } from '../access/access.service';
import { audit } from '../audit/audit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { t, translateText } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { NotificationsService } from '../notifications/notifications.service';
import { DepthQueryDto, REPORT_FORMATS, type ReportFormat } from '../sales/dto';
import { EXTRA_PERMISSION } from '../sales/network-reports';
import { costReport, SalesDepthService, type ExportScope } from '../sales/sales-depth.service';
import { COST_READERS, seesCost } from '../stock/cost-access';
import { CreateReportFileDto, ReportFileListQueryDto } from './report-delivery.dto';
import { ReportFileStorage } from './report-file-storage';

/** Hazır dosya kaç gün saklanır. */
export const REPORT_FILE_TTL_DAYS = 7;
/** Bir kişinin aynı anda sırada bekleyebilecek dosya sayısı. */
export const MAX_PENDING_PER_USER = 3;
/** "Hazırlanıyor" durumunda bu kadar kalan iş takılmış sayılır ve yeniden sıraya alınır. */
const STALE_MS = 5 * 60_000;
/** Raporun hesaplanması en çok bu kadar sürer; takılmış sayma süresinden kısa olmalı. */
const EXPORT_TIMEOUT_MS = 60_000;
/** Sonucu yazan işlem (içeriğin diske yazılması dahil). */
const FINISH_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 3;
const DAY_MS = 86_400_000;

type FileView = ReturnType<typeof view>;

function view(f: ReportFile) {
  return {
    id: f.id,
    kind: f.kind,
    slug: f.reportSlug,
    title: f.title,
    format: f.format,
    params: f.params as Record<string, string>,
    status: f.status,
    fileName: f.fileName,
    sizeBytes: f.sizeBytes,
    rowCount: f.rowCount,
    error: f.error,
    createdById: f.createdById,
    createdByName: f.createdByName,
    createdAt: f.createdAt.toISOString(),
    finishedAt: f.finishedAt?.toISOString() ?? null,
    expiresAt: f.expiresAt.toISOString(),
  };
}

/** Hazırlanan içerik ya da başarısızlığın nedeni. */
type Outcome = { fileName: string; mime: string; body: Buffer; rowCount: number | null; scope: ExportScope } | { error: string };

/** Kayıtlı kapsam; eski ya da okunamayan kayıtta null (kapsam bilinmiyor). */
function storedScope(raw: Prisma.JsonValue | null): ExportScope | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { branchIds, permission, cost } = raw;
  if (!Array.isArray(branchIds) || !branchIds.every((x): x is string => typeof x === 'string')) return null;
  if (permission !== null && typeof permission !== 'string') return null;
  if (typeof cost !== 'boolean') return null;
  return { branchIds, permission, cost };
}

@Injectable()
export class ReportFilesService {
  private readonly logger = new Logger('ReportFiles');
  /** Testler bunu kapatıp işi elle yürütebilir. */
  autoStart = true;
  /** Bu sunucunun hazırlama sırası: her dosya öncekinin bitmesini bekler. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly db: PrismaService,
    private readonly accessService: AccessService,
    private readonly depth: SalesDepthService,
    private readonly storage: ReportFileStorage,
    private readonly notifications: NotificationsService,
  ) {}

  /** Kişinin dosya hazırlatabileceği raporlar (gizli alt raporlar ve ek izni olmayanlar hariç). */
  async catalog(access: Access) {
    const entries = await this.depth.catalog(access);
    return entries
      .filter((e) => !('hidden' in e && e.hidden))
      .filter((e) => {
        const extra = EXTRA_PERMISSION[e.slug];
        return !extra || access.has(extra);
      })
      .map((e) => ({ slug: e.slug, title: e.title, group: e.group, exportFormats: REPORT_FORMATS }));
  }

  private mine(access: Access): Prisma.ReportFileWhereInput {
    return access.isOwner ? {} : { createdById: access.userId };
  }

  async create(access: Access, dto: CreateReportFileDto) {
    const entry = await this.depth.available(access, dto.slug);
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(dto.params ?? {})) {
      if (k === 'format' || k === 'limit' || k === 'offset') continue;
      if (typeof v !== 'string' || v.length > 6000) throw new BadRequestException(tmsg('Süzgeç değeri geçersiz: {k}', { k }));
      params[k] = v;
    }
    const q = plainToInstance(DepthQueryDto, params);
    const errors = await validate(q, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length) {
      const first = errors[0];
      const msg = first.constraints ? Object.values(first.constraints)[0] : tmsg('Süzgeç geçersiz: {property}', { property: first.property });
      throw new BadRequestException(msg.includes('should not exist') ? tmsg('Bilinmeyen süzgeç: {property}', { property: first.property }) : msg);
    }
    await this.depth.checkFilters(access, entry.slug, q);
    const now = new Date();
    const row = await this.db.run(access, async (tx) => {
      const pending = await tx.reportFile.count({ where: { createdById: access.userId, status: { in: ['PENDING', 'RUNNING'] } } });
      if (pending >= MAX_PENDING_PER_USER) {
        throw new ConflictException(tmsg('Sırada en çok {max} dosyanız olabilir. Önceki dosyalar hazır olunca yeniden deneyin.', { max: MAX_PENDING_PER_USER }));
      }
      const me = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
      const created = await tx.reportFile.create({
        data: {
          accountId: access.accountId,
          createdById: access.userId,
          createdByName: me?.fullName ?? 'Kullanıcı',
          kind: 'sales-depth',
          reportSlug: entry.slug,
          title: entry.title,
          format: dto.format,
          params,
          expiresAt: new Date(now.getTime() + REPORT_FILE_TTL_DAYS * DAY_MS),
        },
      });
      await audit(tx, access, { action: 'report.file_requested', entityType: 'REPORT_FILE', entityId: created.id, meta: { slug: entry.slug, format: dto.format } });
      return created;
    });
    if (this.autoStart) void this.db.trackBackground(this.process(access.accountId, row.id).catch(() => undefined));
    return view(row);
  }

  async list(access: Access, q: ReportFileListQueryDto) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.reportFile.findMany({
        where: {
          ...this.mine(access),
          ...(q.slug ? { reportSlug: q.slug } : {}),
          ...(q.status ? { status: q.status } : {}),
          ...(q.format ? { format: q.format } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
      const all = await tx.reportFile.groupBy({ by: ['status'], where: this.mine(access), _count: { _all: true }, _sum: { sizeBytes: true } });
      const counts = Object.fromEntries(all.map((g) => [g.status, g._count._all])) as Record<string, number>;
      const totalBytes = all.reduce((a, g) => a + (g._sum.sizeBytes ?? 0), 0);
      return { items: rows.map(view), counts, totalBytes, ttlDays: REPORT_FILE_TTL_DAYS };
    });
  }

  async get(access: Access, id: string): Promise<FileView> {
    return this.db.run(access, async (tx) => {
      const row = await tx.reportFile.findFirst({ where: { id, ...this.mine(access) } });
      if (!row) throw new NotFoundException('Dosya bulunamadı.');
      return view(row);
    });
  }

  async download(access: Access, id: string) {
    const row = await this.db.run(access, async (tx) => {
      const r = await tx.reportFile.findFirst({ where: { id, ...this.mine(access) } });
      if (!r) throw new NotFoundException('Dosya bulunamadı.');
      if (r.status !== 'READY' || !r.fileName) throw new ConflictException('Dosya henüz hazır değil.');
      if (!(await this.stillAllowed(tx, access, r))) {
        throw new ForbiddenException({ statusCode: 403, code: 'REPORT_ACCESS_CHANGED', message: 'Bu dosya artık erişiminiz olmayan bilgiler içeriyor. Raporu yeniden hazırlayın.' });
      }
      await audit(tx, access, { action: 'report.file_downloaded', entityType: 'REPORT_FILE', entityId: r.id, meta: { slug: r.reportSlug, format: r.format } });
      await tx.notification.updateMany({ where: { membershipId: access.membershipId, entityType: 'REPORT_FILE', entityId: r.id, readAt: null }, data: { readAt: new Date() } });
      return r;
    });
    let body: Buffer;
    try {
      body = await this.storage.read(access.accountId, row.id);
    } catch {
      throw new NotFoundException('Dosyanın içeriği bulunamadı; yeniden hazırlayın.');
    }
    return { fileName: row.fileName!, mime: row.mime ?? 'application/octet-stream', body };
  }

  /** Dosyadaki her şubeye (raporun ek iznine, maliyet yazıyorsa maliyete) bugün de erişiyor mu? Hesap sahibi her zaman erişir. */
  private async stillAllowed(tx: Tx, access: Access, file: ReportFile): Promise<boolean> {
    if (access.isOwner) return true;
    const scope = storedScope(file.accessScope);
    // Dosya hazırlandıktan sonra rapora ek izin konmuş olabilir: bugünün izni de aranır.
    const extras = [...new Set([scope?.permission, EXTRA_PERMISSION[file.reportSlug]].filter((p) => p !== null && p !== undefined))];
    // Kapsamı bilinmeyen eski dosya yalnız satışı ve raporun ek iznini bütün hesapta görene açılır.
    if (!scope) {
      const everywhere = (p: string) => access.scopeOf(p) === 'ACCOUNT';
      const cost = costReport(file.reportSlug, (file.params as Record<string, unknown> | null)?.cost);
      return ['SALES_VIEW', ...extras].every(everywhere) && (!cost || COST_READERS.some(everywhere));
    }
    const branches = await tx.branch.findMany({ where: { id: { in: scope.branchIds } }, select: { id: true, businessId: true } });
    const byId = new Map(branches.map((b) => [b.id, b]));
    if (scope.cost && !seesCost(access, branches)) return false;
    return scope.branchIds.every((id) => {
      const branch = byId.get(id);
      return !!branch && access.coversBranch('SALES_VIEW', branch) && extras.every((p) => access.coversBranch(p, branch));
    });
  }

  async remove(access: Access, id: string) {
    await this.db.run(access, async (tx) => {
      const r = await tx.reportFile.findFirst({ where: { id, ...this.mine(access) }, select: { id: true, reportSlug: true, status: true } });
      if (!r) throw new NotFoundException('Dosya bulunamadı.');
      await tx.reportFile.delete({ where: { id: r.id } });
      await audit(tx, access, { action: 'report.file_deleted', entityType: 'REPORT_FILE', entityId: r.id, meta: { slug: r.reportSlug, status: r.status } });
    });
    await this.storage.remove(access.accountId, id).catch(() => undefined);
  }

  /**
   * Tek dosyayı, bu sunucunun sırası gelince hazırlar. Başka bir sunucu almışsa
   * hiçbir şey yapmaz (aynı dosya sıraya iki kez girebilir). Dönen: dosya hazırlandı mı.
   */
  process(accountId: string, id: string): Promise<boolean> {
    const work = this.queue.then(() => this.prepare(accountId, id));
    this.queue = work.catch(() => undefined);
    return work;
  }

  private async prepare(accountId: string, id: string): Promise<boolean> {
    // Kapanan sunucu yeni iş almaz; dosya beklemede kalır ve sonra alınır.
    if (this.db.closing) return false;
    const claimed = await this.db.run({ accountId }, async (tx) => {
      const n = await tx.reportFile.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'RUNNING', startedAt: new Date(), attempts: { increment: 1 } } });
      return n.count ? tx.reportFile.findFirst({ where: { id } }) : null;
    });
    if (!claimed) return false;
    try {
      const loaded = await this.accessService.load(claimed.createdById, accountId);
      if (!loaded.ok) return await this.fail(claimed, 'Dosyayı isteyen kişi artık bu hesabın üyesi değil.');
      if (!loaded.access.has('SALES_VIEW')) return await this.fail(claimed, 'Dosyayı isteyen kişinin satış raporlarını görme izni kalmadı.');
      const q = plainToInstance(DepthQueryDto, claimed.params as Record<string, string>);
      const file = await this.depth.export(loaded.access, claimed.reportSlug, q, claimed.format as ReportFormat, 'tr', { timeoutMs: EXPORT_TIMEOUT_MS });
      return await this.finish(claimed, {
        fileName: file.filename,
        mime: file.mime,
        body: typeof file.body === 'string' ? Buffer.from(file.body, 'utf8') : file.body,
        rowCount: file.meta.rows,
        scope: file.scope,
      });
    } catch (e) {
      const expected = e instanceof HttpException;
      if (!expected) this.logger.error(`Rapor dosyası hazırlanamadı (${id}): ${(e as Error).message}`);
      // Kapanış işi yarıda kesti: hata sayılmaz, zamanlayıcı yeniden alır.
      if (!expected && this.db.closing) return false;
      return this.fail(claimed, expected ? e.message : tmsg('Dosya hazırlanamadı. Süzgeçleri daraltıp yeniden deneyin.'));
    }
  }

  /** Dosyayı başarısız bitirir. Bildirim yazılamıyorsa kayıt bildirimsiz kapanır; dosya askıda kalmaz. */
  private async fail(claimed: ReportFile, error: string): Promise<false> {
    try {
      await this.finish(claimed, { error });
    } catch (e) {
      this.logger.error(`Rapor dosyasının sonucu yazılamadı (${claimed.id}): ${(e as Error).message}`);
      if (this.db.closing) return false;
      await this.db
        .run({ accountId: claimed.accountId }, async (tx) => {
          await tx.reportFile.updateMany({ where: { id: claimed.id, status: 'RUNNING', attempts: claimed.attempts }, data: { status: 'FAILED', error: error.slice(0, 300), finishedAt: new Date() } });
          const owner = await tx.membership.findFirst({ where: { accountId: claimed.accountId, userId: claimed.createdById, status: 'ACTIVE' }, select: { id: true } });
          this.notifications.signal('REPORTS', [owner?.id]);
        })
        .catch((err: Error) => this.logger.error(`Rapor dosyası kapatılamadı (${claimed.id}): ${err.message}`));
    }
    return false;
  }

  /**
   * Sonucu yazar: durum, içerik ve bildirim tek işlemdedir. Kayıt bu arada
   * silindiyse ya da başka bir deneme aldıysa hiçbir şey yazmaz ve göndermez.
   * Dönen: dosya bu denemeyle hazır oldu mu.
   */
  private async finish(claimed: ReportFile, result: Outcome): Promise<boolean> {
    const { id, accountId } = claimed;
    const loaded = await this.accessService.load(claimed.createdById, accountId);
    const recipient = loaded.ok && loaded.access.has('SALES_VIEW') ? loaded.access.membershipId : null;
    const ready = !('error' in result);
    return this.db.run(
      { accountId },
      async (tx) => {
        const won = await tx.reportFile.updateMany({
          where: { id, status: 'RUNNING', attempts: claimed.attempts },
          data: ready
            ? { status: 'READY', fileName: result.fileName, mime: result.mime, sizeBytes: result.body.length, rowCount: result.rowCount, accessScope: { ...result.scope }, error: null, finishedAt: new Date() }
            : { status: 'FAILED', error: result.error.slice(0, 300), finishedAt: new Date() },
        });
        if (!won.count) return false;
        // Satır kilitliyken yazılır: silme ya da başka bir deneme araya giremez.
        if (ready) await this.storage.write(accountId, id, result.body);
        else await this.storage.remove(accountId, id).catch(() => undefined);
        if (recipient) {
          const rapor = claimed.title;
          await this.notifications.notifyLocalized(tx, accountId, {
            kind: ready ? 'REPORT_FILE_READY' : 'REPORT_FILE_FAILED',
            title: (lang) =>
              ready
                ? t(lang, 'Rapor dosyanız hazır: {rapor}', { rapor: translateText(lang, rapor) })
                : t(lang, 'Rapor dosyası hazırlanamadı: {rapor}', { rapor: translateText(lang, rapor) }),
            body: (lang) => (ready ? t(lang, '{bicim} dosyasını açıp indirebilirsiniz.', { bicim: claimed.format === 'xlsx' ? 'Excel' : claimed.format.toUpperCase() }) : translateText(lang, result.error)),
            entityType: 'REPORT_FILE',
            entityId: id,
            link: `/panel/raporlar/dosyalar?dosya=${id}&hesap=${accountId}`,
            recipients: [recipient],
          });
        }
        return ready;
      },
      { timeoutMs: FINISH_TIMEOUT_MS },
    );
  }

  /** Zamanlayıcı: takılanları yeniden sıraya alır, bekleyenleri hazırlar, süresi dolanları siler. */
  async runAccount(accountId: string, now = new Date()): Promise<{ ready: number; expired: number }> {
    const { pending, expired, timedOut } = await this.db.run({ accountId }, async (tx) => {
      const staleBefore = new Date(now.getTime() - STALE_MS);
      await tx.reportFile.updateMany({ where: { status: 'RUNNING', startedAt: { lt: staleBefore }, attempts: { lt: MAX_ATTEMPTS } }, data: { status: 'PENDING' } });
      const old = await tx.reportFile.findMany({ where: { expiresAt: { lte: now } }, select: { id: true } });
      if (old.length) await tx.reportFile.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
      const timedOut = await tx.reportFile.findMany({ where: { status: 'RUNNING', startedAt: { lt: staleBefore }, attempts: { gte: MAX_ATTEMPTS } } });
      const waiting = await tx.reportFile.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 10, select: { id: true } });
      return { pending: waiting.map((w) => w.id), expired: old.map((o) => o.id), timedOut };
    });
    for (const id of expired) await this.storage.remove(accountId, id).catch(() => undefined);
    // Son denemesi de yarıda kalanlar; her biri kendi hatasını yutar.
    for (const file of timedOut) await this.fail(file, tmsg('Dosya hazırlanırken zaman aşımı oldu.'));
    let ready = 0;
    for (const id of pending) if (await this.process(accountId, id)) ready += 1;
    return { ready, expired: expired.length };
  }
}
