/**
 * Satış kataloğu, "Ek alanlar" sekmesi: işletmenin ürüne açtığı kendi alanları
 * (raf ömrü, tedarikçi kodu…). Yalnız panelde görünür; kasaya ve misafire gitmez.
 */
import AddIcon from '@mui/icons-material/Add';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { type FormEvent, useMemo, useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { ArchiveToggle } from '../../../components/table/ArchiveToggle';
import { SectionCard } from '../../../components/ui';
import { FIELD_KIND_LABEL, FIELD_VALUE_MAX, type FieldKind, ITEM_FIELDS_INVALIDATE, type ItemFieldsResponse, type MenuField } from '../../../lib/itemInfo';
import type { MenuAdmin } from '../../../lib/pos';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { t } from '../../../i18n';
import { useArchiveConfirm } from './CatalogSettings';
import { draggingSx, useSortable } from './Sortable';

type Row = ItemFieldsResponse['fields'][number];

export function ItemFieldsTab({ menu }: { menu: MenuAdmin }) {
  const businessId = menu.business.id;
  const q = useAccountQuery<ItemFieldsResponse>('pos-item-fields', `/pos/item-fields?businessId=${businessId}`, true, [businessId]);
  const [archive, setArchive] = useState(false);
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const confirm = useArchiveConfirm();
  const patch = useAccountMutation((api, v: { id: string; archived: boolean }) => api.patch(`/pos/item-fields/${v.id}`, { archived: v.archived }), ITEM_FIELDS_INVALIDATE);
  const reorder = useAccountMutation((api, ids: string[]) => api.put('/pos/item-fields/order', { businessId, ids }), ITEM_FIELDS_INVALIDATE);
  const data = q.data;
  const canEdit = !!data?.canEdit;
  const rows = useMemo(() => (data?.fields ?? []).filter((x) => x.archived === archive), [data, archive]);
  const sort = useSortable<Row>({ items: rows, getId: (x) => x.id, getLabel: (x) => x.name, onReorder: (ids) => reorder.mutateAsync(ids), disabled: !canEdit || archive });

  if (q.isPending) return <Loading />;
  if (!data) return <ErrorAlert error={q.error} />;
  const live = data.fields.filter((x) => !x.archived).length;
  const archived = data.fields.length - live;
  return (
    <SectionCard
      title={t('Ek alanlar')}
      subtitle={t('Ürüne kendi bilginizi ekleyin: tedarikçi kodu, raf ömrü, sözleşme bitişi. Yalnız panelde görünür; satış ekranına, fişe ve misafir menüsüne gitmez.')}
      action={canEdit ? <Button variant="contained" startIcon={<AddIcon />} disabled={live >= data.limit} onClick={() => setEditing('new')} sx={{ minHeight: 40 }}>{t('Alan ekle')}</Button> : undefined}
    >
      {(archived > 0 || archive) && <Box sx={{ mb: 1.5 }}><ArchiveToggle value={archive ? 'archived' : 'active'} onChange={(v) => setArchive(v === 'archived')} counts={{ active: live, archived }} activeLabel={t('Açık olanlar')} /></Box>}
      {live >= data.limit && <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{t('En çok {n} alan açılabilir. Yeni alan için birini arşivleyin.', { n: data.limit })}</Typography>}
      <ErrorAlert error={patch.error ?? reorder.error ?? q.error} />
      {rows.length === 0 ? (
        <EmptyState title={archive ? t('Arşivde alan yok') : t('Henüz ek alan yok')} text={!archive && canEdit ? t('İlk alanı ekleyin; ürün penceresinde doldurulur.') : undefined} />
      ) : (
        <>
          {canEdit && !archive && sort.live}
          <Stack component="ul" spacing={1} aria-label={t('Ek alanlar')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {sort.ordered.map((x) => (
              <Stack key={x.id} component="li" direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap {...sort.rowProps(x)} sx={{ p: 1, border: 1, borderColor: 'divider', borderRadius: 2, ...draggingSx }}>
                {canEdit && !archive && sort.handle(x)}
                <Box sx={{ flex: '1 1 160px', minWidth: 0 }}>
                  <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{x.name}</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                    {[t(FIELD_KIND_LABEL[x.kind]), x.options.join(', '), t('{adet} üründe dolu', { adet: x.itemCount })].filter(Boolean).join(' · ')}
                  </Typography>
                </Box>
                {canEdit && !archive && (
                  <>
                    <Button size="small" onClick={() => setEditing(x)} aria-label={t('{ad} alanını düzenle', { ad: x.name })} sx={{ minHeight: 40 }}>{t('Düzenle')}</Button>
                    <Button size="small" color="error" onClick={() => confirm.ask(x.name, () => patch.mutate({ id: x.id, archived: true }))} aria-label={t('{ad} alanını arşivle', { ad: x.name })} sx={{ minHeight: 40 }}>{t('Arşivle')}</Button>
                  </>
                )}
                {canEdit && archive && <Button size="small" disabled={patch.isPending} onClick={() => patch.mutate({ id: x.id, archived: false })} aria-label={t('{ad} alanını arşivden geri al', { ad: x.name })} sx={{ minHeight: 40 }}>{t('Geri al|arşiv')}</Button>}
              </Stack>
            ))}
          </Stack>
        </>
      )}
      {confirm.dialog}
      {editing && <FieldDialog businessId={businessId} kinds={data.kinds} field={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </SectionCard>
  );
}

function FieldDialog({ businessId, kinds, field, onClose }: { businessId: string; kinds: FieldKind[]; field: MenuField | null; onClose(): void }) {
  const [name, setName] = useState(field?.name ?? '');
  const [kind, setKind] = useState<FieldKind>(field?.kind ?? 'TEXT');
  const [text, setText] = useState(field?.options.join('\n') ?? '');
  const [problem, setProblem] = useState<{ name?: string; options?: string }>({});
  const save = useAccountMutation((api, body: object) => (field ? api.patch(`/pos/item-fields/${field.id}`, body) : api.post('/pos/item-fields', { businessId, kind, ...body })), ITEM_FIELDS_INVALIDATE);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const options = text.split('\n').map((x) => x.trim()).filter(Boolean);
    if (!name.trim()) return setProblem({ name: t('Alanın adını yazın.') });
    if (kind === 'CHOICE') {
      if (!options.length) return setProblem({ options: t('En az bir seçenek yazın.') });
      if (options.length > 50) return setProblem({ options: t('En çok 50 seçenek yazılabilir.') });
      if (options.some((o) => o.length > 60)) return setProblem({ options: t('Seçenek en çok 60 karakter olabilir.') });
    }
    setProblem({});
    const body = {
      ...(name.trim() !== field?.name ? { name: name.trim() } : {}),
      ...(kind === 'CHOICE' && options.join('\n') !== (field?.options.join('\n') ?? '') ? { options } : {}),
    };
    if (field && !Object.keys(body).length) return onClose();
    save.mutate(body, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-field-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-field-title">{field ? t('Alanı düzenle') : t('Alan ekle')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label={t('Alan adı')} value={name} onChange={(e) => setName(e.target.value)} required autoFocus error={!!problem.name} helperText={problem.name} slotProps={{ htmlInput: { maxLength: 40 } }} />
            <TextField select label={t('Tür')} value={kind} disabled={!!field} onChange={(e) => setKind(e.target.value as FieldKind)} helperText={field ? t('Tür sonradan değişmez.') : undefined}>
              {kinds.map((k) => <MenuItem key={k} value={k}>{t(FIELD_KIND_LABEL[k])}</MenuItem>)}
            </TextField>
            {kind === 'CHOICE' && (
              <TextField label={t('Seçenekler')} value={text} onChange={(e) => setText(e.target.value)} multiline minRows={3} maxRows={10} required error={!!problem.options}
                helperText={problem.options ?? t('Her satıra bir seçenek yazın. Listeden çıkardığınız seçenek, onu taşıyan üründe durur.')} />
            )}
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>{t('Kaydet')}</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** Ürün penceresinde ek alanların girişleri; `value` ekrandaki yazıdır. */
export function ItemFieldInputs({ fields, value, onChange }: { fields: MenuField[]; value: Record<string, string>; onChange(v: Record<string, string>): void }) {
  return (
    <Stack spacing={2} role="group" aria-label={t('Ek alanlar')}>
      {fields.map((f) => {
        const own = value[f.id] ?? '';
        const set = (v: string) => onChange({ ...value, [f.id]: v });
        if (f.kind === 'CHOICE') {
          return (
            <TextField key={f.id} select label={f.name} value={own} onChange={(e) => set(e.target.value)}>
              <MenuItem value="">{t('Seçilmedi')}</MenuItem>
              {own && !f.options.includes(own) && <MenuItem value={own} disabled>{own}</MenuItem>}
              {f.options.map((o) => <MenuItem key={o} value={o}>{o}</MenuItem>)}
            </TextField>
          );
        }
        return f.kind === 'DATE' ? (
          <TextField key={f.id} type="date" label={f.name} value={own} onChange={(e) => set(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        ) : (
          <TextField key={f.id} label={f.name} value={own} onChange={(e) => set(e.target.value)} slotProps={{ htmlInput: f.kind === 'NUMBER' ? { inputMode: 'decimal', maxLength: 20 } : { maxLength: FIELD_VALUE_MAX } }} />
        );
      })}
    </Stack>
  );
}
