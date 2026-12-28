/**
 * Platforma giden isteğin sonucu (docs/sozlesme/platform-istek-kaydi.md).
 * Sürücüyü sarar; sonucu ve hatayı değiştirmez. Müşteri, tutar ve anahtar taşınmaz.
 */
import { HttpException } from '@nestjs/common';

export const REQUEST_KINDS = ['TEST', 'ORDERS', 'CANCELLATIONS', 'ACCEPT', 'REJECT', 'STATUS', 'HISTORY', 'REFUNDS', 'COURIER'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export type ChannelResult = { kind: RequestKind; ok: boolean; code: string | null; message: string | null; orders: string[]; durationMs: number };

const KIND_OF: Record<string, RequestKind> = {
  test: 'TEST', pullOrders: 'ORDERS', pullBatch: 'ORDERS', accept: 'ACCEPT', reject: 'REJECT', updateStatus: 'STATUS',
  history: 'HISTORY', refunds: 'REFUNDS', call: 'COURIER', request: 'COURIER', lookup: 'COURIER', cancel: 'COURIER',
};

/** Yalnız kendi yazdığımız metin saklanır; platformun ham yanıtı hiçbir zaman. */
export function failureOf(e: unknown): Pick<ChannelResult, 'code' | 'message'> {
  if (!(e instanceof HttpException)) return { code: 'ERROR', message: null };
  if (typeof e.cause === 'string') return { code: e.cause, message: null };
  if (e.getStatus() === 502) return { code: 'INVALID_REPLY', message: null };
  const body = e.getResponse();
  const text = typeof body === 'string' ? body : (body as { message?: unknown }).message;
  return { code: 'REFUSED', message: typeof text === 'string' ? text.slice(0, 300) : null };
}

function success(name: string, kind: RequestKind, args: unknown[], value: unknown): Omit<ChannelResult, 'durationMs'> {
  const done = { kind, ok: true, code: null, message: null, orders: [] as string[] };
  if (name === 'test') return value ? done : { ...done, ok: false, code: 'TEST_FAILED' };
  if (name === 'pullBatch') {
    const batch = value as { orders: { externalId: string }[]; cancellations: string[] };
    // İptal gelen yanıtta siparişler sonra okunur; burada okunursa hata iptali durdururdu.
    if (batch.cancellations.length) return { ...done, kind: 'CANCELLATIONS', orders: [...batch.cancellations] };
    return { ...done, orders: batch.orders.map(o => o.externalId) };
  }
  if (name === 'pullOrders') return { ...done, orders: (value as { externalId: string }[]).map(o => o.externalId) };
  return { ...done, orders: ordersIn(kind, args) };
}
const ordersIn = (kind: RequestKind, args: unknown[]) =>
  ['ACCEPT', 'REJECT', 'STATUS', 'REFUNDS'].includes(kind) && typeof args[0] === 'string' ? [args[0]] : [];

export function traced<T extends object>(target: T, record: (r: ChannelResult) => void): T {
  return new Proxy(target, {
    get(t, name) {
      const fn: unknown = Reflect.get(t, name, t);
      if (typeof fn !== 'function') return fn;
      const kind = typeof name === 'string' && Object.hasOwn(KIND_OF, name) ? KIND_OF[name] : undefined;
      if (!kind) return fn.bind(t);
      return async (...args: unknown[]) => {
        const started = Date.now();
        try {
          const value: unknown = await fn.apply(t, args);
          record({ ...success(name as string, kind, args, value), durationMs: Date.now() - started });
          return value;
        } catch (e) {
          record({ kind, ok: false, ...failureOf(e), orders: ordersIn(kind, args), durationMs: Date.now() - started });
          throw e;
        }
      };
    },
  });
}
