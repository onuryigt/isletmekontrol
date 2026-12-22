import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Stack } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { ApiError, type Api, type RequestInitExtra } from '../../api/client';
import { ErrorAlert } from '../../components/common';
import { t } from '../../i18n';
import { useSession } from '../../lib/session';
import { newOpId } from '../pos/posApi';
import { duringTransfer } from './DocumentNotices';

type Body = Record<string, unknown>;
type Options<T> = {
  create: boolean;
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
function recent(started: number) {
  const age = Date.now() - started;
  return age >= 0 && age < 29 * 86_400_000;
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
 * ilk gövde ve ilk anahtarla tekrar gönder. Formu veya dosyayı saklama alanına yazma. */
export function useFinancialRecord<T>(options: Options<T>) {
  const { accountId, user, api, isCurrentSession } = useSession();
  const scope = JSON.stringify([accountId, user?.id]);
  const client = useQueryClient();
  const busy = useRef(false);
  const [unconfirmed, setUnconfirmed] = useState<Attempt<T> | null>(null);
  async function refresh(attempt: Attempt<T>) {
    if (!attempt.current()) return;
    // Yanıt gelmişse geç yenilenen liste para kaydını yeniden göndermeye yol açmamalı.
    const pending = attempt.options.invalidate.map(key => client.invalidateQueries({ queryKey: [key] }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([Promise.allSettled(pending), new Promise<void>(resolve => { timer = setTimeout(resolve, 4000); })]);
    } finally {
      clearTimeout(timer);
    }
  }

  const request = useMutation({
    networkMode: 'always', retry: false, gcTime: 0,
    mutationFn: async (attempt: Attempt<T>) => {
      if (!attempt.current() || !recent(attempt.started)) {
        throw new ApiError(409, t('Kayıt doğrulanamadı'), 'REQUEST_EXPIRED');
      }
      const init = attempt.key ? { headers: { 'Idempotency-Key': attempt.key } } : undefined;
      const saved = await duringTransfer(() => attempt.options.write(api, attempt.body, init));
      if (attempt.key && saved == null) throw new ApiError(0, t('Kayıt doğrulanamadı'));
      return saved;
    },
    onSuccess: async (_saved, attempt) => {
      if (!attempt.options.handlesRefresh) await refresh(attempt);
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
        if (attempt.key && (unconfirmed || conflict || ambiguous(error) || !attempt.current())) {
          setUnconfirmed(attempt);
        } else {
          attempt.onError?.();
        }
      },
    });
  }

  function mutate(body: Body, callbacks: Pick<Attempt<T>, 'onSuccess' | 'onError'>) {
    if (busy.current || unconfirmed) return;
    send({ ...callbacks, options, scope, current: isCurrentSession, started: Date.now(), key: options.create ? newOpId() : undefined,
      body: JSON.parse(JSON.stringify(body)) });
  }

  const sameScope = unconfirmed?.scope === scope && unconfirmed.current();
  const retryable = unconfirmed && sameScope && recent(unconfirmed.started) && ambiguous(request.error);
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
          void refresh(unconfirmed);
          unconfirmed.options.onClose();
        }}>{t('Kapat')}</Button>
        {retryable && <Button variant="contained" disabled={request.isPending} onClick={() => send(unconfirmed)}>{t('Tekrar dene')}</Button>}
      </DialogActions>
    </Dialog>
  );

  return { mutate, inFlight: request.isPending, isPending: request.isPending || !!unconfirmed, error: request.error, dialog };
}
