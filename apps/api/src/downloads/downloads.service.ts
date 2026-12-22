import {
  BadRequestException, ConflictException, ForbiddenException, GoneException, Injectable, NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { DownloadRelease, Prisma } from '@prisma/client';
import QRCode from 'qrcode';
import type { Readable } from 'node:stream';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { customerUrl } from '../platform/portal';
import { loadModuleState } from '../modules/module-state';
import type { PlatformActor } from '../platform/decorators';
import { platformAudit } from '../platform/platform-audit';
import { DownloadStorage, TooLargeError } from './download-storage';
import {
  DOWNLOAD_EXTENSIONS, KNOWN_PRODUCTS, LINK_TTL_SEC, linkKeyFromEnv, magicMatches, maxDownloadBytes, safeFileName,
  signDownloadLink, skuAllowed, skuLabel, verifyDownloadLink, type DownloadPlatform,
} from './downloads';
import { tmsg } from '../i18n/msg';

export interface ReleaseInput {
  productKey: string;
  platform: DownloadPlatform;
  name: string;
  summary: string;
  version: string;
  notes?: string;
  requiredSku?: string | null;
}

const MB = 1024 * 1024;

function mapDbError(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
    throw new ConflictException('Bu ürünün bu sürümü zaten var.');
  }
  const msg = String((e as { message?: string })?.message ?? '');
  if (msg.includes('row-level security')) throw new ForbiddenException('Bu alan yalnızca platform yöneticileri içindir.');
  throw e;
}

/** Firma paneline giden sürüm görünümü (depolama yolu ve iç alanlar yok). */
function publicView(r: DownloadRelease) {
  return {
    id: r.id,
    productKey: r.productKey,
    platform: r.platform,
    name: r.name,
    summary: r.summary,
    version: r.version,
    notes: r.notes,
    requiredSku: r.requiredSku,
    requiredLabel: r.requiredSku ? skuLabel(r.requiredSku) : null,
    fileName: r.fileName,
    sizeBytes: r.sizeBytes === null ? null : Number(r.sizeBytes),
    sha256: r.sha256,
    publishedAt: r.publishedAt?.toISOString() ?? null,
    isCurrent: r.isCurrent,
  };
}

function adminView(r: DownloadRelease) {
  return {
    ...publicView(r),
    status: r.status,
    contentType: r.contentType,
    withdrawnAt: r.withdrawnAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/**
 * İndirme merkezi. Firma tarafı yayındaki sürümleri okur ve kısa ömürlü
 * bağlantıyla indirir; platform yöneticisi taslak açar, dosya yükler,
 * yayımlar ve geri çeker.
 */
@Injectable()
export class DownloadsService {
  /** Şimdiki an; testler değiştirir. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly storage: DownloadStorage,
  ) {}

  // -------------------------------------------------------------------------
  // Firma tarafı
  // -------------------------------------------------------------------------

  /** Ürün başına güncel sürüm ve eski sürümler; kilitli ürün de listelenir. */
  async list(access: Access) {
    const rows = await this.db.run({ userId: access.userId, accountId: access.accountId }, (tx) =>
      tx.downloadRelease.findMany({ where: { status: 'PUBLISHED' }, orderBy: [{ productKey: 'asc' }, { publishedAt: 'desc' }] }),
    );
    const groups = new Map<string, DownloadRelease[]>();
    for (const r of rows) groups.set(r.productKey, [...(groups.get(r.productKey) ?? []), r]);
    const products = [...groups.values()].map((list) => {
      const current = list.find((r) => r.isCurrent) ?? list[0];
      const allowed = skuAllowed(current.requiredSku, (m) => access.moduleEnabled(m));
      return {
        ...publicView(current),
        locked: !allowed,
        older: list.filter((r) => r.id !== current.id).map(publicView),
      };
    });
    const order = (k: string) => {
      const i = KNOWN_PRODUCTS.findIndex((p) => p.key === k);
      return i < 0 ? KNOWN_PRODUCTS.length : i;
    };
    products.sort((a, b) => order(a.productKey) - order(b.productKey) || a.name.localeCompare(b.name, 'tr'));
    return { items: products, linkTtlSec: LINK_TTL_SEC };
  }

  private async publishedFor(access: Access, id: string) {
    const r = await this.db.run({ userId: access.userId, accountId: access.accountId }, (tx) =>
      tx.downloadRelease.findUnique({ where: { id } }),
    );
    // Taslak ve geri çekilmiş sürüm RLS altında zaten görünmez.
    if (!r || r.status !== 'PUBLISHED') throw new NotFoundException('Sürüm bulunamadı.');
    if (!skuAllowed(r.requiredSku, (m) => access.moduleEnabled(m))) {
      throw new ForbiddenException({
        statusCode: 403, code: 'MODULE_DISABLED',
        message: tmsg("Bu uygulama {modul} ile gelir. Önce Market'ten etkinleştirin.", { modul: skuLabel(r.requiredSku!) }),
      });
    }
    return r;
  }

  /** Kısa ömürlü, kişiye ve hesaba bağlı indirme bağlantısı. */
  async link(access: Access, id: string) {
    const r = await this.publishedFor(access, id);
    const exp = Math.floor(this.now().getTime() / 1000) + LINK_TTL_SEC;
    const token = signDownloadLink(linkKeyFromEnv(), { releaseId: r.id, accountId: access.accountId, userId: access.userId, exp });
    return { url: `/downloads/file/${token}`, expiresAt: new Date(exp * 1000).toISOString(), sha256: r.sha256, fileName: r.fileName };
  }

  /**
   * Telefonla açılacak QR: dosyanın kendisine değil, panelin indirme
   * sayfasına götürür (telefonda oturum açılması gerekir).
   */
  async qr(access: Access, id: string) {
    const r = await this.publishedFor(access, id);
    const url = `${customerUrl()}/panel/indirme?urun=${encodeURIComponent(r.productKey)}`;
    const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return { url, svg };
  }

  /**
   * İmzalı bağlantıyla indirme: kişinin hâlâ hesap üyesi olduğu, sürümün
   * hâlâ yayında olduğu ve hesabın modül hakkı yeniden denetlenir; indirme
   * hesabın işlem kaydına yazılır.
   */
  async openByToken(token: string) {
    const v = verifyDownloadLink(linkKeyFromEnv(), token, this.now().getTime());
    if (!v.ok) {
      if (v.reason === 'EXPIRED') throw new GoneException('İndirme bağlantısının süresi doldu. Sayfadan yeniden indirin.');
      throw new NotFoundException('İndirme bağlantısı geçersiz.');
    }
    const { releaseId, accountId, userId } = v.claims;
    const release = await this.db.run({ userId, accountId }, async (tx) => {
      const member = await tx.membership.findFirst({ where: { accountId, userId, status: 'ACTIVE' }, select: { id: true } });
      if (!member) throw new ForbiddenException('Bu hesapta artık yetkiniz yok.');
      const r = await tx.downloadRelease.findUnique({ where: { id: releaseId } });
      if (!r || r.status !== 'PUBLISHED') throw new NotFoundException('Bu sürüm artık indirilemiyor.');
      const { active } = await loadModuleState(tx, accountId, this.now());
      if (!skuAllowed(r.requiredSku, (m) => active.includes(m))) {
        throw new ForbiddenException({ statusCode: 403, code: 'MODULE_DISABLED', message: tmsg('Bu uygulama {modul} ile gelir.', { modul: skuLabel(r.requiredSku!) }) });
      }
      await audit(tx, { accountId, userId }, {
        action: 'download.downloaded', entityType: 'DOWNLOAD_RELEASE', entityId: r.id,
        meta: { productKey: r.productKey, version: r.version, sha256: r.sha256 },
      });
      return r;
    });
    const size = await this.storage.size(release.id);
    if (size === null || size !== Number(release.sizeBytes)) throw new NotFoundException('Sürüm dosyası sunucuda bulunamadı.');
    return {
      stream: this.storage.open(release.id),
      size,
      fileName: release.fileName!,
      contentType: release.contentType ?? 'application/octet-stream',
      sha256: release.sha256!,
    };
  }

  // -------------------------------------------------------------------------
  // Platform yöneticisi
  // -------------------------------------------------------------------------

  async listAdmin(actor: PlatformActor) {
    const rows = await this.db.run({ userId: actor.userId }, (tx) =>
      tx.downloadRelease.findMany({ orderBy: [{ productKey: 'asc' }, { createdAt: 'desc' }] }),
    );
    return { items: rows.map(adminView), products: KNOWN_PRODUCTS, maxBytes: maxDownloadBytes() };
  }

  async create(actor: PlatformActor, dto: ReleaseInput) {
    return this.db.run({ userId: actor.userId }, async (tx) => {
      try {
        const r = await tx.downloadRelease.create({
          data: {
            productKey: dto.productKey, platform: dto.platform, name: dto.name.trim(), summary: dto.summary.trim(),
            version: dto.version, notes: (dto.notes ?? '').trim(), requiredSku: dto.requiredSku || null, createdById: actor.userId,
          },
        });
        await platformAudit(tx, actor.userId, { action: 'download.created', targetType: 'download_release', targetId: r.id, meta: { productKey: r.productKey, version: r.version } });
        return adminView(r);
      } catch (e) {
        mapDbError(e);
      }
    });
  }

  async update(actor: PlatformActor, id: string, dto: Partial<ReleaseInput>) {
    return this.db.run({ userId: actor.userId }, async (tx) => {
      const r = await tx.downloadRelease.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('Sürüm bulunamadı.');
      // Yayımlanmış sürümün kimliği (ürün, sürüm, platform, dosya) değişmez; yalnız metinler düzeltilir.
      if (r.status !== 'DRAFT' && (dto.productKey !== undefined || dto.version !== undefined || dto.platform !== undefined)) {
        throw new ConflictException('Yayımlanmış sürümün ürünü, platformu ve sürüm numarası değiştirilemez.');
      }
      try {
        const next = await tx.downloadRelease.update({
          where: { id },
          data: {
            productKey: dto.productKey, platform: dto.platform, version: dto.version,
            name: dto.name?.trim(), summary: dto.summary?.trim(), notes: dto.notes?.trim(),
            requiredSku: dto.requiredSku === undefined ? undefined : dto.requiredSku || null,
          },
        });
        await platformAudit(tx, actor.userId, { action: 'download.updated', targetType: 'download_release', targetId: id, meta: { productKey: next.productKey, version: next.version } });
        return adminView(next);
      } catch (e) {
        mapDbError(e);
      }
    });
  }

  /** Dosyayı akışla alır; SHA-256 ve boyutu sunucu hesaplar. Yalnız taslağa yüklenir. */
  async upload(actor: PlatformActor, id: string, rawName: string | undefined, body: Readable) {
    const file = safeFileName(rawName ?? '');
    if (!file) {
      body.resume();
      throw new BadRequestException(tmsg('Dosya adı geçersiz. İzinli uzantılar: {uzantilar}.', { uzantilar: Object.keys(DOWNLOAD_EXTENSIONS).join(', ') }));
    }
    const existing = await this.db.run({ userId: actor.userId }, (tx) => tx.downloadRelease.findUnique({ where: { id } }));
    if (!existing) {
      body.resume();
      throw new NotFoundException('Sürüm bulunamadı.');
    }
    if (existing.status !== 'DRAFT') {
      body.resume();
      throw new ConflictException('Dosya yalnız taslak sürüme yüklenir. Yeni sürüm için yeni taslak açın.');
    }
    const max = maxDownloadBytes();
    let stored;
    try {
      stored = await this.storage.receive(body, max);
    } catch (e) {
      if (e instanceof TooLargeError) {
        throw new PayloadTooLargeException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: tmsg('Dosya en fazla {mb} MB olabilir.', { mb: Math.round(max / MB) }) });
      }
      throw e;
    }
    if (stored.sizeBytes === 0 || !magicMatches(file.ext, stored.head)) {
      await this.storage.discard(stored.tempPath);
      throw new BadRequestException('Dosyanın içeriği uzantısıyla uyuşmuyor.');
    }
    try {
      return await this.db.run({ userId: actor.userId }, async (tx) => {
        const changed = await tx.downloadRelease.updateMany({
          where: { id, status: 'DRAFT' },
          data: { fileName: file.name, contentType: DOWNLOAD_EXTENSIONS[file.ext], sizeBytes: BigInt(stored.sizeBytes), sha256: stored.sha256 },
        });
        if (changed.count !== 1) throw new ConflictException('Sürüm bu arada değişti.');
        await platformAudit(tx, actor.userId, {
          action: 'download.file_uploaded', targetType: 'download_release', targetId: id,
          meta: { fileName: file.name, sizeBytes: stored.sizeBytes, sha256: stored.sha256 },
        });
        // Taşıma işlemin içinde: kayıt yazılamazsa dosya da yerine geçmez.
        await this.storage.commit(stored.tempPath, id);
        return adminView((await tx.downloadRelease.findUnique({ where: { id } }))!);
      });
    } catch (e) {
      await this.storage.discard(stored.tempPath);
      throw e;
    }
  }

  async publish(actor: PlatformActor, id: string, makeCurrent = true) {
    return this.db.run({ userId: actor.userId }, async (tx) => {
      const r = await tx.downloadRelease.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('Sürüm bulunamadı.');
      if (r.status === 'PUBLISHED') throw new ConflictException('Sürüm zaten yayında.');
      if (r.status === 'WITHDRAWN') throw new ConflictException('Geri çekilen sürüm yeniden yayımlanamaz; yeni sürüm açın.');
      if (!r.sha256 || r.sizeBytes === null) throw new ConflictException('Önce sürüm dosyasını yükleyin.');
      if ((await this.storage.size(id)) !== Number(r.sizeBytes)) throw new ConflictException('Sürüm dosyası sunucuda bulunamadı; yeniden yükleyin.');
      if (makeCurrent) await tx.downloadRelease.updateMany({ where: { productKey: r.productKey, isCurrent: true }, data: { isCurrent: false } });
      const hasCurrent = makeCurrent ? false : !!(await tx.downloadRelease.findFirst({ where: { productKey: r.productKey, isCurrent: true }, select: { id: true } }));
      const next = await tx.downloadRelease.update({
        where: { id },
        data: { status: 'PUBLISHED', publishedAt: this.now(), isCurrent: !hasCurrent },
      });
      await platformAudit(tx, actor.userId, { action: 'download.published', targetType: 'download_release', targetId: id, meta: { productKey: r.productKey, version: r.version, sha256: r.sha256, current: next.isCurrent } });
      return adminView(next);
    });
  }

  async withdraw(actor: PlatformActor, id: string, reason: string) {
    return this.db.run({ userId: actor.userId }, async (tx) => {
      const r = await tx.downloadRelease.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('Sürüm bulunamadı.');
      if (r.status !== 'PUBLISHED') throw new ConflictException('Yalnız yayındaki sürüm geri çekilir.');
      const next = await tx.downloadRelease.update({ where: { id }, data: { status: 'WITHDRAWN', withdrawnAt: this.now(), isCurrent: false } });
      // Güncel sürüm geri çekildiyse ürünün en yeni yayındaki sürümü güncel olur.
      if (r.isCurrent) {
        const fallback = await tx.downloadRelease.findFirst({ where: { productKey: r.productKey, status: 'PUBLISHED' }, orderBy: { publishedAt: 'desc' } });
        if (fallback) await tx.downloadRelease.update({ where: { id: fallback.id }, data: { isCurrent: true } });
      }
      await platformAudit(tx, actor.userId, { action: 'download.withdrawn', targetType: 'download_release', targetId: id, reason, meta: { productKey: r.productKey, version: r.version } });
      return adminView(next);
    });
  }

  /** Yalnız taslak silinir (yayımlanmış sürüm kayıt için kalır; geri çekilir). */
  async remove(actor: PlatformActor, id: string) {
    await this.db.run({ userId: actor.userId }, async (tx) => {
      const r = await tx.downloadRelease.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('Sürüm bulunamadı.');
      if (r.status !== 'DRAFT') throw new ConflictException('Yalnız taslak silinir; yayımlanmış sürümü geri çekin.');
      await tx.downloadRelease.delete({ where: { id } });
      await platformAudit(tx, actor.userId, { action: 'download.deleted', targetType: 'download_release', targetId: id, meta: { productKey: r.productKey, version: r.version } });
    });
    await this.storage.remove(id);
    return { ok: true };
  }
}
