import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Stack } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';

import { ApiError, type Api, type RequestInitExtra } from '../../api/client';
import { ErrorAlert } from '../../components/common';
import { t } from '../../i18n';
import { useSession } from '../../lib/session';
import { newOpId } from '../pos/posApi';
import { duringTransfer, reportRejectedRecord, reportUnconfirmedRecord } from './DocumentNotices';

type Body = Record<string, unknown>;
export type FinancialRetry = { key: string; started: number };
type Options<T> = {
  create: boolean;
  resume?: FinancialRetry;
  beforeCreate?(retry: FinancialRetry, body: Body): void | Promise<void>;
  onRejected?(): void;
  write(api: Api, body: Body, init?: RequestInitExtra): Promise<T>;
  invalidate: string[];
  handlesRefresh?: boolean;
  onClose(): void;
};
type Attempt<T> = {
  scope: string;
  current(): boolean;
  started: number;
  key?: string;
  body: Body;
  options: Options<T>;
  onSuccess(saved: T): void;
  onError?(): void;
};

// Sunucu başlığı en az 30 gün hatırlıyor. Açık kalmış eski bir formda
// aynı anahtar yeni kayıt oluşturabileceğinden yeniden göndermeyi durdur.
export function recent(started: number) {
  const age = Date.now() - started;
  return age >= -300_000 && age < 29 * 86_400_000;
}

function rejected(error: unknown, resuming: boolean) {
  if (!(error instanceof ApiError) || error.code?.startsWith('REQUEST_')) return false;
  // Yetki arada alınmışsa önceki belirsiz ödemenin sonucunu 403 ile bilemeyiz.
  return error.status === 400 || error.status === 422 ||
    (error.status === 409 && error.code === 'DOCUMENT_NO_IN_USE') ||
    (!resuming && [404, 413, 429].includes(error.status)) ||
    (!resuming && (error.status === 403 || error.status === 409));
}

function ambiguous(error: unknown) {
  // Yanıt okunurken bağlantı koparsa JSON ayrıştırma hatası da gelebilir.
  return !(error instanceof ApiError) || error.status === 0 || error.status === 408 || error.status >= 500;
}

// Başarılı HTTP yanıtı tek başına kayıt kanıtı değil. Eksik gövdeyi de
// bağlantı kaybı gibi ele al ki yeni kayıt yerine aynı istek yinelensin.
export function confirmedFinancialRecord<T>(value: T, occurrenceId?: string): T {
  if (!value || typeof value !== 'object' || !('id' in value) || typeof value.id !== 'string' || !value.id.trim()
    || (occurrenceId !== undefined && (value.id !== occurrenceId || !('status' in value) || value.status !== 'PAID'))) {
    throw new ApiError(0, t('Kayıt doğrulanamadı'));
  }
  return value;
}

/** Bir tuşlama, bir kayıt. Belirsiz bir yanıtı ancak kişinin isteğiyle,
 * ilk gövde ve ilk anahtarla tekrar gönder. Dosya içeriği saklanmaz. */
export function useFinancialRecord<T>(options: Options<T>) {
  const { accountId, user, api, isCurrentSession } = useSession();
  const scope = JSON.stringify([accountId, user?.id]);
  const client = useQueryClient();
  const busy = useRef(false);
  const declined = useRef<Attempt<T> | null>(null);
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [unconfirmed, setUnconfirmed] = useState<Attempt<T> | null>(null);
  function refresh(attempt: Attempt<T>) {
    if (!attempt.current()) return;
    // Yanıt gelmişse geç yenilenen liste para kaydını yeniden göndermeye yol açmamalı.
    for (const key of attempt.options.invalidate) void client.invalidateQueries({ queryKey: [key] });
  }

  const request = useMutation({
    networkMode: 'always', retry: false, gcTime: 0,
    mutationFn: async (attempt: Attempt<T>) => {
      if (!attempt.current() || !recent(attempt.started)) {
        throw new ApiError(409, t('Kayıt doğrulanamadı'), 'REQUEST_EXPIRED');
      }
      const init = attempt.key ? { headers: { 'Idempotency-Key': attempt.key } } : undefined;
      if (attempt.key && attempt.options.beforeCreate) {
        await attempt.options.beforeCreate({ key: attempt.key, started: attempt.started }, attempt.body);
        if (!attempt.current() || !recent(attempt.started)) {
          throw new ApiError(409, t('Kayıt doğrulanamadı'), 'REQUEST_EXPIRED');
        }
      }
      const saved = await duringTransfer(() => attempt.options.write(api, attempt.body, init));
      if (attempt.key && saved == null) throw new ApiError(0, t('Kayıt doğrulanamadı'));
      return saved;
    },
    onSuccess: (_saved, attempt) => {
      if (!attempt.options.handlesRefresh) refresh(attempt);
    },
    onError: (error, attempt) => {
      if (!attempt.current()) return;
      const refused = rejected(error, !!attempt.options.resume || !!unconfirmed);
      if (refused) {
        declined.current = error instanceof ApiError && [404, 413, 429].includes(error.status) ? attempt : null;
        attempt.options.onRejected?.();
      }
      if (attempt.key && !mounted.current) {
        if (refused) reportRejectedRecord(client);
        else reportUnconfirmedRecord(client);
        refresh(attempt);
      }
    },
  });

  function send(attempt: Attempt<T>) {
    if (busy.current) return;
    busy.current = true;
    request.mutate(attempt, {
      onSuccess: (saved) => {
        busy.current = false;
        setUnconfirmed(null);
        if (!attempt.current()) return attempt.options.onClose();
        attempt.onSuccess(saved);
      },
      onError: (error) => {
        busy.current = false;
        const conflict = error instanceof ApiError && error.code?.startsWith('REQUEST_');
        const invalid = rejected(error, !!attempt.options.resume || !!unconfirmed);
        if (attempt.key && (conflict || ambiguous(error) || !attempt.current() || (!invalid && (unconfirmed || attempt.options.resume)))) {
          setUnconfirmed(attempt);
        } else {
          setUnconfirmed(null);
          attempt.onError?.();
        }
      },
    });
  }

  function mutate(body: Body, callbacks: Pick<Attempt<T>, 'onSuccess' | 'onError'>) {
    if (busy.current || unconfirmed) return;
    const prior = declined.current;
    declined.current = null;
    const repeat = options.resume ?? (prior?.key && prior.scope === scope && prior.current() && recent(prior.started)
      && JSON.stringify(prior.body) === JSON.stringify(body) ? prior : undefined);
    send({ ...callbacks, options, scope, current: isCurrentSession, started: repeat?.started ?? Date.now(),
      key: options.create ? repeat?.key ?? newOpId() : undefined,
      body: JSON.parse(JSON.stringify(body)) });
  }

  const sameScope = unconfirmed?.scope === scope && unconfirmed.current();
  const retryable = unconfirmed && sameScope && recent(unconfirmed.started)
    && (ambiguous(request.error) || (request.error instanceof ApiError && request.error.status === 429));
  const dialog = unconfirmed && (
    <Dialog open fullWidth maxWidth="xs" aria-labelledby="unconfirmed-title">
      <DialogTitle id="unconfirmed-title">{t('Kayıt doğrulanamadı')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Alert severity="warning">{retryable
            ? t('İlk istek kaydedilmiş olabilir. Tekrar denediğinizde aynı işlem numarası kullanılır. Yeni kayıt açmadan önce listeyi kontrol edin.')
            : t('Yeni kayıt açmadan önce işlemi yaptığınız hesaptaki listeyi kontrol edin.')}</Alert>
          {request.isPending ? <LinearProgress aria-label={t('Yükleniyor…')} /> :
            sameScope && request.error instanceof ApiError && <ErrorAlert error={request.error} />}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={request.isPending} onClick={() => {
          if (busy.current) return;
          refresh(unconfirmed);
          setUnconfirmed(null);
          request.reset();
          unconfirmed.options.onClose();
        }}>{t('Kapat')}</Button>
        {retryable && <Button variant="contained" disabled={request.isPending} onClick={() => send(unconfirmed)}>{t('Tekrar dene')}</Button>}
      </DialogActions>
    </Dialog>
  );

  return { mutate, inFlight: request.isPending, isPending: request.isPending || !!unconfirmed, error: request.error, dialog };
}
