/**
 * Satış kataloğu, "Etiketler" sekmesi: işletmenin ürün etiketleri (vegan,
 * acılı, yeni…). Misafir menüsünde süzgeç, panelde ürün listesi süzgeci olur.
 */
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import AddIcon from '@mui/icons-material/Add';
import {
  Accordion, AccordionDetails, AccordionSummary, Autocomplete, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  FormControlLabel, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { type FormEvent, useId, useMemo, useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { ArchiveToggle } from '../../../components/table/ArchiveToggle';
import { SectionCard } from '../../../components/ui';
import { ITEM_TAG_MAX, ITEM_TAGS_INVALIDATE, type ItemTag, type ItemTagsResponse, languageName, type MenuTag, namesPayload } from '../../../lib/itemInfo';
import type { MenuAdmin } from '../../../lib/pos';
import { matchesCatalogSearch } from '../../../lib/posD1b';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { t } from '../../../i18n';
import { useArchiveConfirm } from './CatalogSettings';
import { draggingSx, useSortable } from './Sortable';

/** Ürün seçim penceresinde bir kerede çizilen satır. */
const PICK_MAX = 200;

export function ItemTagsTab({ menu }: { menu: MenuAdmin }) {
  const businessId = menu.business.id;
  const q = useAccountQuery<ItemTagsResponse>('pos-item-tags', `/pos/item-tags?businessId=${businessId}`, true, [businessId]);
  const [archive, setArchive] = useState(false);
  const [editing, setEditing] = useState<ItemTag | 'new' | null>(null);
  const [picking, setPicking] = useState<ItemTag | null>(null);
  const confirm = useArchiveConfirm();
  const patch = useAccountMutation((api, v: { id: string; body: object }) => api.patch(`/pos/item-tags/${v.id}`, v.body), ITEM_TAGS_INVALIDATE);
  const add = useAccountMutation((api, p: { name: string; group: string }) => api.post('/pos/item-tags', { businessId, name: p.name, group: p.group }), ITEM_TAGS_INVALIDATE);
  const reorder = useAccountMutation((api, ids: string[]) => api.put('/pos/item-tags/order', { businessId, ids }), ITEM_TAGS_INVALIDATE);
  const data = q.data;
  const canEdit = !!data?.canEdit;
  const rows = useMemo(() => (data?.tags ?? []).filter((x) => x.archived === archive), [data, archive]);
  const sort = useSortable<ItemTag>({ items: rows, getId: (x) => x.id, getLabel: (x) => x.name, onReorder: (ids) => reorder.mutateAsync(ids), disabled: !canEdit || archive });

  if (q.isPending) return <Loading />;
  if (!data) return <ErrorAlert error={q.error} />;
  const live = data.tags.filter((x) => !x.archived).length;
  const archived = data.tags.length - live;
  return (
    <SectionCard
      title={t('Etiketler')}
      subtitle={t('Ürünleri "vegan", "acılı" ya da "yeni" gibi etiketleyin. Misafir QR menüde etikete göre süzer; siz de ürün listesini etikete göre daraltırsınız.')}
      action={canEdit ? <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')} sx={{ minHeight: 40 }}>{t('Etiket ekle')}</Button> : undefined}
    >
      {canEdit && data.presets.length > 0 && !archive && (
        <Box sx={{ mb: 2 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 0.75 }}>{t('Hazır etiketler. Dokununca eklenir, çevirileri hazır gelir:')}</Typography>
          <Stack direction="row" gap={0.75} flexWrap="wrap">
            {data.presets.map((p) => (
              <Chip key={p.name} label={p.name} variant="outlined" icon={<AddIcon />} disabled={add.isPending} aria-label={t('{ad} etiketini ekle', { ad: p.name })} onClick={() => add.mutate({ name: p.name, group: p.group })} />
            ))}
          </Stack>
        </Box>
      )}
      {(archived > 0 || archive) && <Box sx={{ mb: 1.5 }}><ArchiveToggle value={archive ? 'archived' : 'active'} onChange={(v) => setArchive(v === 'archived')} counts={{ active: live, archived }} activeLabel={t('Açık olanlar')} /></Box>}
      <ErrorAlert error={patch.error ?? add.error ?? reorder.error ?? q.error} />
      {rows.length === 0 ? (
        <EmptyState title={archive ? t('Arşivde etiket yok') : t('Henüz etiket yok')} text={archive ? undefined : canEdit ? t('Hazır etiketlerden birini seçin ya da kendi etiketinizi ekleyin.') : undefined} />
      ) : (
        <>
          {canEdit && !archive && sort.live}
          <Stack component="ul" spacing={1} aria-label={t('Etiketler')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {sort.ordered.map((x) => (
              <Stack key={x.id} component="li" direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap {...sort.rowProps(x)} sx={{ p: 1, border: 1, borderColor: 'divider', borderRadius: 2, ...draggingSx }}>
                {canEdit && !archive && sort.handle(x)}
                <Box sx={{ flex: '1 1 160px', minWidth: 0 }}>
                  <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{x.name}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {[x.group, t('{adet} ürün', { adet: x.itemCount }), !canEdit && x.quick ? t('Hızlı süzgeç') : ''].filter(Boolean).join(' · ')}
                  </Typography>
                </Box>
                {canEdit && !archive && (
                  <>
                    <FormControlLabel
                      control={<Switch checked={x.quick} disabled={patch.isPending} onChange={(e) => patch.mutate({ id: x.id, body: { quick: e.target.checked } })} slotProps={{ input: { 'aria-label': t('{ad}: hızlı süzgeç', { ad: x.name }) } }} />}
                      label={t('Hızlı süzgeç')}
                    />
                    <Button size="small" onClick={() => setPicking(x)} aria-label={t('{ad} etiketinin ürünleri', { ad: x.name })} sx={{ minHeight: 40 }}>{t('Ürünler')}</Button>
                    <Button size="small" onClick={() => setEditing(x)} aria-label={t('{ad} etiketini düzenle', { ad: x.name })} sx={{ minHeight: 40 }}>{t('Düzenle')}</Button>
                    <Button size="small" color="error" onClick={() => confirm.ask(x.name, () => patch.mutate({ id: x.id, body: { archived: true } }))} aria-label={t('{ad} etiketini arşivle', { ad: x.name })} sx={{ minHeight: 40 }}>{t('Arşivle')}</Button>
                  </>
                )}
                {canEdit && archive && <Button size="small" disabled={patch.isPending} onClick={() => patch.mutate({ id: x.id, body: { archived: false } })} aria-label={t('{ad} etiketini arşivden geri al', { ad: x.name })} sx={{ minHeight: 40 }}>{t('Geri al|arşiv')}</Button>}
              </Stack>
            ))}
          </Stack>
          {!archive && <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>{t('Hızlı süzgeç, misafir menüsünün üstünde düğme olarak görünür; en çok {n} etiket seçilebilir.', { n: data.limits.quick })}</Typography>}
        </>
      )}
      {confirm.dialog}
      {editing && <TagDialog businessId={businessId} languages={data.languages} groups={[...new Set(data.tags.flatMap((x) => (x.group ? [x.group] : [])))]} tag={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {picking && <TagItemsDialog menu={menu} tag={picking} onClose={() => setPicking(null)} />}
    </SectionCard>
  );
}

/** Çeviriler: kayıtlı olanlar yalnız ad aynıyken geçerlidir, ad değişince yalnız bu pencerede yazılanlar kalır. */
function useNames(before: string | null | undefined, saved: Record<string, string> | undefined, now: string) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const old = saved ?? {};
  const key = (v: string) => v.trim().toLocaleLowerCase('tr');
  const stale = !!before && !!now.trim() && key(now) !== key(before) && Object.keys(old).length > 0;
  const value = stale ? typed : { ...old, ...typed };
  // Sunucu listeyi tam yazar: ad değiştiyse eski çeviriler boş listeyle de olsa silinir.
  const payload = stale ? (namesPayload(value, {}) ?? {}) : namesPayload(value, old);
  return { stale, value, payload, set: (lang: string, text: string) => setTyped((s) => ({ ...s, [lang]: text })) };
}

function Names({ label, noun, languages, names }: { label: string; noun: string; languages: string[]; names: ReturnType<typeof useNames> }) {
  const { value } = names;
  const id = useId();
  const n = languages.filter((l) => value[l]?.trim()).length;
  return (
    <Box>
    <Accordion disableGutters variant="outlined" slotProps={{ transition: { unmountOnExit: true } }} sx={{ borderRadius: 2, '&:before': { display: 'none' } }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />} id={`${id}-h`} aria-controls={`${id}-p`}>
        <Typography>{t('{alan}: diğer diller', { alan: label })}{n ? ` (${n})` : ''}</Typography>
      </AccordionSummary>
      <AccordionDetails id={`${id}-p`}>
        <Stack spacing={1.5}>
          {languages.map((l) => (
            <TextField key={l} size="small" label={`${languageName(l)} ${noun}`} value={value[l] ?? ''} onChange={(e) => names.set(l, e.target.value)} slotProps={{ htmlInput: { maxLength: 40, lang: l } }} />
          ))}
        </Stack>
      </AccordionDetails>
    </Accordion>
    {names.stale && <Typography variant="body2" color="text.secondary" role="status" sx={{ mt: 0.75 }}>{t('Ad değişti; eski çeviriler silinir. Yeni adın çevirilerini yazın.')}</Typography>}
    </Box>
  );
}

function TagDialog({ businessId, languages, groups, tag, onClose }: { businessId: string; languages: string[]; groups: string[]; tag: ItemTag | null; onClose(): void }) {
  const [name, setName] = useState(tag?.name ?? '');
  const [group, setGroup] = useState(tag?.group ?? '');
  const [quick, setQuick] = useState(tag?.quick ?? false);
  const names = useNames(tag?.name, tag?.nameI18n, name);
  const groupNames = useNames(tag?.group, tag?.groupI18n, group);
  const [problem, setProblem] = useState('');
  const save = useAccountMutation((api, body: object) => (tag ? api.patch(`/pos/item-tags/${tag.id}`, body) : api.post('/pos/item-tags', { businessId, ...body })), ITEM_TAGS_INVALIDATE);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setProblem(t('Etiketin adını yazın.'));
    setProblem('');
    const nameI18n = names.payload;
    const groupI18n = group.trim() ? groupNames.payload : null;
    const body = {
      ...(name.trim() !== tag?.name ? { name: name.trim() } : {}),
      ...(group.trim() !== (tag?.group ?? '') ? { group: group.trim() || null } : {}),
      ...(quick !== (tag?.quick ?? false) ? { quick } : {}),
      ...(nameI18n ? { nameI18n } : {}),
      ...(groupI18n ? { groupI18n } : {}),
    };
    if (tag && !Object.keys(body).length) return onClose();
    save.mutate(body, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-tag-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-tag-title">{tag ? t('Etiketi düzenle') : t('Etiket ekle')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label={t('Etiket adı')} value={name} onChange={(e) => setName(e.target.value)} required autoFocus error={!!problem} helperText={problem || undefined} slotProps={{ htmlInput: { maxLength: 40 } }} />
            <Autocomplete
              freeSolo
              options={groups}
              inputValue={group}
              onInputChange={(_, v) => setGroup(v.slice(0, 40))}
              renderInput={(p) => <TextField {...p} label={t('Grup')} helperText={t('Örn. Beslenme. Misafirin süzgecinde etiketler bu başlık altında toplanır.')} />}
            />
            <FormControlLabel control={<Switch checked={quick} onChange={(e) => setQuick(e.target.checked)} />} label={t('Hızlı süzgeç (menünün üstünde düğme)')} />
            <Names label={t('Etiket adı')} noun={t('ad')} languages={languages} names={names} />
            {!!group.trim() && <Names label={t('Grup')} noun={t('grup adı')} languages={languages} names={groupNames} />}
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

/** Etiketi birçok ürüne birden verir ya da kaldırır; ürünlerin öbür etiketleri değişmez. */
function TagItemsDialog({ menu, tag, onClose }: { menu: MenuAdmin; tag: ItemTag; onClose(): void }) {
  const items = useMemo(() => menu.items.filter((i) => !i.archived), [menu]);
  const [before] = useState(() => new Set(items.filter((i) => i.tagIds?.includes(tag.id)).map((i) => i.id)));
  const [picked, setPicked] = useState<ReadonlySet<string>>(before);
  const [query, setQuery] = useState('');
  const save = useAccountMutation((api, body: { add: string[]; remove: string[] }) => api.post(`/pos/item-tags/${tag.id}/items`, body), ITEM_TAGS_INVALIDATE);
  const found = items.filter((i) => matchesCatalogSearch(i, query, menu.categories));
  const add = [...picked].filter((id) => !before.has(id));
  const remove = [...before].filter((id) => !picked.has(id));
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="pos-tag-items-title">
      <DialogTitle id="pos-tag-items-title">{t('{ad}: ürünler', { ad: tag.name })}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>{t('Bu etiketi taşıyacak ürünleri işaretleyin. Ürünlerin öbür etiketleri değişmez.')}</DialogContentText>
        <TextField size="small" fullWidth label={t('Ürün ara')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <Stack sx={{ mt: 1 }}>
          {found.slice(0, PICK_MAX).map((i) => (
            <FormControlLabel key={i.id} control={<Checkbox checked={picked.has(i.id)} onChange={() => toggle(i.id)} />} label={i.name} sx={{ minHeight: 44 }} />
          ))}
        </Stack>
        {found.length === 0 && <Typography color="text.secondary">{t('Bu süzgece uyan ürün yok.')}</Typography>}
        {found.length > PICK_MAX && <Typography variant="body2" color="text.secondary">{t('İlk {n} ürün gösteriliyor; aramayla daraltın.', { n: PICK_MAX })}</Typography>}
        <ErrorAlert error={save.error} />
      </DialogContent>
      <DialogActions>
        <Typography variant="body2" color="text.secondary" role="status" sx={{ flex: 1, pl: 1 }}>{t('{adet} ürün', { adet: picked.size })}</Typography>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={save.isPending || (!add.length && !remove.length)} onClick={() => save.mutate({ add, remove }, { onSuccess: onClose })}>{t('Kaydet')}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Ürün penceresinde etiket seçimi. */
export function TagPicker({ tags, value, onChange }: { tags: MenuTag[]; value: string[]; onChange(ids: string[]): void }) {
  const full = value.length >= ITEM_TAG_MAX;
  return (
    <Autocomplete
      multiple
      disableCloseOnSelect
      options={tags}
      value={tags.filter((x) => value.includes(x.id))}
      getOptionLabel={(x) => x.name}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      getOptionDisabled={(x) => full && !value.includes(x.id)}
      onChange={(_, v) => onChange(v.map((x) => x.id))}
      renderInput={(p) => <TextField {...p} label={t('Etiketler')} helperText={full ? t('Bir ürüne en çok {n} etiket verilir.', { n: ITEM_TAG_MAX }) : undefined} />}
    />
  );
}
