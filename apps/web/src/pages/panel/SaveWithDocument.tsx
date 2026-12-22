import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Stack, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import type { Api } from '../../api/client';
import { ErrorAlert } from '../../components/common';
import { t } from '../../i18n';
import { useSession } from '../../lib/session';

type Body = Record<string, unknown>;
type Options<T> = {
  write(api: Api, body: Body): Promise<T>;
  path(id: string): string;
  invalidate: string[];
  file: File | null;
  onClose(): void;
  onRecorded?(saved: T): void;
  onDone(saved: T): void;
};

/** Mali kayıt onaylandıktan sonra aynı formdan artık yalnızca eki göndermek mümkün. */
export function useSaveWithDocument<T extends { id: string }>(options: Options<T>) {
  const { api, accountId, user } = useSession();
  const scope = JSON.stringify([accountId, user?.id]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const client = useQueryClient();
  const busy = useRef(false);
  const [pending, setPending] = useState<{ saved: T; file: File; scope: string } | null>(null);
  const refresh = () => {
    for (const key of options.invalidate) void client.invalidateQueries({ queryKey: [key] });
  };
  // Bağlantı geri geldiğinde başka bir oturumda sıradaki işlemi yürütme.
  const record = useMutation({
    networkMode: 'always', retry: false, gcTime: 0,
    mutationFn: (body: Body) => options.write(api, body),
    onSuccess: (saved) => {
      if (!options.file || !saved?.id || currentScope.current !== scope) refresh();
    },
  });
  const attachment = useMutation({
    networkMode: 'always', retry: false, gcTime: 0,
    mutationFn: async ({ id, file }: { id: string; file: File }) => {
      const form = new FormData();
      form.append('file', file);
      await api.upload(options.path(id), form);
    },
    onSettled: refresh,
  });

  function send(saved: T, file: File) {
    busy.current = true;
    attachment.mutate({ id: saved.id, file }, {
      onSuccess: () => currentScope.current === scope ? options.onDone(saved) : options.onClose(),
      onError: () => { busy.current = false; },
    });
  }

  function mutate(body: Body) {
    if (busy.current || pending) return;
    busy.current = true;
    const { file, onRecorded, onDone } = options;
    record.mutate(body, {
      onError: () => { busy.current = false; },
      onSuccess: (saved) => {
        if (currentScope.current !== scope) return options.onClose();
        onRecorded?.(saved);
        if (!file || !saved?.id) return onDone(saved);
        setPending({ saved, file, scope });
        send(saved, file);
      },
    });
  }

  const dialog = pending && (
    <Dialog open fullWidth maxWidth="xs" aria-labelledby="saved-attachment-title">
      <DialogTitle id="saved-attachment-title">{t('Kayıt tamamlandı')}</DialogTitle>
      <DialogContent>
        {pending.scope !== scope ? <Alert severity="warning">{t('Oturum değişti. Dosyayı kaydın bulunduğu hesaptan ekleyin.')}</Alert> : (
          <Stack spacing={2}>
            <Typography sx={{ overflowWrap: 'anywhere' }}>{pending.file.name}</Typography>
            {attachment.isPending ? <LinearProgress aria-label={t('Yükleniyor…')} /> : (
              <>
                <Alert severity="warning">{t('Dosya yüklenemedi. Tekrar denediğinizde yalnızca dosya gönderilir.')}</Alert>
                <ErrorAlert error={attachment.error} />
                <Button component="label" variant="outlined">
                  {t('Dosya seç')}
                  <input type="file" hidden accept="image/png,image/jpeg,image/webp,application/pdf" onChange={(e) => {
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
        <Button disabled={attachment.isPending} onClick={() => pending.scope === scope ? options.onDone(pending.saved) : options.onClose()}>{t('Kapat')}</Button>
        {pending.scope === scope && <Button variant="contained" disabled={attachment.isPending} onClick={() => {
          if (!busy.current) send(pending.saved, pending.file);
        }}>{t('Tekrar dene')}</Button>}
      </DialogActions>
    </Dialog>
  );

  return { mutate, error: record.error, isPending: record.isPending || !!pending, dialog };
}
