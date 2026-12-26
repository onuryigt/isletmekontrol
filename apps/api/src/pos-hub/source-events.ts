/**
 * Kasa bağlantı olay günlüğü (52. aşama): her gönderim, çekme ve ajan kalp
 * atışı için bir satır. Kabul edilen işlem kendi veritabanı işleminin içinde
 * yazılır; reddedilen işlem ayrı, kısa bir işlemle (asıl işlem geri alındığı
 * için) yazılır. Ham gövde saklanmaz.
 */
import { BadRequestException, HttpException } from '@nestjs/common';
import { Prisma, SalesSourceEventKind, SalesSourceEventOutcome } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';

import { audit } from '../audit/audit';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';

export interface SourceEventInput {
  accountId: string;
  sourceId: string;
  branchId?: string | null;
  keyId?: string | null;
  keyPrefix?: string | null;
  agentId?: string | null;
  kind: SalesSourceEventKind;
  outcome: SalesSourceEventOutcome;
  rowCount?: number;
  createdCount?: number;
  updatedCount?: number;
  errorCode?: string | null;
  message?: string | null;
  httpStatus?: number | null;
  durationMs?: number | null;
}

export async function recordSourceEvent(tx: Tx, e: SourceEventInput) {
  await tx.salesSourceEvent.create({
    data: {
      accountId: e.accountId,
      sourceId: e.sourceId,
      branchId: e.branchId ?? null,
      keyId: e.keyId ?? null,
      keyPrefix: e.keyPrefix ?? null,
      agentId: e.agentId ?? null,
      kind: e.kind,
      outcome: e.outcome,
      rowCount: e.rowCount ?? 0,
      createdCount: e.createdCount ?? 0,
      updatedCount: e.updatedCount ?? 0,
      errorCode: e.errorCode ?? null,
      message: e.message ? e.message.slice(0, 500) : null,
      httpStatus: e.httpStatus ?? null,
      durationMs: e.durationMs ?? null,
    },
  });
}

/** Bir hatanın günlükteki kodu, iletisi ve HTTP durumu. */
export function describeError(e: unknown): { code: string; message: string; status: number } {
  if (e instanceof HttpException) {
    const status = e.getStatus();
    const body = e.getResponse();
    let code: string | undefined;
    let message = e.message;
    if (body && typeof body === 'object') {
      const b = body as { code?: unknown; message?: unknown };
      if (typeof b.code === 'string') code = b.code;
      if (Array.isArray(b.message)) message = b.message.map(String).join('; ');
      else if (typeof b.message === 'string') message = b.message;
    } else if (typeof body === 'string') {
      message = body;
    }
    if (!code) {
      code =
        status === 400
          ? 'VALIDATION'
          : status === 401
            ? 'KEY_INVALID'
            : status === 423
              ? 'SOURCE_PAUSED'
              : status === 429
                ? 'RATE_LIMIT'
                : status >= 500
                  ? 'SERVER_ERROR'
                  : 'FORBIDDEN';
    }
    return { code, message, status };
  }
  return { code: 'SERVER_ERROR', message: 'Gönderim işlenemedi.', status: 500 };
}

function flatten(errors: ValidationError[], parent = ''): string[] {
  const out: string[] = [];
  for (const err of errors) {
    const path = parent ? `${parent}.${err.property}` : err.property;
    for (const msg of Object.values(err.constraints ?? {})) out.push(parent ? `${parent}.${msg}` : msg);
    if (err.children?.length) out.push(...flatten(err.children, path));
  }
  return out;
}

/** Tanımlı gövdelerin en derini bunun çok altındadır; doğrulama iç içe çağrıyla gezdiğinden derin gövde yığını taşırır. */
export const MAX_BODY_DEPTH = 100;

function tooDeep(body: object): boolean {
  let level: unknown[] = [body];
  for (let depth = 0; level.length; depth++) {
    if (depth > MAX_BODY_DEPTH) return true;
    level = level.flatMap((v) => (v && typeof v === 'object' ? Object.values(v) : []));
  }
  return false;
}

/**
 * Gövdeyi DTO sınıfıyla doğrular (genel doğrulama hattının yaptığının
 * aynısı). Kasa uçları gövdeyi elle doğrular: hatalı gönderim, anahtar
 * çözüldükten sonra olay günlüğüne "VALIDATION" nedeniyle yazılabilsin.
 */
export async function validateBody<T extends object>(cls: new () => T, body: unknown): Promise<T> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: [tmsg('Gövde bir JSON nesnesi olmalı.')], error: 'Bad Request' });
  }
  if (tooDeep(body)) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: [tmsg('Gövde çok fazla iç içe.')], error: 'Bad Request' });
  const instance = plainToInstance(cls, body);
  const errors = await validate(instance, { whitelist: true, forbidNonWhitelisted: true });
  if (errors.length) {
    throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: flatten(errors).slice(0, 20), error: 'Bad Request' });
  }
  return instance;
}

/** Gövdedeki liste uzunluğu (ret satırında "kaç kayıt geldi" için; doğrulanmamış gövdeden). */
export function countOf(body: unknown, field: string): number {
  if (!body || typeof body !== 'object') return 0;
  const v = (body as Record<string, unknown>)[field];
  return Array.isArray(v) ? v.length : 0;
}

export function wantsDryRun(v: unknown): boolean {
  return v === '1' || v === 'true' || v === 'evet';
}

export interface ExternalWrite {
  accountId: string;
  /** SALES_API_KEY (kasa anahtarı) ya da API_KEY (veri API'si anahtarı). */
  keyType: 'SALES_API_KEY' | 'API_KEY';
  keyId: string;
  keyPrefix: string;
  kind: SalesSourceEventKind;
  sourceId: string;
  branchId: string | null;
  received: number;
  created: number;
  updated: number;
}

const HOUR = 3_600_000;

/**
 * Dış kaynaklı yazmayı işlem geçmişine "kaynak: API" olarak düşer. Kasa
 * anahtarları dakikada bir gönderebildiği için onlarda aynı anahtar için
 * saatte en çok bir özet satırı yazılır; her gönderimin kendisi yazma
 * kayıtlarında (olay günlüğü) ayrı ayrı durur. Veri API'si yazmaları her
 * istekte işlem geçmişine düşer.
 */
export async function auditExternalWrite(tx: Tx, w: ExternalWrite, now = new Date()) {
  if (w.created + w.updated === 0) return false;
  if (w.keyType === 'SALES_API_KEY') {
    const recent = await tx.auditLog.findFirst({
      where: { action: 'api.write', entityType: w.keyType, entityId: w.keyId, createdAt: { gt: new Date(now.getTime() - HOUR) } },
      select: { id: true },
    });
    if (recent) return false;
  }
  await audit(tx, { accountId: w.accountId, userId: null }, {
    action: 'api.write',
    entityType: w.keyType,
    entityId: w.keyId,
    meta: {
      via: 'API',
      kind: w.kind,
      keyPrefix: w.keyPrefix,
      sourceId: w.sourceId,
      branchId: w.branchId,
      received: w.received,
      created: w.created,
      updated: w.updated,
      ...(w.keyType === 'SALES_API_KEY' ? { summary: 'hourly' } : {}),
    } as Prisma.InputJsonObject,
  });
  return true;
}
