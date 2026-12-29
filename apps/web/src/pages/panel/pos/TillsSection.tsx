/**
 * Şubenin kasaları (docs/sozlesme/cok-kasa.md): ekleme, ad, sıra, kaldırma ve cihazın hangi kasaya para yazdığı.
 * Tek kasalı şubede yalnız Ana kasa ve "Kasa ekle" görünür. Uç yoksa sunucu eskidir, bölüm çıkmaz.
 */
import AddIcon from '@mui/icons-material/Add';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, List, ListItem, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';

import { ApiError } from '../../../api/client';
import { ConfirmDialog, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { t } from '../../../i18n';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';

export interface Till { id: string; name: string; main: boolean; sortOrder: number; open: boolean; terminals: { id: string; name: string }[] }
const KEY = 'pos-tills';
/** Kasa adı ve cihaz bağı kasa özetinde ve terminal listesinde de görünür. */
const INVALIDATE = [KEY, 'pos-kasa', 'pos-kasa-ozet', 'pos-terminals'];

export function TillsSection({ branchId, canEdit }: { branchId: string; canEdit: boolean }) {
  const { api, accountId } = useSession();
  const url = `/pos-admin/drawers/${branchId}/tills`;
  const q = useQuery({ queryKey: [KEY, accountId, branchId], queryFn: () => api.get<{ limit: number; tills: Till[] }>(url), enabled: !!accountId, retry: false });
  const [editing, setEditing] = useState<Till | 'new' | null>(null);
  const [removing, setRemoving] = useState<Till | null>(null);
  const remove = useAccountMutation((a, id: string) => a.delete(`${url}/${id}`), INVALIDATE);
  const order = useAccountMutation(async (a, list: Till[]) => {
    try {
      for (const [i, x] of list.entries()) if (!x.main && x.sortOrder !== i) await a.patch(`${url}/${x.id}`, { sortOrder: i });
    } finally {
      // Yarıda kesilen sıralama da sunucudan yeniden okunur.
      void q.refetch();
    }
  }, INVALIDATE);
  const bind = useAccountMutation((a, v: { terminalId: string; till: Till }) => a.patch(`/pos/terminals/${v.terminalId}`, { drawerId: v.till.main ? null : v.till.id }), INVALIDATE);
  if (q.error instanceof ApiError && q.error.status === 404) return null;
  const tills = q.data?.tills ?? [];
  if (q.data && tills.length < 2 && !canEdit) return null;
  const many = tills.length > 1;
  const full = !!q.data && tills.length >= q.data.limit;
  const busy = order.isPending || remove.isPending || bind.isPending || q.isFetching;
  // Ada göre: cihaz taşınınca alanlar yer değiştirmez.
  const devices = tills.flatMap((x) => x.terminals.map((d) => ({ ...d, till: x }))).sort((x, y) => x.name.localeCompare(y.name) || x.id.localeCompare(y.id));
  // Ana kasa sunucuda hep ilk sıradadır; yalnız ötekiler yer değiştirir.
  const shift = (i: number, by: number) => {
    const next = [...tills];
    next.splice(i + by, 0, ...next.splice(i, 1));
    order.mutate(next);
  };
  return (
    <Box data-tour="f-kasa-kasalar">
      <SectionCard
        title={t('Şubedeki kasalar')}
        subtitle={many ? t('Para, onu alan cihazın kasasına yazılır. Her kasa ayrı açılır ve ayrı sayılır.') : t('Şubede ikinci bir para çekmecesi varsa buradan ekleyin; her kasa ayrı açılır ve ayrı sayılır.')}
        action={
          canEdit && q.data && (
            <Button variant="contained" sx={{ minHeight: 44 }} startIcon={<AddIcon />} disabled={full} onClick={() => setEditing('new')}>
              {t('Kasa ekle')}
            </Button>
          )
        }
      >
        <ErrorAlert error={q.error ?? order.error ?? bind.error} />
        {full && <Alert severity="info">{t('Bir şubede en çok {n} kasa olabilir.', { n: q.data!.limit })}</Alert>}
        {q.isPending ? (
          <Loading rows={2} />
        ) : (
          <List disablePadding aria-label={t('Şubedeki kasalar')}>
            {tills.map((x, i) => (
              <ListItem key={x.id} divider={i < tills.length - 1} disableGutters sx={{ flexWrap: 'wrap', gap: 1 }}>
                <Box sx={{ flex: '1 1 200px', minWidth: 0 }}>
                  <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
                    <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{x.name}</Typography>
                    <StatusBadge status={x.open ? 'ontrack' : 'locked'} label={x.open ? t('Kasa açık') : t('Kasa kapalı')} />
                  </Stack>
                  <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                    {x.terminals.length ? t('Cihazlar: {adlar}', { adlar: x.terminals.map((d) => d.name).join(', ') }) : t('Bağlı cihaz yok')}
                  </Typography>
                </Box>
                {canEdit && (
                  <Stack direction="row" spacing={0.5}>
                    {!x.main && tills.length > 2 && (
                      <>
                        <IconButton sx={{ width: 44, height: 44 }} disabled={busy || i <= 1} aria-label={t('{ad}: yukarı taşı', { ad: x.name })} onClick={() => shift(i, -1)}>
                          <ArrowUpwardIcon fontSize="small" />
                        </IconButton>
                        <IconButton sx={{ width: 44, height: 44 }} disabled={busy || i === tills.length - 1} aria-label={t('{ad}: aşağı taşı', { ad: x.name })} onClick={() => shift(i, 1)}>
                          <ArrowDownwardIcon fontSize="small" />
                        </IconButton>
                      </>
                    )}
                    <Button sx={{ minHeight: 44 }} aria-label={t('{ad}: adını değiştir', { ad: x.name })} onClick={() => setEditing(x)}>
                      {t('Düzenle')}
                    </Button>
                    {!x.main && (
                      <Button color="error" sx={{ minHeight: 44 }} disabled={busy} aria-label={t('{ad}: kaldır', { ad: x.name })} onClick={() => { remove.reset(); setRemoving(x); }}>
                        {t('Kaldır')}
                      </Button>
                    )}
                  </Stack>
                )}
              </ListItem>
            ))}
          </List>
        )}
        {many && canEdit && devices.length > 0 && (
          <Box sx={{ mt: 2 }}>
            <Typography component="h3" variant="subtitle2">{t('Cihazların kasası')}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{t('Cihazın aldığı para burada seçilen kasaya yazılır. Açık kasada para almış cihaz, o kasa kapanınca taşınır.')}</Typography>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(3, 1fr)' } }}>
              {devices.map((d) => (
                <TextField key={d.id} select fullWidth label={d.name} value={d.till.id} disabled={busy} onChange={(e) => { const till = tills.find((x) => x.id === e.target.value); if (till) bind.mutate({ terminalId: d.id, till }); }}>
                  {tills.map((x) => <MenuItem key={x.id} value={x.id}>{x.name}</MenuItem>)}
                </TextField>
              ))}
            </Box>
          </Box>
        )}
        {editing && <TillDialog url={url} current={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
        <ConfirmDialog
          open={!!removing}
          title={t('Kasayı kaldır')}
          text={removing ? t('{ad} kaldırılsın mı? Eski sayımları adıyla kalır; cihazları ve sayılmamış parası Ana kasaya geçer.', { ad: removing.name }) : ''}
          confirmLabel={t('Kaldır')}
          busy={remove.isPending}
          error={remove.error}
          onClose={() => setRemoving(null)}
          onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
        />
      </SectionCard>
    </Box>
  );
}

function TillDialog({ url, current, onClose }: { url: string; current: Till | null; onClose(): void }) {
  const [name, setName] = useState(current?.name ?? '');
  const save = useAccountMutation((api, value: string) => (current ? api.patch(`${url}/${current.id}`, { name: value }) : api.post(url, { name: value })), INVALIDATE);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() && !save.isPending) save.mutate(name.trim(), { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="kasa-baslik">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="kasa-baslik">{current ? t('Kasanın adını değiştir') : t('Kasa ekle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <TextField autoFocus fullWidth required margin="dense" label={t('Kasa adı')} placeholder={t('Örn. Bahçe kasası')} value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 40 } }} />
          {!current && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{t('Ekledikten sonra cihazlarını seçin. Seçilmeyen cihaz Ana kasada kalır.')}</Typography>}
        </DialogContent>
        <DialogActions>
          <Button sx={{ minHeight: 48 }} disabled={save.isPending} onClick={onClose}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" sx={{ minHeight: 48 }} disabled={save.isPending || !name.trim()}>{t('Kaydet')}</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
