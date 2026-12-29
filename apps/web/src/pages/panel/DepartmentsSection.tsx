/** İşletmenin çalışma bölümleri: ekleme, ad, sıra, arşiv. */
import AddIcon from '@mui/icons-material/Add';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, List, ListItem, Stack, TextField, Typography } from '@mui/material';
import { type FormEvent, useState } from 'react';

import { ApiError } from '../../api/client';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../components/common';
import { SectionCard } from '../../components/ui';
import { t } from '../../i18n';
import { type Department, DEPARTMENT_NAME_MAX, DEPARTMENTS_INVALIDATE, useDepartments } from '../../lib/departments';
import { useAccountMutation } from '../../lib/queries';

export function DepartmentsSection({ businessId, canEdit }: { businessId: string; canEdit: boolean }) {
  const [archived, setArchived] = useState(false);
  const q = useDepartments(businessId, archived);
  const [editing, setEditing] = useState<Department | 'new' | null>(null);
  const [toArchive, setToArchive] = useState<Department | null>(null);
  const move = useAccountMutation((api, v: { id: string; to: 'archive' | 'restore' }) => api.post(`/departments/${v.id}/${v.to}`), DEPARTMENTS_INVALIDATE);
  // Yalnız sırası değişen satırlar yazılır; biri kesilirse liste sunucudan yeniden okunur.
  const order = useAccountMutation(async (api, list: Department[]) => {
    try {
      for (const [i, d] of list.entries()) if (d.sortOrder !== i) await api.patch(`/departments/${d.id}`, { sortOrder: i });
    } finally {
      void q.refetch();
    }
  }, DEPARTMENTS_INVALIDATE);
  if (q.error instanceof ApiError && q.error.status === 404) return null;
  const rows = q.data ?? [];
  const busy = move.isPending || order.isPending || q.isFetching;
  const shift = (i: number, by: number) => {
    const next = [...rows];
    next.splice(i + by, 0, ...next.splice(i, 1));
    order.mutate(next);
  };
  return (
    <Box data-tour="d-calisma-bolumleri">
      <SectionCard
        title={t('Çalışma bölümleri')}
        subtitle={t('Mutfak, servis gibi bölümler tanımlarsanız personel girişte bölümünü seçer ve çalışma saatleri bölüm bölüm ayrılır.')}
        action={
          <Stack direction="row" spacing={1}>
            <Button sx={{ minHeight: 44 }} onClick={() => setArchived(!archived)} aria-pressed={archived}>
              {archived ? t('Etkin bölümler|çalışma') : t('Arşiv')}
            </Button>
            {canEdit && !archived && (
              <Button variant="contained" sx={{ minHeight: 44 }} startIcon={<AddIcon />} onClick={() => setEditing('new')}>
                {t('Bölüm ekle|çalışma')}
              </Button>
            )}
          </Stack>
        }
      >
        <ErrorAlert error={q.error ?? order.error ?? (toArchive ? null : move.error)} />
        {q.isPending ? (
          <Loading rows={2} />
        ) : !rows.length ? (
          !q.error && (
            <EmptyState
              title={archived ? t('Arşivde bölüm yok') : t('Henüz çalışma bölümü yok')}
              text={archived ? t('Arşivlenen bölümler burada durur ve geri alınabilir.') : t('Bölüm tanımlamazsanız girişte bölüm sorulmaz.')}
            />
          )
        ) : (
          <List disablePadding aria-label={t('Çalışma bölümleri')}>
            {rows.map((d, i) => (
              <ListItem key={d.id} divider={i < rows.length - 1} disableGutters sx={{ flexWrap: 'wrap', gap: 1 }}>
                <Typography sx={{ flex: '1 1 140px', overflowWrap: 'anywhere' }}>{d.name}</Typography>
                {canEdit && (
                  <Stack direction="row" spacing={0.5}>
                    {archived ? (
                      <Button sx={{ minHeight: 44 }} disabled={busy} aria-label={t('{ad}: arşivden çıkar', { ad: d.name })} onClick={() => move.mutate({ id: d.id, to: 'restore' })}>
                        {t('Arşivden çıkar')}
                      </Button>
                    ) : (
                      <>
                        <IconButton sx={{ width: 44, height: 44 }} disabled={busy || i === 0} aria-label={t('{ad}: yukarı taşı', { ad: d.name })} onClick={() => shift(i, -1)}>
                          <ArrowUpwardIcon fontSize="small" />
                        </IconButton>
                        <IconButton sx={{ width: 44, height: 44 }} disabled={busy || i === rows.length - 1} aria-label={t('{ad}: aşağı taşı', { ad: d.name })} onClick={() => shift(i, 1)}>
                          <ArrowDownwardIcon fontSize="small" />
                        </IconButton>
                        <Button sx={{ minHeight: 44 }} aria-label={t('{ad}: adını değiştir', { ad: d.name })} onClick={() => setEditing(d)}>
                          {t('Düzenle')}
                        </Button>
                        <Button sx={{ minHeight: 44 }} aria-label={t('{ad}: arşivle', { ad: d.name })} onClick={() => { move.reset(); setToArchive(d); }}>
                          {t('Arşivle')}
                        </Button>
                      </>
                    )}
                  </Stack>
                )}
              </ListItem>
            ))}
          </List>
        )}
        {editing && <DepartmentDialog businessId={businessId} current={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
        <ConfirmDialog
          open={!!toArchive}
          title={t('Bölümü arşivle|çalışma')}
          text={toArchive ? t('{ad} arşivlensin mi? Yeni girişlerde seçilemez; eski kayıtlarda ve raporda adıyla kalır.', { ad: toArchive.name }) : ''}
          confirmLabel={t('Arşivle')}
          busy={move.isPending}
          error={move.error}
          onClose={() => setToArchive(null)}
          onConfirm={() => toArchive && move.mutate({ id: toArchive.id, to: 'archive' }, { onSuccess: () => setToArchive(null) })}
        />
      </SectionCard>
    </Box>
  );
}

function DepartmentDialog({ businessId, current, onClose }: { businessId: string; current: Department | null; onClose(): void }) {
  const [name, setName] = useState(current?.name ?? '');
  const save = useAccountMutation((api, value: string) => (current ? api.patch(`/departments/${current.id}`, { name: value }) : api.post('/departments', { businessId, name: value })), DEPARTMENTS_INVALIDATE);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() && !save.isPending) save.mutate(name.trim(), { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="bolum-baslik">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="bolum-baslik">{current ? t('Bölümün adını değiştir') : t('Bölüm ekle|çalışma')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <TextField autoFocus fullWidth required margin="dense" label={t('Bölüm adı|çalışma')} placeholder={t('Örn. Mutfak')} value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: DEPARTMENT_NAME_MAX } }} />
        </DialogContent>
        <DialogActions>
          <Button sx={{ minHeight: 48 }} disabled={save.isPending} onClick={onClose}>
            {t('Vazgeç')}
          </Button>
          <Button type="submit" variant="contained" sx={{ minHeight: 48 }} disabled={save.isPending || !name.trim()}>
            {t('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
