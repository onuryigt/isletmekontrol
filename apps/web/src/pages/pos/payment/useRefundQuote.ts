import { useEffect, useMemo, useState } from 'react';
import { ApiError } from '../../../api/client';
import type { Ticket, TicketPayment } from '../../../lib/pos';
import type { PosApi } from '../posApi';

type Picked = { lineId: string; quantity: number }[];
type Quote = {
  amount: number;
  service: number;
  shares: Map<string, number>;
  parts: { payment: TicketPayment; amount: number }[];
};

const cents = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
function assert(ok: unknown): asserts ok {
  if (!ok) throw new Error('İade bilgileri uyuşmuyor.');
}

export function readQuote(raw: unknown, ticket: Ticket, picks?: Picked): Quote {
  const result = raw as Record<string, unknown>;
  assert(result && result.version === ticket.version && result.kind === (picks ? 'PARTIAL' : 'FULL'));
  const { amount, service, lines, payments } = result;
  assert(cents(amount) && amount > 0 && cents(service) && cents(ticket.refundableTotal));
  assert(picks ? amount <= ticket.refundableTotal : amount === ticket.refundableTotal);
  assert(Array.isArray(lines) && Array.isArray(payments));
  const shares = new Map<string, number>();
  let total = 0, fees = 0;
  for (const line of lines) {
    const source = ticket.lines.find(l => l.id === line.lineId);
    assert(source && !shares.has(source.id) && cents(line.amount) && cents(line.service));
    assert(Number.isFinite(line.quantity) && line.quantity >= 0);
    if (picks) assert(picks.find(p => p.lineId === source.id)?.quantity === line.quantity);
    shares.set(source.id, line.amount + line.service);
    total += line.amount + line.service;
    fees += line.service;
  }
  assert(total === amount && fees === service && (!picks || shares.size === picks.length));
  const used = new Set<string>();
  const parts = payments.map(part => {
    const payment = ticket.payments.find(p => p.id === part.paymentId);
    assert(payment && payment.status === 'SUCCESS' && payment.kind === part.kind && !used.has(payment.id));
    assert(!['UNPAID', 'STAFF_POINTS'].includes(payment.kind) && cents(part.amount) && part.amount > 0);
    assert(cents(payment.amount) && cents(payment.refundedAmount ?? 0) && part.amount <= payment.amount - (payment.refundedAmount ?? 0));
    used.add(payment.id);
    return { payment, amount: part.amount };
  });
  assert(parts.reduce((a, p) => a + p.amount, 0) === amount);
  return { amount, service, shares, parts };
}

// Adisyon bulunamadığında da 404 gelir. Yalnız bu isteğin yolu tanınmıyorsa eski hesabı kullan.
function missingPreviewRoute(error: unknown, id: string) {
  if (!(error instanceof ApiError) || error.status !== 404 || error.code) return false;
  const route = '/pos/tickets/' + encodeURIComponent(id) + '/refund-preview';
  return error.message === 'Cannot POST ' + route || error.message === 'Cannot POST /api' + route;
}

export function useRefundQuote(ticket: Ticket, picks: Picked | undefined, pending: boolean, load?: PosApi['refundPreview']) {
  const [attempt, retry] = useState(0);
  const enabled = !!load && !pending && (!picks || picks.length > 0);
  const body = JSON.stringify({ lines: picks });
  // Her seçim geçişi yeni istek. A → B → A dönüşünde ilk A yeniden kullanılamaz.
  const request = useMemo(() => ({ body, attempt, enabled, ticket, load }), [body, attempt, enabled, ticket, load]);
  const [response, setResponse] = useState<{ request: typeof request; value: Quote | 'legacy' | 'error' }>();
  useEffect(() => {
    if (!request.enabled || !request.load) return;
    let active = true;
    const data = JSON.parse(request.body);
    const fetchQuote = async () => {
      try {
        const raw = await request.load!(request.ticket.id, data);
        if (active) setResponse({ request, value: readQuote(raw, request.ticket, data.lines) });
      } catch (e) {
        if (active) setResponse({ request, value: missingPreviewRoute(e, request.ticket.id) ? 'legacy' : 'error' });
      }
    };
    void fetchQuote();
    return () => { active = false; };
  }, [request]);
  const value = response?.request === request ? response.value : undefined;
  return {
    quote: typeof value === 'object' ? value : undefined,
    legacy: !load || value === 'legacy',
    loading: enabled && value === undefined,
    error: value === 'error',
    retry: () => retry(n => n + 1),
  };
}
