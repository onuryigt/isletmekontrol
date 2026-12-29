/**
 * Yerinde yönetici onayı (useTicketOps kalıbı): komut 403
 * POS_APPROVAL_REQUIRED ile dönerse onay penceresi açılır ve aynı işlem
 * `approval` ile yeniden gönderilir. PIN yalnız pencerede yaşar.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { type ApprovalAction, approvalRequest, type ApprovalRequest, errorCode } from '../../../lib/posTicketOps';
import { ApprovalDialog } from '../ApprovalDialog';
import type { Ticket, TicketCommand } from '../../../lib/pos';
import { newOpId, type PosApi } from '../posApi';

type ApprovalInput = { membershipId: string; pin: string };

interface Pending {
  currency?: string | null;
  req: ApprovalRequest;
  remote?: () => Promise<void>;
  valid?: () => boolean;
  summary: string | null;
  send(a: ApprovalInput): Promise<unknown>;
  resolve(v: unknown): void;
  reject(err: unknown): void;
}

const APPROVAL_ERRORS = new Set(['POS_APPROVER_PIN_INVALID', 'POS_PIN_LOCKED', 'POS_APPROVER_INVALID', 'POS_APPROVER_SELF', 'POS_APPROVAL_REQUIRED']);

/** `api` verilmezse (panel) uzaktan onay sunulmaz, onaycılar yalnız sunucu yanıtından gelir. */
export function useApproval(api: PosApi | null, online = true, currency?: string | null) {
  const [pending, setPending] = useState<Pending | null>(null);
  const ref = useRef(pending);
  ref.current = pending;
  useEffect(() => {
    if (pending?.valid && !pending.valid()) {
      setPending(null);
      pending.resolve(null);
    }
  });

  /**
   * İşlemi gönderir; onay gerekirse pencerenin sonucunu bekler (vazgeçilirse null).
   * `manual`: sunucu 403 yerine başka kodla onay isterse (ör. cari limiti) pencere doğrudan açılır.
   */
  const run = useCallback(<T,>(send: (a?: ApprovalInput) => Promise<T>, summary: string | null = null, manual?: ApprovalRequest,
    target?: { ticket: Ticket; cmd: TicketCommand; valid?(): boolean; sent(): void }): Promise<T | null> => {
    const open = (req: ApprovalRequest) =>
      new Promise<T | null>((resolve, reject) => {
        if (target?.valid && !target.valid()) return resolve(null);
        const clientOpId = newOpId();
        const remote = target && api ? async () => {
          if (target.valid && !target.valid()) return;
          await api.requestApproval(target.ticket.id, { ...target.cmd, version: target.ticket.version, clientOpId });
          setPending(null);
          target.sent();
          resolve(null);
        } : undefined;
        setPending({ req, currency, summary, remote, valid: target?.valid, send: (a) => send(a), resolve: resolve as (v: unknown) => void, reject });
      });
    if (manual) return open(manual);
    return send().catch((err) => {
      const req = approvalRequest(err);
      if (!req) throw err;
      return open(req);
    });
  }, [api, currency]);

  const layer = pending ? (
    <ApprovalDialog
      key={pending.req.action}
      request={pending.req}
      currency={pending.currency}
      offline={!online || navigator.onLine === false}
      remote={pending.remote}
      summary={pending.summary}
      loadApprovers={api ? () => api.approvers(pending.req.action as ApprovalAction) : undefined}
      onClose={() => {
        const p = ref.current;
        setPending(null);
        p?.resolve(null);
      }}
      onSubmit={async (a) => {
        const p = ref.current;
        if (!p) return;
        try {
          const v = await p.send(a);
          setPending(null);
          p.resolve(v);
        } catch (err) {
          if (APPROVAL_ERRORS.has(errorCode(err) ?? '')) throw err;
          setPending(null);
          p.reject(err);
        }
      }}
    />
  ) : null;

  return { run, layer, open: !!pending };
}
