import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Stack, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import type { Api, RequestInitExtra } from '../../api/client';
import { ErrorAlert } from '../../components/common';
import { t } from '../../i18n';
import { useSession } from '../../lib/session';

import { useFinancialRecord } from './useFinancialRecord';

type Body = Record<string, unknown>;
type Options<T> = {
  create?: boolean;
  write(api: Api, body: Body, init?: RequestInitExtra): Promise<T>;
  path(id: string): string;
  invalidate: string[];
  waitFor?: string;
  afterWrite?(api: Api, saved: T): Promise<void>;
  file: File | null;
  onClose(): void;
  onRecorded?(saved: T): void;
  onDone(saved: T): void;
};

/** Mali kayıt onaylandıktan sonra aynı formdan artık yalnızca eki göndermek mümkün. */
export function useSaveWithDocument<T extends { id: string }>(options: Options<T>) {
  const { api, accountId, user, isCurrentSession } = useSession();
  const scope = JSON.stringify([accountId, user?.id]);
  const latest = useRef({ scope, file: options.file });
  latest.current = { scope, file: options.file };
  const client = useQueryClient();
  const busy = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ saved: T; file: File; scope: string } | null>(null);

  // Düzenleme sonrası eski değerle yeniden açılmasın. Yalnızca formun
  // veri kaynağını bekle, diğer listelerin gecikmesi pencereyi tutmasın.
  async function refresh(config: Options<T>) {
    let source: Promise<void> | undefined;
    for (const key of config.invalidate) {
      const updating = client.invalidateQueries({ queryKey: [key] });
      if (key === config.waitFor) source = updating;
    }
    await source;
  }

  const attachment = useMutation({
    networkMode: 'always', retry: false, gcTime: 0,
    mutationFn: async ({ id, file, config, current }: { id: string; file: File; config: Options<T>; current(): boolean }) => {
      if (!current()) throw new Error();
      const form = new FormData();
      form.append('file', file);
      await api.upload(config.path(id), form);
    },
    onSettled: (_, __, { config }) => refresh(config),
  });

  // Kayıttan sonraki zorunlu adımlar formdan ayrı yürür. Pencere kapansa
  // da dosya gider. Ekrana özgü kapanış ise yalnız açık formda çalışır.
  const record = useFinancialRecord({
    create: !!options.create,
    invalidate: options.invalidate,
    handlesRefresh: true,
    onClose: options.onClose,
    write: async (api, body, init) => {
      const config = options;
      const current = isCurrentSession;
      const saved = await config.write(api, body, init);
      if (init && !saved?.id) throw new Error(t('Kayıt doğrulanamadı'));
      if (current() && config.afterWrite) {
        try { await config.afterWrite(api, saved); } catch { /* Kayıt tamamlandı. Bağlama hatası ikinci kayıt açmamalı. */ }
      }
      if (current()) {
        try { config.onRecorded?.(saved); } catch { /* Yerel taslak hatası kaydı ve dosyayı tekrarlatmamalı. */ }
      }
      const file = latest.current.scope === scope ? latest.current.file : config.file;
      if (!current() || !file || !saved?.id) {
        await refresh(config);
        return { saved, needsRetry: false };
      }
      setPending({ saved, file, scope });
      try {
        await attachment.mutateAsync({ id: saved.id, file, config, current });
        return { saved, needsRetry: false };
      } catch {
        return { saved, needsRetry: true };
      }
    },
  });

  function send(saved: T, file: File) {
    busy.current = true;
    attachment.mutate({ id: saved.id, file, config: options, current: isCurrentSession }, {
      onSuccess: () => isCurrentSession() ? options.onDone(saved) : options.onClose(),
      onError: () => { busy.current = false; },
    });
  }

  function mutate(body: Body) {
    if (busy.current || pending) return;
    busy.current = true;
    record.mutate(body, {
      onError: () => { busy.current = false; },
      onSuccess: ({ saved, needsRetry }) => {
        if (needsRetry) { busy.current = false; return; }
        if (!isCurrentSession()) return options.onClose();
        options.onDone(saved);
      },
    });
  }

  const isPending = record.isPending || !!pending;
  const uploading = record.inFlight || attachment.isPending;
  // Aktarım sürerken sekmeyi koru. Dosya reddedilmişse kayıt tamamlandı,
  // ekrandaki uyarı ve dosyayı yeniden seçme seçeneği yeterli.
  useEffect(() => {
    if (!uploading) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [uploading]);

  const dialog = pending && (
    <Dialog open fullWidth maxWidth="xs" aria-labelledby="saved-attachment-title">
      <DialogTitle id="saved-attachment-title">{t('Kayıt tamamlandı')}</DialogTitle>
      <DialogContent>
        {pending.scope !== scope ? <Alert severity="warning">{t('Oturum değişti. Dosyayı kaydın bulunduğu hesaptan ekleyin.')}</Alert> : (
          <Stack spacing={2}>
            <Typography sx={{ overflowWrap: 'anywhere' }}>{pending.file.name}</Typography>
            {uploading ? <LinearProgress aria-label={t('Yükleniyor…')} /> : (
              <>
                <Alert severity="warning">{t('Dosya yüklenemedi. Tekrar denediğinizde yalnızca dosya gönderilir.')}</Alert>
                <ErrorAlert error={attachment.error} />
                <Button component="label" variant="outlined" onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!e.repeat) input.current?.click();
                  }
                }}>
                  {t('Dosya seç')}
                  <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp,application/pdf" onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      attachment.reset();
                      setPending({ ...pending, file });
                    }
                  }} />
                </Button>
              </>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button disabled={uploading} onClick={() => pending.scope === scope ? options.onDone(pending.saved) : options.onClose()}>{t('Kapat')}</Button>
        {pending.scope === scope && <Button variant="contained" disabled={uploading} onClick={() => {
          if (!busy.current) send(pending.saved, pending.file);
        }}>{t('Tekrar dene')}</Button>}
      </DialogActions>
    </Dialog>
  );

  return { mutate, error: record.error, isPending, dialog: record.dialog ?? dialog };
}
