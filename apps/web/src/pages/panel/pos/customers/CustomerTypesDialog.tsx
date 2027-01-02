/** İşletmenin müşteri türleri: ekleme, ad, sıra, kaldırma; türe bağlanmamış eski adları tek dokunuşla türe çevirme. */
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, List, ListItem, Stack, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../../components/common';
import { useNarrowScreen } from '../../../../components/ResponsiveTable';
import { t } from '../../../../i18n';
import { fmtMoney, fmtNumber } from '../../../../lib/format';
import { useAccountMutation } from '../../../../lib/queries';
import { useSession } from '../../../../lib/session';
import type { CustomerType, CustomerTypes, TypeResults } from './cards';

export const TYPES_KEY = 'pos-customer-types';
const URL = '/pos/customer-types';
const touch = { minHeight: 44 };

export function useCustomerTypes(businessId: string | undefined, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: [TYPES_KEY, accountId, businessId], queryFn: () => api.get<CustomerTypes>(`${URL}?businessId=${businessId}`), enabled: enabled && !!accountId && !!businessId, retry: false });
}

/** Türün müşterileri bu ay ne yaptı; iki dönemde de gelen yoksa tek cümle. */
function TypeResult({ data, typeId }: { data: TypeResults; typeId: string | null }) {
  const r = data.types.find((x) => x.typeId === typeId);
  const line = (text: string) => <Typography variant="body2" color="text.secondary">{text}</Typography>;
  if (!r) return line(t('Son {n} günde gelen yok.', { n: data.days * 2 }));
  const money = (n: number) => fmtMoney(n, data.currency);
  return (
    <>
      {line(r.orders ? t('Son {n} gün: {gelen} müşteri, {siparis} sipariş, {tutar}. Sipariş başına {ortalama}.', { n: data.days, gelen: fmtNumber(r.came), siparis: fmtNumber(r.orders), tutar: money(r.spend), ortalama: money(Math.round(r.spend / r.orders)) })
        : t('Son {n} günde gelen yok.', { n: data.days }))}
      {line(t('Önceki {n} gün: {gelen} müşteri, {tutar}.', { n: data.days, gelen: fmtNumber(r.cameBefore), tutar: money(r.spendBefore) }))}
      {r.gone > 0 && line(t('Önceki dönemde gelip bu dönemde gelmeyen: {n}', { n: fmtNumber(r.gone) }))}
    </>
  );
}

export function CustomerTypesDialog({ businessId, onClose }: { businessId: string; onClose(): void }) {
  const narrow = useNarrowScreen();
  const q = useCustomerTypes(businessId);
  const { api, accountId } = useSession();
  // Tür eklenip çıkarılınca sonuç da yenilenir: anahtar listeninkiyle başlar.
  const result = useQuery({ queryKey: [TYPES_KEY, accountId, businessId, 'results'], queryFn: () => api.get<TypeResults>(`${URL}/results?businessId=${businessId}`), enabled: !!q.data?.results, retry: false });
  const untyped = result.data?.types.some((x) => x.typeId === null);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [removing, setRemoving] = useState<CustomerType | null>(null);
  const add = useAccountMutation((api, value: string) => api.post(URL, { businessId, name: value }), [TYPES_KEY]);
  const rename = useAccountMutation((api, v: { id: string; name: string }) => api.put(`${URL}/${v.id}`, { name: v.name }), [TYPES_KEY]);
  const remove = useAccountMutation((api, id: string) => api.delete(`${URL}/${id}`), [TYPES_KEY]);
  const order = useAccountMutation(async (api, list: CustomerType[]) => {
    try {
      for (const [i, x] of list.entries()) if (x.sortOrder !== i) await api.put(`${URL}/${x.id}`, { name: x.name, sortOrder: i });
    } finally {
      // Yarıda kesilen sıralama da sunucudan yeniden okunur.
      void q.refetch();
    }
  }, [TYPES_KEY]);
  const types = q.data?.types ?? [];
  const busy = add.isPending || rename.isPending || remove.isPending || order.isPending || q.isFetching;
  const shift = (i: number, by: number) => {
    const next = [...types];
    next.splice(i + by, 0, ...next.splice(i, 1));
    order.mutate(next);
  };
  const people = (n: number) => t('Müşteri sayısı: {n}', { n });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() && !busy) add.mutate(name.trim(), { onSuccess: () => setName('') });
  };
  return (
    <Dialog open onClose={(add.isPending || rename.isPending || remove.isPending || order.isPending) ? undefined : onClose} maxWidth="sm" fullWidth fullScreen={narrow} aria-labelledby="customer-types-title">
      <DialogTitle id="customer-types-title">{t('Müşteri türleri')}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">{t('Türler işletmenin bütün şubelerinde ortaktır. Kampanyayı yalnız seçtiğiniz türlere açabilirsiniz.')}</Typography>
          <Stack component="form" onSubmit={submit} direction={{ xs: 'column', sm: 'row' }} spacing={1} noValidate>
            <TextField fullWidth label={t('Yeni tür')} placeholder={t('Örn. Site sakini')} value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 35 } }} />
            <Button type="submit" variant="contained" sx={{ ...touch, flexShrink: 0 }} disabled={busy || !name.trim()}>{t('Ekle')}</Button>
          </Stack>
          <ErrorAlert error={add.error ?? order.error ?? (editing ? null : rename.error)} />
          {q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !q.data ? <Loading rows={3} /> : !types.length ? <EmptyState title={t('Henüz müşteri türü yok')} /> : (
            <List disablePadding aria-label={t('Müşteri türleri')}>
              {types.map((x, i) => (
                <ListItem key={x.id} divider={i < types.length - 1} disableGutters sx={{ flexWrap: 'wrap', gap: 1 }}>
                  {editing?.id === x.id ? (
                    <Stack component="form" noValidate spacing={1} sx={{ width: '100%' }} onSubmit={(e) => { e.preventDefault(); if (editing.name.trim() && !busy) rename.mutate({ id: x.id, name: editing.name.trim() }, { onSuccess: () => setEditing(null) }); }}>
                      <ErrorAlert error={rename.error} />
                      <TextField autoFocus fullWidth label={t('Tür adı')} value={editing.name} onChange={(e) => setEditing({ id: x.id, name: e.target.value })} helperText={t('Yeni ad bu türdeki bütün müşterilerde görünür.')} slotProps={{ htmlInput: { maxLength: 35 } }} />
                      <Stack direction="row" spacing={1} justifyContent="flex-end">
                        <Button sx={touch} disabled={rename.isPending} onClick={() => setEditing(null)}>{t('Vazgeç')}</Button>
                        <Button type="submit" variant="contained" sx={touch} disabled={busy || !editing.name.trim()}>{t('Kaydet')}</Button>
                      </Stack>
                    </Stack>
                  ) : (
                    <>
                      <Box sx={{ flex: '1 1 160px', minWidth: 0 }}>
                        <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{x.name}</Typography>
                        <Typography variant="body2" color="text.secondary">{people(x.customers)}</Typography>
                        {result.data && <TypeResult data={result.data} typeId={x.id} />}
                      </Box>
                      <Stack direction="row" spacing={0.5}>
                        {types.length > 1 && (
                          <>
                            <IconButton sx={{ width: 44, height: 44 }} disabled={busy || i === 0} aria-label={t('{ad}: yukarı taşı', { ad: x.name })} onClick={() => shift(i, -1)}><ArrowUpwardIcon fontSize="small" /></IconButton>
                            <IconButton sx={{ width: 44, height: 44 }} disabled={busy || i === types.length - 1} aria-label={t('{ad}: aşağı taşı', { ad: x.name })} onClick={() => shift(i, 1)}><ArrowDownwardIcon fontSize="small" /></IconButton>
                          </>
                        )}
                        <Button sx={touch} aria-label={t('{ad}: adını değiştir', { ad: x.name })} onClick={() => { rename.reset(); setEditing({ id: x.id, name: x.name }); }}>{t('Düzenle')}</Button>
                        <Button color="error" sx={touch} disabled={busy} aria-label={t('{ad}: kaldır', { ad: x.name })} onClick={() => { remove.reset(); setRemoving(x); }}>{t('Kaldır')}</Button>
                      </Stack>
                    </>
                  )}
                </ListItem>
              ))}
            </List>
          )}
          {!!types.length && result.isError && <ErrorAlert error={result.error} onRetry={() => void result.refetch()} />}
          {!!types.length && result.data && (
            <Box component="section" aria-label={t('Türü olmayan müşteriler')}>
              {untyped && <><Typography component="h3" variant="subtitle2">{t('Türü olmayan müşteriler')}</Typography><TypeResult data={result.data} typeId={null} /></>}
              <Typography variant="caption" color="text.secondary">{t('Yalnız müşterisi bilinen ödenmiş adisyonlar sayılır, iade düşülür. Müşteriler şimdiki türlerine göre ayrılır.')}</Typography>
            </Box>
          )}
          {!!q.data?.freeTexts.length && (
            <Box>
              <Typography component="h3" variant="subtitle2">{t('Türe bağlı olmayan adlar')}</Typography>
              <Typography variant="body2" color="text.secondary">{t('Eskiden elle yazılmış tipler. Türe çevirince o müşteriler türe bağlanır.')}</Typography>
              <List disablePadding aria-label={t('Türe bağlı olmayan adlar')}>
                {q.data.freeTexts.map((x) => (
                  <ListItem key={x.name} disableGutters sx={{ gap: 1 }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ overflowWrap: 'anywhere' }}>{t(x.name)}</Typography>
                      <Typography variant="body2" color="text.secondary">{people(x.customers)}</Typography>
                    </Box>
                    <Button sx={touch} disabled={busy} aria-label={t('{ad}: türe çevir', { ad: x.name })} onClick={() => add.mutate(x.name)}>{t('Türe çevir')}</Button>
                  </ListItem>
                ))}
              </List>
            </Box>
          )}
        </Stack>
      </DialogContent>
      <DialogActions><Button sx={touch} onClick={onClose} disabled={add.isPending || rename.isPending || remove.isPending || order.isPending}>{t('Kapat')}</Button></DialogActions>
      <ConfirmDialog
        open={!!removing}
        title={t('Müşteri türü kaldırılsın mı?')}
        text={removing ? t('{ad} listeden kalkar. Müşterilerde adı yazı olarak kalır.', { ad: removing.name }) : ''}
        confirmLabel={t('Kaldır')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
      />
    </Dialog>
  );
}
