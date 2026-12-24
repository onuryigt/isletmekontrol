/**
 * Gönderilen e-postanın eklerini saklar. Dosya yeniden üretilmez: alıcıya
 * giden içeriğin aynısı saklama süresi boyunca iner. Kişi kendi aldığı dosyayı,
 * aboneliği görebilen kişi de o aboneliğin dosyalarını indirir; ikisinde de
 * içeriğin gerektirdiği yetki o an yeniden aranır (delivery-needs.ts).
 */
import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma, ReportDeliveryFile } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import type { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, type Tx } from '../db/prisma.service';
import type { MailAttachment } from '../mail/mail';
import { type DeliveryNeeds, meetsNeeds } from './delivery-needs';
import { ReportFileStorage } from './report-file-storage';

/** Aylık gönderimin dosyası bir sonraki gönderime kadar insin. */
export const DELIVERY_FILE_TTL_DAYS = 35;
const DAY_MS = 86_400_000;
const RECEIVED_LIMIT = 100;

/** Saklanacak ek; aynı içeriği alan kişilerde nesne ortaktır ve bir kez yazılır. */
export interface StoredAttachment extends MailAttachment {
  blobId?: string;
}

@Injectable()
export class DeliveryFilesService {
  private readonly logger = new Logger('DeliveryFiles');

  constructor(
    private readonly db: PrismaService,
    private readonly storage: ReportFileStorage,
  ) {}

  view(access: Access, f: ReportDeliveryFile) {
    return { id: f.id, fileName: f.fileName, mime: f.mime, sizeBytes: f.sizeBytes, expiresAt: f.expiresAt.toISOString(), downloadable: meetsNeeds(access, f.needs) };
  }

  /** Dosya saklanamazsa gönderim yine geçerlidir; hata günlüğe yazılır. */
  async save(accountId: string, deliveryId: string, files: StoredAttachment[], needs: DeliveryNeeds): Promise<void> {
    if (!files.length) return;
    const fresh: StoredAttachment[] = [];
    try {
      for (const f of files) {
        if (f.blobId) continue;
        const blobId = randomUUID();
        await this.storage.write(accountId, blobId, f.content);
        f.blobId = blobId;
        fresh.push(f);
      }
      const expiresAt = new Date(Date.now() + DELIVERY_FILE_TTL_DAYS * DAY_MS);
      await this.db.run({ accountId }, (tx) =>
        tx.reportDeliveryFile.createMany({
          data: files.map((f) => ({ accountId, deliveryId, blobId: f.blobId!, fileName: f.filename, mime: f.contentType, sizeBytes: f.content.length, needs: needs as unknown as Prisma.InputJsonValue, expiresAt })),
        }),
      );
    } catch (e) {
      this.logger.error(`Gönderilen rapor dosyası saklanamadı (${deliveryId}): ${(e as Error).message}`);
      // Kaydı olmayan içerik diskte kalmasın; sonraki alıcı aynı içeriği yeniden yazar.
      await this.dropBlobs(accountId, fresh.map((f) => f.blobId!));
      for (const f of fresh) delete f.blobId;
    }
  }

  /** Kişiye gönderilmiş, süresi dolmamış dosyalar. */
  received(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.reportDelivery.findMany({
        where: { recipientMemberId: access.membershipId, files: { some: { expiresAt: { gt: now } } } },
        include: { files: { where: { expiresAt: { gt: now } }, orderBy: { fileName: 'asc' } }, subscription: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: RECEIVED_LIMIT,
      });
      return {
        ttlDays: DELIVERY_FILE_TTL_DAYS,
        items: rows.map((d) => ({
          id: d.id,
          name: d.subscription.name,
          subject: d.subject,
          isTest: d.isTest,
          createdAt: d.createdAt.toISOString(),
          periodFrom: d.periodFrom?.toISOString().slice(0, 10) ?? null,
          periodTo: d.periodTo?.toISOString().slice(0, 10) ?? null,
          files: d.files.map((f) => this.view(access, f)),
        })),
      };
    });
  }

  /** `visible`: kişinin görebildiği abonelikler. */
  async download(access: Access, id: string, visible: (tx: Tx) => Promise<Prisma.ReportSubscriptionWhereInput>, now = new Date()) {
    const row = await this.db.run(access, async (tx) => {
      const own: Prisma.ReportDeliveryWhereInput = { recipientMemberId: access.membershipId };
      const managed: Prisma.ReportDeliveryWhereInput[] = access.has('SALES_VIEW') ? [{ subscription: { accountId: access.accountId, AND: [await visible(tx)] } }] : [];
      const f = await tx.reportDeliveryFile.findFirst({ where: { id, expiresAt: { gt: now }, delivery: { OR: [own, ...managed] } } });
      if (!f) throw new NotFoundException('Dosya bulunamadı.');
      if (!meetsNeeds(access, f.needs)) {
        throw new ForbiddenException({ statusCode: 403, code: 'REPORT_ACCESS_CHANGED', message: 'Gönderilen dosya, artık görme izniniz olmayan bilgiler içeriyor.' });
      }
      await audit(tx, access, { action: 'report.delivery_file_downloaded', entityType: 'REPORT_DELIVERY', entityId: f.deliveryId, meta: { fileName: f.fileName } });
      return f;
    });
    const body = await this.storage.read(access.accountId, row.blobId).catch(() => {
      throw new NotFoundException('Dosya bulunamadı.');
    });
    return { fileName: row.fileName, mime: row.mime, body };
  }

  /** Aboneliğin içerikleri; silinmeden önce okunur, silindikten sonra `dropBlobs` ile kaldırılır. */
  async blobsOf(tx: Tx, subscriptionId: string): Promise<string[]> {
    const rows = await tx.reportDeliveryFile.findMany({ where: { delivery: { subscriptionId } }, select: { blobId: true }, distinct: ['blobId'] });
    return rows.map((r) => r.blobId);
  }

  async dropBlobs(accountId: string, blobIds: string[]): Promise<void> {
    for (const id of blobIds) await this.storage.remove(accountId, id).catch((e: Error) => this.logger.warn(`Rapor dosyası silinemedi (${id}): ${e.message}`));
  }

  /** Süresi dolanları siler; içeriği başka kayıt kullanmıyorsa diskten de kaldırır. */
  async expire(accountId: string, now: Date): Promise<void> {
    const orphans = await this.db.run({ accountId }, async (tx) => {
      const old = await tx.reportDeliveryFile.findMany({ where: { expiresAt: { lte: now } }, select: { id: true, blobId: true }, take: 5000 });
      if (!old.length) return [];
      await tx.reportDeliveryFile.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
      const blobs = [...new Set(old.map((o) => o.blobId))];
      const used = new Set((await tx.reportDeliveryFile.findMany({ where: { blobId: { in: blobs } }, select: { blobId: true } })).map((r) => r.blobId));
      return blobs.filter((b) => !used.has(b));
    });
    await this.dropBlobs(accountId, orphans);
  }
}
