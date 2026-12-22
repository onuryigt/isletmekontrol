import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Stack, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';

import type { Api, RequestInitExtra } from '../../api/client';
import { ErrorAlert } from '../../components/common';
import { t } from '../../i18n';
import { useSession } from '../../lib/session';
import { duringTransfer, reportMissingDocument } from './DocumentNotices';
import { confirmedFinancialRecord, type FinancialRetry, useFinancialRecord } from './useFinancialRecord';

type Body = Record<string, unknown>;
type Options<T> = {
  create?: boolean;
  resume?: FinancialRetry;
  beforeCreate?(retry: FinancialRetry, body: Body): void | Promise<void>;
  onRejected?(): void;
  write(api: Api, body: Body, init?: RequestInitExtra): Promise<T>;
  path(id: string): string;
  documentLink?(id: string): string;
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
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [pending, setPending] = useState<{ saved: T; file: File; scope: string } | null>(null);
  const [firstError, setFirstError] = useState<unknown>(null);

  // Düzenleme sonrası eski değerle yeniden açılmasın. Yalnızca formun
  // veri kaynağını bekle, diğer listelerin gecikmesi pencereyi tutmasın.
  async function refresh(config: Options<T>) {
    let source: Promise<void> | undefined;
    for (const key of config.invalidate) {
      const updating = client.invalidateQueries({ queryKey: [key] });
      if (key === config.waitFor) source = updating;
    }
    if (!source) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([source, new Promise<void>(resolve => { timer = setTimeout(resolve, 4000); })]);
    } finally {
      clearTimeout(timer);
    }
  }

  type Transfer = { id: string; file: File; config: Options<T>; current(): boolean };
  async function upload({ id, file, config, current }: Transfer) {
    if (!current()) throw new Error();
    const path = config.path(id);
    const form = new FormData();
    form.append('file', file);
    try {
      await api.upload(path, form);
    } catch (error) {
      if (current()) await refresh(config);
      if (!mounted.current && current()) {
        reportMissingDocument(client, { name: file.name, path, href: config.documentLink?.(id), invalidate: config.invalidate });
      }
      throw error;
    }
    if (current()) await refresh(config);
  }

  const attachment = useMutation({
    networkMode: 'always', retry: false, gcTime: 0,
    mutationFn: (value: Transfer) => duringTransfer(() => upload(value)),
  });

  // Kayıttan sonraki zorunlu adımlar formdan ayrı yürür. Pencere kapansa
  // da dosya gider. Ekrana özgü kapanış ise yalnız açık formda çalışır.
  const record = useFinancialRecord({
    create: !!options.create,
    resume: options.resume,
    beforeCreate: options.beforeCreate,
    onRejected: options.onRejected,
    invalidate: options.invalidate,
    handlesRefresh: true,
    onClose: options.onClose,
    write: async (api, body, init) => {
      const config = options;
      const current = isCurrentSession;
      const saved = await config.write(api, body, init);
      if (init) confirmedFinancialRecord(saved);
      if (current() && config.afterWrite) {
        try { await config.afterWrite(api, saved); } catch { /* Kayıt tamamlandı. Bağlama hatası ikinci kayıt açmamalı. */ }
      }
      if (current()) {
        try { config.onRecorded?.(saved); } catch { /* Yerel taslak hatası kaydı ve dosyayı tekrarlatmamalı. */ }
      }
      const file = latest.current.scope === scope ? latest.current.file : config.file;
      if (!current() || !file || !saved?.id) {
        if (current()) await refresh(config);
        return { saved, needsRetry: false };
      }
      if (mounted.current) setPending({ saved, file, scope });
      try {
        // İlk gönderim kayıtla aynı işlemde kalır. Kapanmış form adına
        // ikinci bir gözlemci açmak dosyayı bellekte tutuyordu.
        await upload({ id: saved.id, file, config, current });
        return { saved, needsRetry: false };
      } catch (e) {
        if (mounted.current && current()) setFirstError(e);
        return { saved, needsRetry: true };
      }
    },
  });

  function send(saved: T, file: File) {
    busy.current = true;
    setFirstError(null);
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
                <ErrorAlert error={attachment.error ?? firstError} />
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
                      setFirstError(null);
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
