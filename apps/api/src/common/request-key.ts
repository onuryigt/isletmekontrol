/**
 * Yanıtı kaybolan kayıt isteğinin güvenle yinelenmesi (docs/mali-kayit-tekrari.md).
 *
 * İstemci isteğe `Idempotency-Key` (UUID) koyar. Aynı hesapta aynı kişi aynı
 * uca aynı gövdeyle aynı anahtarı yeniden gönderirse yeni kayıt oluşmaz; ilk
 * kaydın güncel hali `Idempotent-Replayed: true` başlığıyla döner. Başlık
 * yoksa hiçbir şey değişmez.
 */
import { BadRequestException, ConflictException, createParamDecorator, ExecutionContext } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';

export const REQUEST_KEY_HEADER = 'Idempotency-Key';
export const REPLAYED_HEADER = 'Idempotent-Replayed';
/** Anahtar en az bu kadar gün saklanır; sonra finans zamanlayıcısı siler. */
export const REQUEST_KEY_RETENTION_DAYS = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RequestKeyInfo {
  key: string;
  /** Yöntem ve yol; yol parametreleri (ör. ödemenin kimliği) dahil. */
  route: string;
  bodyHash: string;
  /** Yanıtın ilk kayıttan döndüğünü bildirir. */
  markReplayed: () => void;
}

/** Alan sırasından bağımsız JSON. Dizilerin sırası anlamlıdır, korunur. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

interface KeyedRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  route: { path: string };
  params: Record<string, string>;
  body?: unknown;
}

export function readRequestKey(req: KeyedRequest, markReplayed: () => void): RequestKeyInfo | undefined {
  const raw = req.headers[REQUEST_KEY_HEADER.toLowerCase()];
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !UUID.test(raw)) {
    throw new BadRequestException({ statusCode: 400, code: 'REQUEST_KEY_INVALID', message: 'İstek anahtarı geçersiz. Sayfayı yenileyip yeniden deneyin.' });
  }
  const path = req.route.path.replace(/:(\w+)/g, (_, name: string) => String(req.params[name]).toLowerCase());
  return {
    key: raw.toLowerCase(),
    route: `${req.method} ${path}`,
    bodyHash: createHash('sha256').update(canonicalJson(req.body ?? {})).digest('hex'),
    markReplayed,
  };
}

/** İsteğin anahtarı; başlık yoksa `undefined`, UUID değilse 400. */
export const RequestKey = createParamDecorator((_: unknown, ctx: ExecutionContext): RequestKeyInfo | undefined => {
  const http = ctx.switchToHttp();
  return readRequestKey(http.getRequest(), () => http.getResponse().setHeader(REPLAYED_HEADER, 'true'));
});

/** İlk istekle oluşan kayıt artık yok: yerine sessizce yenisi açılmaz. */
export function requestRecordRemoved() {
  return new ConflictException({
    statusCode: 409,
    code: 'REQUEST_RECORD_REMOVED',
    message: 'Bu kayıt daha önce oluşturulmuş, sonra silinmiş ya da geri alınmış. Yeniden gerekiyorsa yeni bir kayıt girin.',
  });
}

/**
 * Kaydı anahtar başına bir kez oluşturur. `tx`, kaydın yazıldığı işlemin
 * kendisidir: iş geri alınırsa anahtar da kalmaz.
 *
 * Anahtar satırı önce yazılır. Eşzamanlı kopya birincil anahtarda ilk işlemin
 * bitmesini bekler: ilki kaydedildiyse `replay`, geri alındıysa kendisi
 * `create` yapar. `create`, yeni kaydı verilen kimlikle yazmalıdır.
 */
export async function oncePerRequest<T>(
  tx: Tx,
  access: Access,
  request: RequestKeyInfo | undefined,
  create: (recordId?: string) => Promise<T>,
  replay: (recordId: string) => Promise<T>,
): Promise<T> {
  if (!request) return create();
  const { key, route, bodyHash } = request;
  const owner = { accountId: access.accountId, userId: access.userId, key };
  const recordId = randomUUID();
  const added = await tx.requestKey.createMany({ data: [{ ...owner, route, bodyHash, recordId }], skipDuplicates: true });
  if (added.count) return create(recordId);

  const first = await tx.requestKey.findUnique({ where: { accountId_userId_key: owner } });
  // Süresi dolmuş satır tam bu sırada temizlendi: anahtar yeniden boştur.
  if (!first) return oncePerRequest(tx, access, request, create, replay);
  if (first.route !== route || first.bodyHash !== bodyHash) {
    throw new ConflictException({
      statusCode: 409,
      code: 'REQUEST_KEY_USED',
      message: 'Bu istek daha önce başka bilgilerle gönderilmiş. Sayfayı yenileyip kaydı yeniden girin.',
    });
  }
  const result = await replay(first.recordId);
  request.markReplayed();
  return result;
}
