/**
 * Soru bankası: bölümler ve sorular. Her sorunun yanıt tipi, ağırlığı,
 * kritik olup olmadığı, fotoğraf ve not kuralı burada tanımlanır. Sorular
 * formlara buradan seçilir; arşivlenen soru yeni denetimlere girmez, eski
 * denetimlerin puanı değişmez. Düzenleme işletme ya da hesap kapsamında
 * denetim yönetimi yetkisi ister; diğerleri bankayı yalnız görür.
 */
import AddIcon from '@mui/icons-material/Add';
import ArrowDownIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpIcon from '@mui/icons-material/ArrowUpward';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
  FormControlLabel,
  Grid,
  IconButton,
  MenuItem,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useMemo, useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile, StatusBadge } from '../../../components/ui';
import {
  type AnswerType,
  INSPECTION_INVALIDATE,
  type InspectionMeta,
  pctText,
  type PhotoRule,
  type Question,
  ruleSummary,
  type Section,
  useInspectionMeta,
  useQuestions,
  useSections,
} from '../../../lib/inspections';
import { useAccountMutation } from '../../../lib/queries';
import { Filters, InspectionTabs, numCell, SearchField, SortCell, sortRows, useSort, useUrlParam } from './common';
import { t as translate } from '../../../i18n';

// ---------------------------------------------------------------------------
// Bölümler
// ---------------------------------------------------------------------------

function SectionDialog({ section, onClose }: { section: Section | null; onClose(): void }) {
  const [name, setName] = useState(section?.name ?? '');
  const save = useAccountMutation(
    (api, n: string) => (section ? api.patch(`/inspections/sections/${section.id}`, { name: n }) : api.post('/inspections/sections', { name: n })),
    INSPECTION_INVALIDATE,
  );
  const valid = name.trim().length >= 1 && name.trim().length <= 60;
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{section ? translate('Bölümü yeniden adlandır') : translate('Yeni bölüm')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField
            size="small"
            label={translate('Bölüm adı')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            fullWidth
            autoFocus
            helperText={translate('Örneğin Mutfak hijyeni, Servis, Kasa, Depo.')}
            slotProps={{ htmlInput: { maxLength: 60 } }}
          />
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={!valid || save.isPending} onClick={() => save.mutate(name.trim(), { onSuccess: onClose })}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function SectionsCard({ sections, canEdit, unsectioned, selected, onSelect }: { sections: Section[]; canEdit: boolean; unsectioned: number; selected: string; onSelect(id: string): void }) {
  const [edit, setEdit] = useState<Section | null | 'new'>(null);
  const [archiving, setArchiving] = useState<Section | null>(null);
  const active = sections.filter((s) => !s.archived);
  const archived = sections.filter((s) => s.archived);
  const archive = useAccountMutation((api, v: { id: string; archived: boolean }) => api.post(`/inspections/sections/${v.id}/${v.archived ? 'archive' : 'restore'}`), INSPECTION_INVALIDATE);
  const reorder = useAccountMutation((api, ids: string[]) => api.post('/inspections/sections/reorder', { ids }), INSPECTION_INVALIDATE);
  const move = (i: number, d: -1 | 1) => {
    const ids = active.map((s) => s.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    reorder.mutate(ids);
  };
  return (
    <Card sx={{ p: 2, height: '100%' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="subtitle2">{translate('Bölümler')}</Typography>
        {canEdit && (
          <Button size="small" startIcon={<AddIcon />} onClick={() => setEdit('new')}>
            {translate('Bölüm')}
          </Button>
        )}
      </Stack>
      <Stack spacing={0.5} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={translate('Bölümler')}>
        <Box component="li">
          <Button fullWidth size="small" aria-pressed={selected === ''} variant={selected === '' ? 'contained' : 'text'} onClick={() => onSelect('')} sx={{ justifyContent: 'space-between' }}>
            <span>{translate('Tüm sorular')}</span>
          </Button>
        </Box>
        {active.map((s, i) => (
          <Stack key={s.id} component="li" direction="row" alignItems="center" spacing={0.5}>
            <Button fullWidth size="small" aria-pressed={selected === s.id} variant={selected === s.id ? 'contained' : 'text'} onClick={() => onSelect(s.id)} sx={{ justifyContent: 'space-between', minWidth: 0 }}>
              <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {s.name}
              </Box>
              <Box component="span" sx={numCell}>
                {s.questionCount}
              </Box>
            </Button>
            {canEdit && (
              <>
                <IconButton size="small" aria-label={translate('{name} yukarı', { name: s.name })} disabled={i === 0 || reorder.isPending} onClick={() => move(i, -1)}>
                  <ArrowUpIcon fontSize="inherit" />
                </IconButton>
                <IconButton size="small" aria-label={translate('{name} aşağı', { name: s.name })} disabled={i === active.length - 1 || reorder.isPending} onClick={() => move(i, 1)}>
                  <ArrowDownIcon fontSize="inherit" />
                </IconButton>
              </>
            )}
          </Stack>
        ))}
        {unsectioned > 0 && (
          <Box component="li">
            <Button fullWidth size="small" aria-pressed={selected === 'none'} variant={selected === 'none' ? 'contained' : 'text'} onClick={() => onSelect('none')} sx={{ justifyContent: 'space-between' }}>
              <span>{translate('Bölümsüz')}</span>
              <Box component="span" sx={numCell}>
                {unsectioned}
              </Box>
            </Button>
          </Box>
        )}
      </Stack>
      {canEdit && selected && selected !== 'none' && active.some((s) => s.id === selected) && (
        <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
          <Button size="small" variant="outlined" onClick={() => setEdit(active.find((s) => s.id === selected) ?? null)}>
            {translate('Yeniden adlandır')}
          </Button>
          <Button size="small" variant="outlined" onClick={() => setArchiving(active.find((s) => s.id === selected) ?? null)}>
            {translate('Arşivle')}
          </Button>
        </Stack>
      )}
      {archived.length > 0 && (
        <Box sx={{ mt: 2 }}>
          <Typography variant="caption" color="text.secondary">
            {translate('Arşivdeki bölümler')}
          </Typography>
          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
            {archived.map((s) => (
              <Chip
                key={s.id}
                size="small"
                label={canEdit ? translate('{name} · geri al', { name: s.name }) : s.name}
                variant="outlined"
                aria-label={canEdit ? translate('{name} bölümünü arşivden çıkar', { name: s.name }) : s.name}
                onClick={canEdit ? () => archive.mutate({ id: s.id, archived: false }) : undefined}
              />
            ))}
          </Stack>
        </Box>
      )}
      <ErrorAlert error={reorder.error ?? (archiving ? null : archive.error)} />
      {edit && <SectionDialog section={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title={translate('Bölüm arşivlensin mi?')}
        text={translate('"{bolum}" bölümü listelerden kalkar. Bölümde etkin soru varsa önce soruları başka bölüme taşıyın ya da arşivleyin.', { bolum: archiving?.name ?? '' })}
        confirmLabel={translate('Arşivle')}
        busy={archive.isPending}
        error={archive.error}
        onConfirm={() =>
          archiving &&
          archive.mutate(
            { id: archiving.id, archived: true },
            {
              onSuccess: () => {
                setArchiving(null);
                onSelect('');
              },
            },
          )
        }
        onClose={() => {
          archive.reset();
          setArchiving(null);
        }}
      />
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Soru formu
// ---------------------------------------------------------------------------

interface Draft {
  text: string;
  guidance: string;
  sectionId: string;
  answerType: AnswerType;
  weight: string;
  critical: boolean;
  photoRule: PhotoRule;
  noteOnFail: boolean;
  allowNa: boolean;
  numberMin: string;
  numberMax: string;
  numberUnit: string;
}

const numText = (v: number | null) => (v === null ? '' : String(v).replace('.', ','));
const parseNum = (s: string): number | null | 'bad' => {
  const t = s.trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && Math.abs(n) <= 100000 ? Math.round(n * 100) / 100 : 'bad';
};

function draftOf(q: Question | null, sectionId: string): Draft {
  return {
    text: q?.text ?? '',
    guidance: q?.guidance ?? '',
    sectionId: q ? (q.sectionId ?? '') : sectionId,
    answerType: q?.answerType ?? 'YES_NO',
    weight: String(q?.weight ?? 1),
    critical: q?.critical ?? false,
    photoRule: q?.photoRule ?? 'NONE',
    noteOnFail: q?.noteOnFail ?? false,
    allowNa: q?.allowNa ?? true,
    numberMin: numText(q?.numberMin ?? null),
    numberMax: numText(q?.numberMax ?? null),
    numberUnit: q?.numberUnit ?? '',
  };
}

/** Taslağın hataları; boş nesne geçerli demektir. */
export function questionErrors(d: Draft): Partial<Record<keyof Draft, string>> {
  const e: Partial<Record<keyof Draft, string>> = {};
  const text = d.text.trim();
  if (text.length < 3) e.text = translate('Soru en az 3 karakter olmalı.');
  else if (text.length > 300) e.text = translate('Soru en fazla 300 karakter olabilir.');
  const w = Number(d.weight);
  if (!Number.isInteger(w) || w < 1 || w > 100) e.weight = translate('Ağırlık 1 ile 100 arasında tam sayı olmalı.');
  if (d.answerType === 'NUMBER') {
    const min = parseNum(d.numberMin);
    const max = parseNum(d.numberMax);
    if (min === 'bad') e.numberMin = translate('Geçerli bir sayı girin.');
    if (max === 'bad') e.numberMax = translate('Geçerli bir sayı girin.');
    if (typeof min === 'number' && typeof max === 'number' && min > max) e.numberMax = translate('Üst sınır alt sınırdan küçük olamaz.');
  }
  if (d.answerType === 'TEXT' && d.critical) e.critical = translate('Puansız soru kritik olamaz.');
  return e;
}

function QuestionDrawer({ meta, question, sections, defaultSection, onClose }: { meta: InspectionMeta; question: Question | null; sections: Section[]; defaultSection: string; onClose(): void }) {
  const [d, setD] = useState<Draft>(() => draftOf(question, defaultSection));
  const [touched, setTouched] = useState(false);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const errors = questionErrors(d);
  const valid = Object.keys(errors).length === 0;
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (question ? api.patch(`/inspections/questions/${question.id}`, body) : api.post('/inspections/questions', body)),
    INSPECTION_INVALIDATE,
  );
  const submit = () => {
    setTouched(true);
    if (!valid) return;
    const scoredNumber = d.answerType === 'NUMBER';
    save.mutate(
      {
        text: d.text.trim(),
        guidance: d.guidance.trim() || null,
        sectionId: d.sectionId || null,
        answerType: d.answerType,
        weight: Number(d.weight),
        critical: d.answerType === 'TEXT' ? false : d.critical,
        photoRule: d.photoRule,
        noteOnFail: d.noteOnFail,
        allowNa: d.allowNa,
        numberMin: scoredNumber ? parseNum(d.numberMin) : null,
        numberMax: scoredNumber ? parseNum(d.numberMax) : null,
        numberUnit: scoredNumber ? d.numberUnit.trim() || null : null,
      },
      { onSuccess: onClose },
    );
  };
  const show = (k: keyof Draft) => (touched ? errors[k] : undefined);
  const typeHelp = meta.answerTypes.find((t) => t.key === d.answerType)?.help;
  return (
    <Drawer anchor="right" open onClose={save.isPending ? undefined : onClose} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 460 } } } }}>
      <Box component="form" noValidate sx={{ p: 2.5 }} aria-label={question ? translate('Soruyu düzenle') : translate('Yeni soru')} onSubmit={(e) => (e.preventDefault(), submit())}>
        <Typography variant="h6" sx={{ mb: 2 }}>
          {question ? translate('Soruyu düzenle') : translate('Yeni soru')}
        </Typography>
        <Stack spacing={2}>
          {question && question.answeredCount > 0 && (
            <Alert severity="info">{translate('Bu soru {n} denetimde yanıtlandı. Değişiklik yalnız bundan sonra açılan denetimlere yansır.', { n: question.answeredCount })}</Alert>
          )}
          <TextField
            size="small"
            label={translate('Soru')}
            value={d.text}
            onChange={(e) => set('text', e.target.value)}
            required
            fullWidth
            multiline
            minRows={2}
            autoFocus
            error={!!show('text')}
            helperText={show('text') ?? `${d.text.trim().length} / 300`}
            slotProps={{ htmlInput: { maxLength: 300 } }}
          />
          <TextField
            size="small"
            label={translate('Denetçiye açıklama')}
            value={d.guidance}
            onChange={(e) => set('guidance', e.target.value)}
            fullWidth
            multiline
            minRows={2}
            helperText={translate('Neye bakılacağı, uygun sayılma ölçütü.')}
            slotProps={{ htmlInput: { maxLength: 500 } }}
          />
          <TextField select size="small" label={translate('Bölüm')} value={d.sectionId} onChange={(e) => set('sectionId', e.target.value)} fullWidth>
            <MenuItem value="">{translate('Bölümsüz')}</MenuItem>
            {sections
              .filter((s) => !s.archived)
              .map((s) => (
                <MenuItem key={s.id} value={s.id}>
                  {s.name}
                </MenuItem>
              ))}
          </TextField>
          <TextField select size="small" label={translate('Yanıt tipi')} value={d.answerType} onChange={(e) => set('answerType', e.target.value as AnswerType)} fullWidth helperText={typeHelp}>
            {meta.answerTypes.map((t) => (
              <MenuItem key={t.key} value={t.key}>
                {t.label}
              </MenuItem>
            ))}
          </TextField>
          {d.answerType === 'NUMBER' && (
            <Grid container spacing={1.5}>
              <Grid size={4}>
                <TextField size="small" label={translate('En az')} value={d.numberMin} onChange={(e) => set('numberMin', e.target.value)} fullWidth error={!!show('numberMin')} helperText={show('numberMin')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
              </Grid>
              <Grid size={4}>
                <TextField size="small" label={translate('En çok')} value={d.numberMax} onChange={(e) => set('numberMax', e.target.value)} fullWidth error={!!show('numberMax')} helperText={show('numberMax')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
              </Grid>
              <Grid size={4}>
                <TextField size="small" label={translate('Birim')} value={d.numberUnit} onChange={(e) => set('numberUnit', e.target.value)} fullWidth placeholder="°C" slotProps={{ htmlInput: { maxLength: 12 } }} />
              </Grid>
              <Grid size={12}>
                <Typography variant="caption" color="text.secondary">
                  {translate('Aralık verilirse değer aralıktaysa uygun sayılır ve puanlanır. Aralık yoksa yalnız kayıt tutulur.')}
                </Typography>
              </Grid>
            </Grid>
          )}
          <TextField
            size="small"
            label={translate('Ağırlık')}
            type="number"
            value={d.weight}
            onChange={(e) => set('weight', e.target.value)}
            fullWidth
            disabled={d.answerType === 'TEXT'}
            error={!!show('weight')}
            helperText={show('weight') ?? translate('Puandaki payı. 1 ile 100 arası; önemli sorulara daha yüksek ağırlık verin.')}
            slotProps={{ htmlInput: { min: 1, max: 100, step: 1 } }}
          />
          <FormControlLabel
            control={<Checkbox checked={d.critical} onChange={(e) => set('critical', e.target.checked)} disabled={d.answerType === 'TEXT'} />}
            label={translate('Kritik soru: uygunsuzsa denetim puandan bağımsız olarak kalır')}
          />
          {show('critical') && <Alert severity="error">{show('critical')}</Alert>}
          <TextField select size="small" label={translate('Fotoğraf')} value={d.photoRule} onChange={(e) => set('photoRule', e.target.value as PhotoRule)} fullWidth>
            {meta.photoRules.map((r) => (
              <MenuItem key={r.key} value={r.key}>
                {r.label}
              </MenuItem>
            ))}
          </TextField>
          <FormControlLabel control={<Checkbox checked={d.noteOnFail} onChange={(e) => set('noteOnFail', e.target.checked)} />} label={translate('Uygunsuzsa not zorunlu')} />
          <FormControlLabel control={<Checkbox checked={d.allowNa} onChange={(e) => set('allowNa', e.target.checked)} />} label={translate('Uygulanmaz seçilebilir (puana katılmaz)')} />
          <ErrorAlert error={save.error} />
          <Stack direction="row" spacing={1} justifyContent="flex-end">
            <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
            <Button type="submit" variant="contained" disabled={save.isPending || (touched && !valid)}>
              {translate('Kaydet')}
            </Button>
          </Stack>
        </Stack>
      </Box>
    </Drawer>
  );
}

function BulkDialog({ sections, defaultSection, onClose }: { sections: Section[]; defaultSection: string; onClose(): void }) {
  const [text, setText] = useState('');
  const [sectionId, setSectionId] = useState(defaultSection);
  const [weight, setWeight] = useState('1');
  const [result, setResult] = useState<{ created: number; skipped: number } | null>(null);
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length >= 3).length;
  const w = Number(weight);
  const bulk = useAccountMutation((api, body: Record<string, unknown>) => api.post<{ created: number; skipped: number }>('/inspections/questions/bulk', body), INSPECTION_INVALIDATE);
  return (
    <Dialog open onClose={bulk.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{translate('Toplu soru ekle')}</DialogTitle>
      <DialogContent>
        {result ? (
          <Alert severity="success" sx={{ mt: 0.5 }}>
            {translate('{n} soru eklendi.', { n: result.created })}{result.skipped ? ` ${translate('{n} satır bankada zaten olduğu için atlandı.', { n: result.skipped })}` : ''}{' '}{translate('Yanıt tipi Evet / Hayır; gerekirse soruyu açıp değiştirin.')}
          </Alert>
        ) : (
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <TextField
              label={translate('Sorular')}
              value={text}
              onChange={(e) => setText(e.target.value)}
              fullWidth
              multiline
              minRows={8}
              autoFocus
              helperText={translate('Her satıra bir soru yazın. Baştaki madde işaretleri ve numaralar atılır. {lines} soru.', { lines })}
            />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <TextField select size="small" label={translate('Bölüm')} value={sectionId} onChange={(e) => setSectionId(e.target.value)} fullWidth>
                <MenuItem value="">{translate('Bölümsüz')}</MenuItem>
                {sections
                  .filter((s) => !s.archived)
                  .map((s) => (
                    <MenuItem key={s.id} value={s.id}>
                      {s.name}
                    </MenuItem>
                  ))}
              </TextField>
              <TextField size="small" type="number" label={translate('Ağırlık')} value={weight} onChange={(e) => setWeight(e.target.value)} sx={{ width: { sm: 140 } }} error={!Number.isInteger(w) || w < 1 || w > 100} />
            </Stack>
            <ErrorAlert error={bulk.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={bulk.isPending}>{result ? translate('Kapat') : translate('Vazgeç')}</Button>
        {!result && (
          <Button
            variant="contained"
            disabled={bulk.isPending || lines === 0 || !Number.isInteger(w) || w < 1 || w > 100}
            onClick={() => bulk.mutate({ text, sectionId: sectionId || null, weight: w }, { onSuccess: (r) => setResult(r) })}
          >
            {translate('{n} soruyu ekle', { n: lines })}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Sayfa
// ---------------------------------------------------------------------------

const SORT_KEYS = ['order', 'text', 'section', 'type', 'weight', 'forms', 'failRate'] as const;
type SortKey = (typeof SORT_KEYS)[number];

export function QuestionBankPage() {
  const meta = useInspectionMeta();
  const [tab, setTab] = useUrlParam('durum');
  const [sectionId, setSectionId] = useUrlParam('bolum');
  const [q, setQ] = useUrlParam('ara');
  const [type, setType] = useUrlParam('tip');
  const [flag, setFlag] = useUrlParam('ozellik');
  const archivedTab = tab === 'arsiv';
  const sections = useSections(true);
  const questions = useQuestions({ includeArchived: archivedTab, sectionId: sectionId && sectionId !== 'none' ? sectionId : undefined, q: q || undefined });
  const [sort, onSort] = useSort<SortKey>(SORT_KEYS, { key: 'order', dir: 'asc' });
  const [edit, setEdit] = useState<Question | null | 'new'>(null);
  const [bulk, setBulk] = useState(false);
  const [archiving, setArchiving] = useState<Question | null>(null);
  const archive = useAccountMutation((api, v: { id: string; archived: boolean }) => api.post(`/inspections/questions/${v.id}/${v.archived ? 'archive' : 'restore'}`), INSPECTION_INVALIDATE);
  const reorder = useAccountMutation((api, ids: string[]) => api.post('/inspections/questions/reorder', { ids }), INSPECTION_INVALIDATE);

  const m = meta.data;
  const canEdit = !!questions.data?.canEdit;
  const typeLabel = (t: AnswerType) => m?.answerTypes.find((x) => x.key === t)?.label ?? t;

  const rows = useMemo(() => {
    let r = (questions.data?.items ?? []).filter((x) => x.archived === archivedTab);
    if (sectionId === 'none') r = r.filter((x) => !x.sectionId);
    if (type) r = r.filter((x) => x.answerType === type);
    if (flag === 'kritik') r = r.filter((x) => x.critical);
    if (flag === 'fotograf') r = r.filter((x) => x.photoRule !== 'NONE');
    if (flag === 'kullanilmiyor') r = r.filter((x) => x.formCount === 0);
    return sortRows(r, sort, (x, k) => {
      switch (k) {
        case 'order':
          return x.sortOrder;
        case 'text':
          return x.text;
        case 'section':
          return x.sectionName ?? '';
        case 'type':
          return typeLabel(x.answerType);
        case 'weight':
          return x.scored ? x.weight : null;
        case 'forms':
          return x.formCount;
        case 'failRate':
          return x.failRate;
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questions.data, archivedTab, sectionId, type, flag, sort]);

  const canReorder = canEdit && !archivedTab && sort.key === 'order' && sort.dir === 'asc' && !q && !type && !flag;
  const move = (id: string, d: -1 | 1) => {
    const all = (questions.data?.items ?? []).filter((x) => !x.archived).sort((a, b) => a.sortOrder - b.sortOrder);
    const ids = all.map((x) => x.id);
    const i = ids.indexOf(id);
    const visible = rows.map((x) => x.id);
    const vi = visible.indexOf(id);
    const other = visible[vi + d];
    if (i < 0 || !other) return;
    const j = ids.indexOf(other);
    [ids[i], ids[j]] = [ids[j], ids[i]];
    reorder.mutate(ids);
  };

  if (meta.isPending || sections.isPending) return <Loading />;
  if (!m || !sections.data) return <ErrorAlert error={meta.error ?? sections.error} />;
  const t = questions.data?.totals;
  const defaultSection = sectionId && sectionId !== 'none' ? sectionId : '';

  return (
    <>
      <PageHeader
        title={translate('Soru bankası')}
        subtitle={translate('Denetim formlarında kullanılan sorular. Ağırlık puandaki payı, kritik soru ise tek başına denetimi kaldırır.')}
        action={
          canEdit ? (
            <Stack direction="row" spacing={1}>
              <Button variant="outlined" onClick={() => setBulk(true)}>
                {translate('Toplu ekle')}
              </Button>
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEdit('new')}>
                {translate('Yeni soru')}
              </Button>
            </Stack>
          ) : undefined
        }
      />
      <InspectionTabs meta={m} />
      {!canEdit && <Alert severity="info" sx={{ mb: 2 }}>{translate('Soru bankasını yalnız işletme ya da hesap genelinde denetim yöneten kişiler değiştirebilir.')}</Alert>}
      {t && (
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid size={{ xs: 6, md: 2.4 }}>
            <StatTile label={translate('Etkin soru')} value={t.count} note={translate('{archived} arşivde', { archived: t.archived })} />
          </Grid>
          <Grid size={{ xs: 6, md: 2.4 }}>
            <StatTile label={translate('Kritik soru')} value={t.critical} />
          </Grid>
          <Grid size={{ xs: 6, md: 2.4 }}>
            <StatTile label={translate('Toplam ağırlık')} value={t.weight} note={translate('Puanlanan sorular')} />
          </Grid>
          <Grid size={{ xs: 6, md: 2.4 }}>
            <StatTile label={translate('Fotoğraflı soru')} value={t.photo} />
          </Grid>
          <Grid size={{ xs: 12, md: 2.4 }}>
            <StatTile label={translate('Hiçbir formda yok')} value={t.unused} trend={t.unused ? 'bad' : 'neutral'} />
          </Grid>
        </Grid>
      )}
      <Grid container spacing={2}>
        <Grid data-tour="i-soru-bolumler" size={{ xs: 12, md: 3 }}>
          <SectionsCard sections={sections.data.items} canEdit={sections.data.canEdit} unsectioned={sections.data.unsectioned} selected={sectionId} onSelect={setSectionId} />
        </Grid>
        <Grid size={{ xs: 12, md: 9 }}>
          <Tabs data-tour="i-soru-durum" value={archivedTab ? 'arsiv' : ''} onChange={(_, v: string) => setTab(v)} sx={{ mb: 1 }}>
            <Tab value="" label={translate('Etkin')} />
            <Tab value="arsiv" label={translate('Arşiv')} />
          </Tabs>
          <Filters>
            <SearchField value={q} onChange={setQ} placeholder={translate('Soru ara')} />
            <TextField select size="small" label={translate('Yanıt tipi')} value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 150 }}>
              <MenuItem value="">{translate('Tümü')}</MenuItem>
              {m.answerTypes.map((x) => (
                <MenuItem key={x.key} value={x.key}>
                  {x.label}
                </MenuItem>
              ))}
            </TextField>
            <TextField select size="small" label={translate('Özellik')} value={flag} onChange={(e) => setFlag(e.target.value)} sx={{ minWidth: 170 }}>
              <MenuItem value="">{translate('Tümü')}</MenuItem>
              <MenuItem value="kritik">{translate('Kritik')}</MenuItem>
              <MenuItem value="fotograf">{translate('Fotoğraf isteyen')}</MenuItem>
              <MenuItem value="kullanilmiyor">{translate('Hiçbir formda yok')}</MenuItem>
            </TextField>
          </Filters>
          <ErrorAlert error={questions.error ?? reorder.error} />
          {questions.isPending ? (
            <Loading />
          ) : rows.length === 0 ? (
            <EmptyState
              title={archivedTab ? translate('Arşivde soru yok') : q || type || flag || sectionId ? translate('Süzgece uyan soru yok') : translate('Soru bankası boş')}
              text={archivedTab || q || type || flag || sectionId ? undefined : translate('Denetimde sorulacak maddeleri ekleyin; toplu ekle ile bir listeyi tek seferde aktarabilirsiniz.')}
            />
          ) : (
            <TableContainer component={Card}>
              <Table size="small" aria-label={translate('Sorular')}>
                <TableHead>
                  <TableRow>
                    <SortCell id="order" sort={sort} onSort={onSort} align="right" sx={{ width: 48 }}>
                      {translate('Sıra')}
                    </SortCell>
                    <SortCell id="text" sort={sort} onSort={onSort}>
                      {translate('Soru')}
                    </SortCell>
                    <SortCell id="section" sort={sort} onSort={onSort} sx={{ display: { xs: 'none', lg: 'table-cell' } }}>
                      {translate('Bölüm')}
                    </SortCell>
                    <SortCell id="type" sort={sort} onSort={onSort}>
                      {translate('Tip')}
                    </SortCell>
                    <SortCell id="weight" sort={sort} onSort={onSort} align="right">
                      {translate('Ağırlık')}
                    </SortCell>
                    <SortCell id="forms" sort={sort} onSort={onSort} align="right">
                      {translate('Form')}
                    </SortCell>
                    <SortCell id="failRate" sort={sort} onSort={onSort} align="right">
                      {translate('Uygunsuzluk')}
                    </SortCell>
                    {canEdit && <TableCell align="right">{translate('İşlem|eylem')}</TableCell>}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((x, i) => (
                    <TableRow key={x.id} hover>
                      <TableCell align="right" sx={numCell}>
                        {x.sortOrder}
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2">{x.text}</Typography>
                        <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.25 }}>
                          {x.critical && <StatusBadge status="critical" label={translate('Kritik')} />}
                          <Typography variant="caption" color="text.secondary">
                            {ruleSummary(x)}
                          </Typography>
                        </Stack>
                      </TableCell>
                      <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>{x.sectionName ?? '–'}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{typeLabel(x.answerType)}</TableCell>
                      <TableCell align="right" sx={numCell}>
                        {x.scored ? x.weight : '–'}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {x.formCount}
                      </TableCell>
                      <TableCell align="right" sx={numCell}>
                        {x.answeredCount ? `${pctText(x.failRate)} (${x.failedCount}/${x.answeredCount})` : '–'}
                      </TableCell>
                      {canEdit && (
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          {canReorder && (
                            <>
                              <IconButton size="small" aria-label={translate('{sortOrder}. soruyu yukarı taşı', { sortOrder: x.sortOrder })} disabled={i === 0 || reorder.isPending} onClick={() => move(x.id, -1)}>
                                <ArrowUpIcon fontSize="inherit" />
                              </IconButton>
                              <IconButton size="small" aria-label={translate('{sortOrder}. soruyu aşağı taşı', { sortOrder: x.sortOrder })} disabled={i === rows.length - 1 || reorder.isPending} onClick={() => move(x.id, 1)}>
                                <ArrowDownIcon fontSize="inherit" />
                              </IconButton>
                            </>
                          )}
                          {x.archived ? (
                            <Button size="small" onClick={() => archive.mutate({ id: x.id, archived: false })}>
                              {translate('Geri al|arşiv')}
                            </Button>
                          ) : (
                            <>
                              <Button size="small" onClick={() => setEdit(x)}>
                                {translate('Düzenle')}
                              </Button>
                              <Button size="small" onClick={() => setArchiving(x)}>
                                {translate('Arşivle')}
                              </Button>
                            </>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            {translate('{n} soru listeleniyor.', { n: rows.length })}{canEdit && !canReorder && !archivedTab ? ` ${translate('Sırayı değiştirmek için süzgeçleri temizleyip sıra sütununa göre sıralayın.')}` : ''}
          </Typography>
        </Grid>
      </Grid>
      {edit && <QuestionDrawer meta={m} question={edit === 'new' ? null : edit} sections={sections.data.items} defaultSection={defaultSection} onClose={() => setEdit(null)} />}
      {bulk && <BulkDialog sections={sections.data.items} defaultSection={defaultSection} onClose={() => setBulk(false)} />}
      <ConfirmDialog
        open={!!archiving}
        title={translate('Soru arşivlensin mi?')}
        text={
          archiving
            ? archiving.formCount
              ? translate('"{soru}" yeni denetimlere girmez ve {n} formda atlanır. Eski denetimlerin puanı değişmez. Arşiv sekmesinden geri alınabilir.', { soru: archiving.text, n: archiving.formCount })
              : translate('"{soru}" yeni denetimlere girmez. Eski denetimlerin puanı değişmez. Arşiv sekmesinden geri alınabilir.', { soru: archiving.text })
            : ''
        }
        confirmLabel={translate('Arşivle')}
        busy={archive.isPending}
        error={archive.error}
        onConfirm={() => archiving && archive.mutate({ id: archiving.id, archived: true }, { onSuccess: () => setArchiving(null) })}
        onClose={() => {
          archive.reset();
          setArchiving(null);
        }}
      />
    </>
  );
}

