/**
 * Arka planda hazırlanan rapor dosyaları (rapor3).
 *
 * Büyük dışa aktarma istek anında beklenmez: kayıt "bekliyor" olarak açılır,
 * aynı sunucu hemen işe koyulur; sunucu yeniden başlarsa zamanlayıcı kalan
 * işleri alır. Dosya, isteyen kişinin O ANKİ yetkisiyle üretilir (izni
 * kaldırılmışsa dosya hata ile biter). Dosyayı yalnız isteyen kişi ve hesap
 * sahibi görür, indirir ve siler. Hazır dosya 7 gün sonra kendiliğinden silinir.
 */
import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type ReportFile } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { Access } from '../access/access';
import { AccessService } from '../access/access.service';
import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { DepthQueryDto, REPORT_FORMATS, type ReportFormat } from '../sales/dto';
import { DEPTH_CATALOG, SalesDepthService } from '../sales/sales-depth.service';
import { CreateReportFileDto, ReportFileListQueryDto } from './report-delivery.dto';
import { ReportFileStorage } from './report-file-storage';
import { tmsg } from '../i18n/msg';

/** Hazır dosya kaç gün saklanır. */
export const REPORT_FILE_TTL_DAYS = 7;
/** Bir kişinin aynı anda sırada bekleyebilecek dosya sayısı. */
export const MAX_PENDING_PER_USER = 3;
/** "Hazırlanıyor" durumunda bu kadar kalan iş takılmış sayılır ve yeniden sıraya alınır. */
const STALE_MS = 15 * 60_000;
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

@Injectable()
export class ReportFilesService {
  private readonly logger = new Logger('ReportFiles');
  /** Testler bunu kapatıp işi elle yürütebilir. */
  autoStart = true;

  constructor(
    private readonly db: PrismaService,
    private readonly accessService: AccessService,
    private readonly depth: SalesDepthService,
    private readonly storage: ReportFileStorage,
  ) {}

  /** Dosya hazırlanabilecek raporlar: bütün derin satış raporları (gizli alt raporlar hariç). */
  catalog() {
    return DEPTH_CATALOG.filter((e) => !e.hidden).map((e) => ({ slug: e.slug, title: e.title, group: e.group, exportFormats: REPORT_FORMATS }));
  }

  private mine(access: Access): Prisma.ReportFileWhereInput {
    return access.isOwner ? {} : { createdById: access.userId };
  }

  async create(access: Access, dto: CreateReportFileDto) {
    const entry = DEPTH_CATALOG.find((e) => e.slug === dto.slug);
    if (!entry) throw new NotFoundException('Rapor bulunamadı.');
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
    if (this.autoStart) setImmediate(() => void this.process(access.accountId, row.id).catch(() => undefined));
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
      await audit(tx, access, { action: 'report.file_downloaded', entityType: 'REPORT_FILE', entityId: r.id, meta: { slug: r.reportSlug, format: r.format } });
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

  async remove(access: Access, id: string) {
    await this.db.run(access, async (tx) => {
      const r = await tx.reportFile.findFirst({ where: { id, ...this.mine(access) }, select: { id: true, reportSlug: true, status: true } });
      if (!r) throw new NotFoundException('Dosya bulunamadı.');
      await tx.reportFile.delete({ where: { id: r.id } });
      await audit(tx, access, { action: 'report.file_deleted', entityType: 'REPORT_FILE', entityId: r.id, meta: { slug: r.reportSlug, status: r.status } });
    });
    await this.storage.remove(access.accountId, id).catch(() => undefined);
  }

  /** Tek dosyayı hazırlar. Başka bir sunucu almışsa hiçbir şey yapmaz. Dönen: dosya hazırlandı mı. */
  async process(accountId: string, id: string): Promise<boolean> {
    const claimed = await this.db.run({ accountId }, async (tx) => {
      const n = await tx.reportFile.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'RUNNING', startedAt: new Date(), attempts: { increment: 1 } } });
      return n.count ? tx.reportFile.findFirst({ where: { id } }) : null;
    });
    if (!claimed) return false;
    const fail = (error: string) =>
      this.db.run({ accountId }, (tx) => tx.reportFile.updateMany({ where: { id, status: 'RUNNING' }, data: { status: 'FAILED', error: error.slice(0, 300), finishedAt: new Date() } }));
    try {
      const loaded = await this.accessService.load(claimed.createdById, accountId);
      if (!loaded.ok) return (await fail('Dosyayı isteyen kişi artık bu hesabın üyesi değil.'), false);
      if (!loaded.access.has('SALES_VIEW')) return (await fail('Dosyayı isteyen kişinin satış raporlarını görme izni kalmadı.'), false);
      const q = plainToInstance(DepthQueryDto, claimed.params as Record<string, string>);
      const file = await this.depth.export(loaded.access, claimed.reportSlug, q, claimed.format as ReportFormat);
      const size = await this.storage.write(accountId, id, file.body);
      const rows = typeof file.meta?.rows === 'number' ? file.meta.rows : null;
      await this.db.run({ accountId }, (tx) =>
        tx.reportFile.updateMany({ where: { id, status: 'RUNNING' }, data: { status: 'READY', fileName: file.filename, mime: file.mime, sizeBytes: size, rowCount: rows, error: null, finishedAt: new Date() } }),
      );
      return true;
    } catch (e) {
      const msg = e instanceof HttpException ? e.message : 'Dosya hazırlanamadı. Süzgeçleri daraltıp yeniden deneyin.';
      if (!(e instanceof HttpException)) this.logger.error(`Rapor dosyası hazırlanamadı (${id}): ${(e as Error).message}`);
      await fail(msg).catch(() => undefined);
      return false;
    }
  }

  /** Zamanlayıcı: takılanları yeniden sıraya alır, bekleyenleri hazırlar, süresi dolanları siler. */
  async runAccount(accountId: string, now = new Date()): Promise<{ ready: number; expired: number }> {
    const { pending, expired } = await this.db.run({ accountId }, async (tx) => {
      const staleBefore = new Date(now.getTime() - STALE_MS);
      await tx.reportFile.updateMany({ where: { status: 'RUNNING', startedAt: { lt: staleBefore }, attempts: { lt: MAX_ATTEMPTS } }, data: { status: 'PENDING' } });
      await tx.reportFile.updateMany({ where: { status: 'RUNNING', startedAt: { lt: staleBefore } }, data: { status: 'FAILED', error: 'Dosya hazırlanırken zaman aşımı oldu.', finishedAt: now } });
      const old = await tx.reportFile.findMany({ where: { expiresAt: { lte: now } }, select: { id: true } });
      if (old.length) await tx.reportFile.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
      const waiting = await tx.reportFile.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 10, select: { id: true } });
      return { pending: waiting.map((w) => w.id), expired: old.map((o) => o.id) };
    });
    for (const id of expired) await this.storage.remove(accountId, id).catch(() => undefined);
    let ready = 0;
    for (const id of pending) if (await this.process(accountId, id)) ready += 1;
    return { ready, expired: expired.length };
  }
}
