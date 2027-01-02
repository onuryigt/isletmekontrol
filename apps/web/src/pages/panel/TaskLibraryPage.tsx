/**
 * Kontrol listesi şablonları ve madde havuzu (43. aşama). Şablon, sık
 * kullanılan bir kontrol listesidir; havuz ise tek tek yeniden kullanılan
 * maddelerdir. İkisi de silinmez, arşive alınır ve geri alınabilir.
 */
import AddIcon from '@mui/icons-material/Add';
import CameraIcon from '@mui/icons-material/PhotoCameraOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import SearchIcon from '@mui/icons-material/Search';
import {
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  InputAdornment,
  Stack,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { FormEvent, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { TaskPoolItem, TaskTemplate } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { fmtDateTime } from '../../lib/format';
import { useAccountMutation, useTaskPoolItems, useTaskTemplates } from '../../lib/queries';
import { Row, SimpleTable } from './SalesInsights';
import { checklistBody, ChecklistFields, checklistFrom, checklistLines, type ChecklistValue } from './taskForm';
import { TaskSubNav, useUrlFilters } from './taskPages';
import { t as translate } from '../../i18n';

const matches = (text: string, query: string) => text.toLocaleLowerCase('tr').includes(query.trim().toLocaleLowerCase('tr'));

function SearchBox({ value, onChange, label }: { value: string; onChange(v: string): void; label: string }) {
  return (
    <TextField
      size="small"
      placeholder={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      slotProps={{
        htmlInput: { 'aria-label': label },
        input: {
          startAdornment: (
            <InputAdornment position="start">
              <SearchIcon fontSize="small" />
            </InputAdornment>
          ),
        },
      }}
    />
  );
}

function ArchiveToggle({ archived, onChange }: { archived: boolean; onChange(v: boolean): void }) {
  return (
    <ToggleButtonGroup exclusive size="small" value={archived ? 'archive' : 'active'} onChange={(_e, v: string | null) => v && onChange(v === 'archive')} aria-label={translate('Liste')}>
      <ToggleButton value="active">{translate('Kullanımda')}</ToggleButton>
      <ToggleButton value="archive">{translate('Arşiv')}</ToggleButton>
    </ToggleButtonGroup>
  );
}

// ---------------------------------------------------------------------------
// Şablonlar
// ---------------------------------------------------------------------------

function TemplateDialog({ template, onClose }: { template: TaskTemplate | null; onClose(): void }) {
  const [name, setName] = useState(template?.name ?? '');
  const [description, setDescription] = useState(template?.description ?? '');
  const [checklist, setChecklist] = useState<ChecklistValue>(checklistFrom(template?.items ?? []));
  const [photoRequired, setPhotoRequired] = useState(template?.photoRequired ?? false);
  const [noteRequired, setNoteRequired] = useState(template?.noteRequired ?? false);
  const save = useAccountMutation(
    (api, body: object) => (template ? api.patch(`/task-templates/${template.id}`, body) : api.post('/task-templates', body)),
    ['task-templates'],
  );
  const lines = checklistLines(checklist.text);
  const invalid = name.trim().length < 2 || lines.length === 0 || lines.length > 30;

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(
      { name: name.trim(), description: description.trim() || (template ? null : undefined), items: checklistBody(checklist), photoRequired, noteRequired },
      { onSuccess: onClose },
    );
  }

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{template ? translate('Şablonu düzenle') : translate('Şablon ekle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label={translate('Şablon adı')} value={name} onChange={(e) => setName(e.target.value)} required autoFocus fullWidth slotProps={{ htmlInput: { maxLength: 120 } }} />
            <TextField
              label={translate('Açıklama')}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              fullWidth
              helperText={translate('Bu şablonla açılan görevin açıklamasına yazılır.')}
            />
            <ChecklistFields value={checklist} onChange={setChecklist} library />
            {lines.length > 30 && (
              <Typography variant="caption" color="error">
                {translate('Bir şablonda en çok 30 madde olabilir.')}
              </Typography>
            )}
            <Box>
              <FormControlLabel control={<Checkbox checked={photoRequired} onChange={(e) => setPhotoRequired(e.target.checked)} />} label={translate('Tamamlarken fotoğraf iste')} />
              <FormControlLabel control={<Checkbox checked={noteRequired} onChange={(e) => setNoteRequired(e.target.checked)} />} label={translate('Tamamlarken açıklama iste')} />
            </Box>
            {template && template.usedByTasks + template.usedByRecurrences > 0 && (
              <Typography variant="caption" color="text.secondary">
                {translate('Değişiklik yalnızca bundan sonra açılan görevleri etkiler; daha önce açılmış {gorev} görev ve {tekrarli} tekrarlı görev olduğu gibi kalır.', { gorev: template.usedByTasks, tekrarli: template.usedByRecurrences })}
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={invalid || save.isPending}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function Templates({ archived, query }: { archived: boolean; query: string }) {
  const list = useTaskTemplates(archived);
  const [editing, setEditing] = useState<TaskTemplate | 'new' | null>(null);
  const [archiving, setArchiving] = useState<TaskTemplate | null>(null);
  const archive = useAccountMutation((api, id: string) => api.post(`/task-templates/${id}/archive`), ['task-templates']);
  const restore = useAccountMutation((api, id: string) => api.post(`/task-templates/${id}/restore`), ['task-templates']);
  const rows = (list.data ?? []).filter((t) => matches(`${t.name} ${t.description ?? ''} ${t.items.map((i) => i.text).join(' ')}`, query));

  return (
    <>
      {!archived && (
        <Stack direction="row" justifyContent="flex-end" sx={{ mb: 1.5 }}>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
            {translate('Şablon ekle')}
          </Button>
        </Stack>
      )}
      <ErrorAlert error={list.error ?? archive.error ?? restore.error} onRetry={list.error ? () => list.refetch() : undefined} />
      {list.isPending && <Loading />}
      {list.data &&
        (rows.length === 0 ? (
          <EmptyState
            title={query ? translate('Aramaya uyan şablon yok') : archived ? translate('Arşivde şablon yok') : translate('Henüz şablon yok')}
            text={
              query
                ? translate('Aramayı değiştirerek tekrar bakabilirsiniz.')
                : archived
                  ? translate('Arşive aldığınız şablonlar burada durur ve geri alınabilir.')
                  : translate('Açılış, kapanış, temizlik gibi sık tekrarlanan kontrol listelerini bir kez tanımlayın; görev açarken tek tıkla kullanın.')
            }
            action={
              !archived && !query ? (
                <Button variant="outlined" onClick={() => setEditing('new')}>
                  {translate('İlk şablonu ekle')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <SimpleTable label={archived ? translate('Arşivdeki şablonlar') : translate('Şablonlar')} head={[translate('Şablon'), translate('Madde'), translate('Fotoğraf isteyen'), translate('Kullanım'), translate('Son değişiklik'), translate('İşlem|eylem')]}>
            {rows.map((t) => (
              <Row
                key={t.id}
                cells={[
                  <Box key="n">
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {t.name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', maxWidth: 420 }} noWrap>
                      {t.items.map((i) => i.text).join(' · ')}
                    </Typography>
                    <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }}>
                      {t.photoRequired && <Chip size="small" variant="outlined" label={translate('Fotoğraf ister')} />}
                      {t.noteRequired && <Chip size="small" variant="outlined" label={translate('Açıklama ister')} />}
                    </Stack>
                  </Box>,
                  t.itemCount,
                  t.photoItemCount,
                  translate('{usedByTasks} görev · {usedByRecurrences} tekrarlı', { usedByTasks: t.usedByTasks, usedByRecurrences: t.usedByRecurrences }),
                  fmtDateTime(t.updatedAt),
                  <Stack key="a" direction="row" spacing={0.5} justifyContent="flex-end">
                    {archived ? (
                      <Button size="small" disabled={restore.isPending} onClick={() => restore.mutate(t.id)} aria-label={translate('{name} geri al', { name: t.name })}>
                        {translate('Geri al|arşiv')}
                      </Button>
                    ) : (
                      <>
                        <Button size="small" component={RouterLink} to={`/panel/gorevler?sablon=${t.id}`} aria-label={translate('{name} şablonuyla görev aç', { name: t.name })}>
                          {translate('Görev aç')}
                        </Button>
                        <IconButton size="small" aria-label={translate('{name} düzenle', { name: t.name })} onClick={() => setEditing(t)}>
                          <EditIcon fontSize="small" />
                        </IconButton>
                        <Button size="small" color="inherit" onClick={() => setArchiving(t)} aria-label={translate('{name} arşivle', { name: t.name })}>
                          {translate('Arşivle')}
                        </Button>
                      </>
                    )}
                  </Stack>,
                ]}
              />
            ))}
          </SimpleTable>
        ))}
      {editing && <TemplateDialog template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title={translate('Şablon arşive alınsın mı?')}
        text={translate('"{ad}" şablonu görev formlarında artık önerilmez. Bu şablonla daha önce açılmış görevler etkilenmez; şablonu arşivden istediğiniz zaman geri alabilirsiniz.', { ad: archiving?.name ?? '' })}
        confirmLabel={translate('Arşive al')}
        busy={archive.isPending}
        onClose={() => setArchiving(null)}
        onConfirm={() => archiving && archive.mutate(archiving.id, { onSettled: () => setArchiving(null) })}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Madde havuzu
// ---------------------------------------------------------------------------

function PoolAddDialog({ categories, onClose }: { categories: string[]; onClose(): void }) {
  const [text, setText] = useState('');
  const [category, setCategory] = useState('');
  const [photoRequired, setPhotoRequired] = useState(false);
  const save = useAccountMutation(
    (api, body: object) => api.post<{ created: TaskPoolItem[]; skipped: number }>('/task-pool-items', body),
    ['task-pool-items'],
  );
  const lines = checklistLines(text);
  const tooLong = lines.some((l) => l.length > 200);

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate({ texts: lines, category: category.trim() || undefined, photoRequired }, { onSuccess: onClose });
  }

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{translate('Havuza madde ekle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label={translate('Maddeler')}
              value={text}
              onChange={(e) => setText(e.target.value)}
              multiline
              rows={6}
              fullWidth
              autoFocus
              error={tooLong}
              helperText={tooLong ? translate('Bir madde en çok 200 karakter olabilir.') : translate('Her satır bir madde. {n} madde eklenecek; havuzda zaten olanlar atlanır.', { n: lines.length })}
            />
            <TextField
              label={translate('Kategori')}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              fullWidth
              slotProps={{ htmlInput: { maxLength: 60, list: 'havuz-kategorileri' } }}
              helperText={translate('İsteğe bağlı. Örnek: Açılış, Kapanış, Hijyen.')}
            />
            <datalist id="havuz-kategorileri">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <FormControlLabel control={<Checkbox checked={photoRequired} onChange={(e) => setPhotoRequired(e.target.checked)} />} label={translate('Bu maddeler fotoğraf istesin')} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={lines.length === 0 || lines.length > 100 || tooLong || save.isPending}>
            {translate('Ekle')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function PoolEditDialog({ item, onClose }: { item: TaskPoolItem; onClose(): void }) {
  const [text, setText] = useState(item.text);
  const [category, setCategory] = useState(item.category ?? '');
  const [photoRequired, setPhotoRequired] = useState(item.photoRequired);
  const save = useAccountMutation((api, body: object) => api.patch(`/task-pool-items/${item.id}`, body), ['task-pool-items']);

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate({ text: text.trim(), category: category.trim() || null, photoRequired }, { onSuccess: onClose });
  }

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{translate('Maddeyi düzenle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label={translate('Madde')} value={text} onChange={(e) => setText(e.target.value)} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 200 } }} />
            <TextField label={translate('Kategori')} value={category} onChange={(e) => setCategory(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 60 } }} />
            <FormControlLabel control={<Checkbox checked={photoRequired} onChange={(e) => setPhotoRequired(e.target.checked)} />} label={translate('Fotoğraf ister')} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={!text.trim() || save.isPending}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function Pool({ archived, query }: { archived: boolean; query: string }) {
  const list = useTaskPoolItems(archived);
  const active = useTaskPoolItems(false, archived);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<TaskPoolItem | null>(null);
  const [archiving, setArchiving] = useState<TaskPoolItem | null>(null);
  const [category, setCategory] = useState('');
  const archive = useAccountMutation((api, id: string) => api.post(`/task-pool-items/${id}/archive`), ['task-pool-items']);
  const restore = useAccountMutation((api, id: string) => api.post(`/task-pool-items/${id}/restore`), ['task-pool-items']);
  const all = useMemo(() => list.data ?? [], [list.data]);
  const categories = useMemo(
    () => [...new Set([...all, ...(active.data ?? [])].map((i) => i.category).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b, 'tr')),
    [all, active.data],
  );
  const rows = all.filter((i) => matches(`${i.text} ${i.category ?? ''}`, query) && (!category || (category === '-' ? !i.category : i.category === category)));
  const filtering = !!query || !!category;

  return (
    <>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ mb: 1.5 }}>
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap role="group" aria-label={translate('Kategori süzgeci')}>
          {categories.length > 0 && (
            <>
              <Chip label={translate('Hepsi')} clickable color={!category ? 'primary' : 'default'} variant={!category ? 'filled' : 'outlined'} onClick={() => setCategory('')} />
              {categories.map((c) => (
                <Chip key={c} label={c} clickable color={category === c ? 'primary' : 'default'} variant={category === c ? 'filled' : 'outlined'} onClick={() => setCategory(category === c ? '' : c)} />
              ))}
              <Chip label={translate('Kategorisiz')} clickable color={category === '-' ? 'primary' : 'default'} variant={category === '-' ? 'filled' : 'outlined'} onClick={() => setCategory(category === '-' ? '' : '-')} />
            </>
          )}
        </Stack>
        {!archived && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
            {translate('Madde ekle')}
          </Button>
        )}
      </Stack>
      <ErrorAlert error={list.error ?? archive.error ?? restore.error} onRetry={list.error ? () => list.refetch() : undefined} />
      {list.isPending && <Loading />}
      {list.data &&
        (rows.length === 0 ? (
          <EmptyState
            title={filtering ? translate('Süzgece uyan madde yok') : archived ? translate('Arşivde madde yok') : translate('Havuz boş')}
            text={
              filtering
                ? translate('Aramayı ya da kategoriyi değiştirerek tekrar bakabilirsiniz.')
                : archived
                  ? translate('Arşive aldığınız maddeler burada durur ve geri alınabilir.')
                  : translate('Sık kullandığınız kontrol maddelerini havuza ekleyin; görev ve şablon formlarında "Havuzdan ekle" ile seçin.')
            }
            action={
              !archived && !filtering ? (
                <Button variant="outlined" onClick={() => setAdding(true)}>
                  {translate('İlk maddeleri ekle')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <SimpleTable label={archived ? translate('Arşivdeki maddeler') : translate('Madde havuzu')} head={[translate('Madde'), translate('Kategori'), translate('Fotoğraf'), translate('Eklenme'), translate('İşlem|eylem')]} footer={[translate('{n} madde', { n: rows.length }), '', translate('{n} fotoğraf ister', { n: rows.filter((i) => i.photoRequired).length }), '', '']}>
            {rows.map((i) => (
              <Row
                key={i.id}
                cells={[
                  i.text,
                  i.category ?? '–',
                  i.photoRequired ? <CameraIcon key="c" fontSize="small" titleAccess={translate('Fotoğraf ister')} /> : '–',
                  fmtDateTime(i.createdAt),
                  <Stack key="a" direction="row" spacing={0.5} justifyContent="flex-end">
                    {archived ? (
                      <Button size="small" disabled={restore.isPending} onClick={() => restore.mutate(i.id)} aria-label={translate('{text} geri al', { text: i.text })}>
                        {translate('Geri al|arşiv')}
                      </Button>
                    ) : (
                      <>
                        <IconButton size="small" aria-label={translate('{text} düzenle', { text: i.text })} onClick={() => setEditing(i)}>
                          <EditIcon fontSize="small" />
                        </IconButton>
                        <Button size="small" color="inherit" onClick={() => setArchiving(i)} aria-label={translate('{text} arşivle', { text: i.text })}>
                          {translate('Arşivle')}
                        </Button>
                      </>
                    )}
                  </Stack>,
                ]}
              />
            ))}
          </SimpleTable>
        ))}
      {adding && <PoolAddDialog categories={categories} onClose={() => setAdding(false)} />}
      {editing && <PoolEditDialog item={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title={translate('Madde arşive alınsın mı?')}
        text={translate('"{madde}" maddesi "Havuzdan ekle" listesinde artık görünmez. Bu maddeyi kullanan görevler ve şablonlar etkilenmez; maddeyi arşivden geri alabilirsiniz.', { madde: archiving?.text ?? '' })}
        confirmLabel={translate('Arşive al')}
        busy={archive.isPending}
        onClose={() => setArchiving(null)}
        onConfirm={() => archiving && archive.mutate(archiving.id, { onSettled: () => setArchiving(null) })}
      />
    </>
  );
}

export function TaskLibraryPage() {
  const [params, patch] = useUrlFilters();
  const tab: 'templates' | 'pool' = params.get('sekme') === 'havuz' ? 'pool' : 'templates';
  const archived = params.get('arsiv') === '1';
  const [query, setQuery] = useState('');
  const templates = useTaskTemplates(false);
  const pool = useTaskPoolItems(false);

  return (
    <>
      <PageHeader title={translate('Şablonlar ve madde havuzu')} subtitle={translate('Kontrol listelerini bir kez tanımlayın, her görevde yeniden kullanın.')} />
      <TaskSubNav current="library" />
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <Tabs
          value={tab}
          onChange={(_e, v: 'templates' | 'pool') => {
            setQuery('');
            patch({ sekme: v === 'pool' ? 'havuz' : null });
          }}
        >
          <Tab value="templates" label={(templates.data ? translate('Şablonlar ({n})', { n: templates.data.length }) : translate('Şablonlar'))} />
          <Tab value="pool" label={(pool.data ? translate('Madde havuzu ({n})', { n: pool.data.length }) : translate('Madde havuzu'))} />
        </Tabs>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <SearchBox value={query} onChange={setQuery} label={tab === 'templates' ? translate('Şablon ara') : translate('Madde ara')} />
          <ArchiveToggle archived={archived} onChange={(v) => patch({ arsiv: v ? '1' : null })} />
        </Stack>
      </Stack>
      {tab === 'templates' ? <Templates archived={archived} query={query} /> : <Pool archived={archived} query={query} />}
    </>
  );
}
