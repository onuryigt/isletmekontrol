/**
 * İtiraza eklenen dosyalar: fatura itirazının kanıtı ve ekstre itirazının
 * dosyası. Yetkiyi sahibi (itiraz ya da ekstre) denetler; burada yalnız tür,
 * boyut, sayı ve saklama vardır.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { FinanceCaseFile } from '@prisma/client';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { actorName } from './finance-common';
import { detectDocument, FinanceDocumentStorage, maxDocumentBytes } from './finance-document-storage';

export interface UploadedCaseFile {
  buffer: Buffer;
  size: number;
  originalname?: string;
}

export type CaseFileOwner = 'DISPUTE' | 'STATEMENT';
export const MAX_CASE_FILES = 10;

export const caseFileView = (f: FinanceCaseFile) => ({ id: f.id, fileName: f.fileName, mimeType: f.mimeType, sizeBytes: f.sizeBytes, uploadedById: f.uploadedById, uploadedByName: f.uploadedByName, createdAt: f.createdAt });

export async function caseFiles(tx: Tx, ownerType: CaseFileOwner, ownerIds: string[]): Promise<Map<string, FinanceCaseFile[]>> {
  const map = new Map<string, FinanceCaseFile[]>();
  if (!ownerIds.length) return map;
  for (const f of await tx.financeCaseFile.findMany({ where: { ownerType, ownerId: { in: ownerIds } }, orderBy: { createdAt: 'asc' } })) map.set(f.ownerId, [...(map.get(f.ownerId) ?? []), f]);
  return map;
}

/** Tarayıcı dosya adını Latin-1 gönderir; Türkçe harfler geri çevrilir, yol ve denetim karakterleri atılır. */
function cleanName(raw: string | undefined, ext: string): string {
  const utf8 = Buffer.from(raw ?? '', 'latin1').toString('utf8');
  const name = (utf8.includes('\uFFFD') ? (raw ?? '') : utf8).split(/[\\/]/).pop()!.replace(/\p{Cc}/gu, '').trim();
  return name.slice(0, 120) || `dosya.${ext}`;
}

export function sendCaseFile(res: Response, file: { mimeType: string; data: Buffer }) {
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Length', String(file.data.length));
  res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', 'inline');
  res.end(file.data);
}

@Injectable()
export class CaseFilesService {
  constructor(
    private readonly db: PrismaService,
    private readonly storage: FinanceDocumentStorage,
  ) {}

  /** `owner` yetkiyi denetler, sahibi kilitler ve kimliğini döner; `after` aynı işlemde çalışır. */
  async add(access: Access, ownerType: CaseFileOwner, file: UploadedCaseFile | undefined, owner: (tx: Tx) => Promise<string>, after: (tx: Tx, f: FinanceCaseFile) => Promise<void>) {
    if (!file?.buffer?.length) throw new BadRequestException('Belge seçin.');
    if (file.size > maxDocumentBytes()) throw new BadRequestException(tmsg('Belge en fazla {mb} MB olabilir.', { mb: Math.round(maxDocumentBytes() / 1024 / 1024) }));
    const kind = detectDocument(file.buffer);
    if (!kind) throw new BadRequestException({ statusCode: 400, code: 'DOCUMENT_TYPE', message: 'Yalnızca JPEG, PNG, WebP görsel ya da PDF yüklenebilir.' });
    const id = randomUUID();
    let written: string | null = null;
    try {
      return await this.db.run(access, async (tx) => {
        const ownerId = await owner(tx);
        if ((await tx.financeCaseFile.count({ where: { ownerType, ownerId } })) >= MAX_CASE_FILES) throw new BadRequestException(tmsg('Bir kayda en fazla {max} belge eklenebilir.', { max: MAX_CASE_FILES }));
        const key = FinanceDocumentStorage.keyFor(access.accountId, ownerId, id, kind.ext);
        const row = await tx.financeCaseFile.create({
          data: { id, accountId: access.accountId, ownerType, ownerId, storageKey: key, fileName: cleanName(file.originalname, kind.ext), mimeType: kind.mime, sizeBytes: file.size, uploadedById: access.membershipId, uploadedByName: await actorName(tx, access) },
        });
        await after(tx, row);
        // Dosya işlem içinde yazılır: yazılamazsa kayıt da geri alınır.
        await this.storage.save(key, file.buffer);
        written = key;
        return caseFileView(row);
      });
    } catch (e) {
      if (written) await this.storage.remove([written]);
      throw e;
    }
  }

  async find(tx: Tx, ownerType: CaseFileOwner, ownerId: string, id: string): Promise<FinanceCaseFile> {
    const f = await tx.financeCaseFile.findFirst({ where: { id, ownerType, ownerId } });
    if (!f) throw new NotFoundException('Belge bulunamadı.');
    return f;
  }

  async read(f: FinanceCaseFile): Promise<{ mimeType: string; data: Buffer }> {
    try {
      return { mimeType: f.mimeType, data: await this.storage.read(f.storageKey) };
    } catch {
      throw new NotFoundException('Belge dosyası bulunamadı.');
    }
  }

  /** Dosyayı yalnız yükleyen kaldırır. */
  async drop(tx: Tx, access: Access, f: FinanceCaseFile): Promise<string> {
    if (f.uploadedById !== access.membershipId) throw new ForbiddenException('Dosyayı yalnız yükleyen kişi kaldırabilir.');
    await tx.financeCaseFile.delete({ where: { id: f.id } });
    return f.storageKey;
  }

  remove(key: string) {
    return this.storage.remove([key]);
  }
}
