/**
 * Denetim formları: soru bankasından seçilen soruların sıralı listesi,
 * geçme eşiği, hangi işletmelerde kullanılacağı ve uygunsuz maddeler için
 * otomatik düzeltici görev ayarı. Kopyala ile benzer bir form hızlıca
 * çıkarılır; arşivlenen formun planları da durur.
 */
import AddIcon from '@mui/icons-material/Add';
import ArrowDownIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpIcon from '@mui/icons-material/ArrowUpward';
import CloseIcon from '@mui/icons-material/Close';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Stack,
  Switch,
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
import { StatusBadge } from '../../../components/ui';
import { useFormDraft } from '../../../lib/formDraft';
import { fmtDateTime } from '../../../lib/format';
import { type Form, INSPECTION_INVALIDATE, type InspectionMeta, pctText, type Question, ruleSummary, useForm, useForms, useInspectionMeta, useQuestions } from '../../../lib/inspections';
import { useAccountMutation } from '../../../lib/queries';
import { InspectionTabs, numCell, SearchField, SortCell, sortRows, useSort, useUrlParam } from './common';
import { waitingIssues, useSurveyIssues } from './SurveyIssues';
import { SurveySummaryDialog } from './SurveySummaryDialog';
import { t as translate } from '../../../i18n';

interface FormDraft {
  name: string;
  description: string;
  questionIds: string[];
  passPct: string;
  businessIds: string[];
  autoTasks: boolean;
  taskDueDays: string;
  /** u-personel: personelin vardiya başında doldurduğu günlük evet/hayır anketi. */
  dailySurvey?: boolean;
}

export function formErrors(d: FormDraft): Partial<Record<keyof FormDraft, string>> {
  const e: Partial<Record<keyof FormDraft, string>> = {};
  if (d.name.trim().length < 2) e.name = translate('Form adı en az 2 karakter olmalı.');
  if (d.questionIds.length === 0) e.questionIds = translate('Forma en az bir soru ekleyin.');
  const p = Number(d.passPct);
  if (!Number.isInteger(p) || p < 1 || p > 100) e.passPct = translate('Eşik 1 ile 100 arasında tam sayı olmalı.');
  const t = Number(d.taskDueDays);
  if (!Number.isInteger(t) || t < 0 || t > 60) e.taskDueDays = translate('Süre 0 ile 60 gün arasında olmalı.');
  return e;
}

function FormDialog({ meta, formId, onClose }: { meta: InspectionMeta; formId: string | null; onClose(): void }) {
  const detail = useForm(formId);
  const bank = useQuestions({});
  if (formId && detail.isPending) return null;
  if (bank.isPending) return null;
  return <FormDialogBody meta={meta} form={detail.data ?? null} bank={(bank.data?.items ?? []).filter((q) => !q.archived)} onClose={onClose} />;
}

function FormDialogBody({ meta, form, bank, onClose }: { meta: InspectionMeta; form: (Form & { questions: Question[] }) | null; bank: Question[]; onClose(): void }) {
  const [d, setD] = useState<FormDraft>({
    name: form?.name ?? '',
    description: form?.description ?? '',
    // Arşivlenmiş sorular formda kalsa da denetime girmez; düzenlerken listeden çıkar.
    questionIds: form ? form.questionIds.filter((id) => bank.some((q) => q.id === id)) : [],
    passPct: String(form?.passPct ?? 80),
    businessIds: form?.businessIds ?? [],
    autoTasks: form?.autoTasks ?? true,
    taskDueDays: String(form?.taskDueDays ?? 3),
    dailySurvey: form?.dailySurvey ?? false,
  });
  const [touched, setTouched] = useState(false);
  const [pickQ, setPickQ] = useState('');
  const set = <K extends keyof FormDraft>(k: K, v: FormDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const errors = formErrors(d);
  // Günlük anket yalnız evet/hayır sorularıyla kurulur (sunucu da zorlar).
  const nonYesNo = d.dailySurvey ? d.questionIds.map((id) => bank.find((q) => q.id === id)).filter((q) => q && q.answerType !== 'YES_NO').length : 0;
  if (nonYesNo) errors.dailySurvey = translate('Günlük ankette yalnız evet/hayır soruları olabilir; {nonYesNo} soruyu çıkarın.', { nonYesNo });
  const valid = Object.keys(errors).length === 0;
  const byId = useMemo(() => new Map(bank.map((q) => [q.id, q])), [bank]);
  const chosen = d.questionIds.map((id) => byId.get(id)).filter((q): q is Question => !!q);
  const available = bank.filter((q) => !d.questionIds.includes(q.id) && (!pickQ || q.text.toLocaleLowerCase('tr').includes(pickQ.toLocaleLowerCase('tr'))));
  const weight = chosen.filter((q) => q.scored).reduce((s, q) => s + q.weight, 0);
  const critical = chosen.filter((q) => q.critical).length;
  const save = useAccountMutation((api, body: Record<string, unknown>) => (form ? api.patch(`/inspections/forms/${form.id}`, body) : api.post('/inspections/forms', body)), INSPECTION_INVALIDATE);
  const draft = useFormDraft({
    form: form ? null : 'denetim-formu',
    value: d.name.trim() || d.description.trim() || d.questionIds.length ? d : null,
    save,
    // Bu arada arşivlenen soru forma geri gelmez.
    restore: (v) => setD({ ...v, questionIds: v.questionIds.filter((id) => bank.some((q) => q.id === id)) }),
  });
  const move = (i: number, dir: -1 | 1) => {
    const ids = [...d.questionIds];
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    set('questionIds', ids);
  };
  const addSection = (sectionId: string | null) => set('questionIds', [...d.questionIds, ...available.filter((q) => q.sectionId === sectionId).map((q) => q.id)]);
  const submit = () => {
    setTouched(true);
    if (!valid) return;
    save.mutate(
      {
        name: d.name.trim(),
        description: d.description.trim() || null,
        questionIds: d.questionIds,
        passPct: Number(d.passPct),
        businessIds: d.businessIds,
        autoTasks: d.autoTasks,
        taskDueDays: Number(d.taskDueDays),
        dailySurvey: !!d.dailySurvey,
      },
      {
        onSuccess: () => {
          draft.clear();
          onClose();
        },
      },
    );
  };
  const show = (k: keyof FormDraft) => (touched ? errors[k] : undefined);
  const sectionsAvailable = [...new Map(available.map((q) => [q.sectionId, q.sectionName ?? translate('Bölümsüz')])).entries()];
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="lg" fullWidth>
      <DialogTitle>{form ? translate('Formu düzenle') : translate('Yeni denetim formu')}</DialogTitle>
      <DialogContent>
        {draft.notice}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid size={{ xs: 12, md: 4 }}>
            <Stack spacing={2}>
              {form && form.completedCount > 0 && <Alert severity="info">{translate('Değişiklikler yalnız bundan sonra açılan denetimlere yansır; tamamlanmış {n} denetim olduğu gibi kalır.', { n: form.completedCount })}</Alert>}
              <TextField size="small" label={translate('Form adı')} value={d.name} onChange={(e) => set('name', e.target.value)} required fullWidth autoFocus error={!!show('name')} helperText={show('name')} slotProps={{ htmlInput: { maxLength: 80 } }} />
              <TextField size="small" label={translate('Açıklama')} value={d.description} onChange={(e) => set('description', e.target.value)} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
              <TextField
                size="small"
                type="number"
                label={translate('Geçme eşiği (%)')}
                value={d.passPct}
                onChange={(e) => set('passPct', e.target.value)}
                fullWidth
                error={!!show('passPct')}
                helperText={show('passPct') ?? translate('Puan bu eşiğin altındaysa ya da kritik bir soru uygunsuzsa denetim kalır.')}
                slotProps={{ htmlInput: { min: 1, max: 100 } }}
              />
              <Autocomplete
                multiple
                size="small"
                options={meta.businesses}
                getOptionLabel={(b) => b.name}
                value={meta.businesses.filter((b) => d.businessIds.includes(b.id))}
                onChange={(_, v) => set('businessIds', v.map((b) => b.id))}
                renderInput={(p) => <TextField {...p} label={translate('İşletmeler')} helperText={translate('Boş bırakılırsa bütün işletmelerde kullanılır.')} />}
              />
              <FormControlLabel control={<Switch checked={d.autoTasks} onChange={(e) => set('autoTasks', e.target.checked)} />} label={translate('Uygunsuz maddeler için şubeye otomatik düzeltici görev aç')} />
              <TextField
                size="small"
                type="number"
                label={translate('Görev süresi (gün)')}
                value={d.taskDueDays}
                onChange={(e) => set('taskDueDays', e.target.value)}
                fullWidth
                error={!!show('taskDueDays')}
                helperText={show('taskDueDays') ?? translate('Düzeltici görevin son günü, denetim gününden bu kadar sonra. 0 aynı gün demektir.')}
                slotProps={{ htmlInput: { min: 0, max: 60 } }}
              />
              <FormControlLabel
                control={<Switch checked={!!d.dailySurvey} onChange={(e) => set('dailySurvey', e.target.checked)} />}
                label={translate('Günlük anket: personel vardiya başında telefonundan doldurur')}
              />
              {d.dailySurvey && (
                <Alert severity={errors.dailySurvey ? 'error' : 'info'}>
                  {errors.dailySurvey ?? translate('Yalnız evet/hayır soruları. Formun işletmelerindeki personel her gün bir kez doldurur; sonuçlar tarih başına evet yüzdesiyle görünür.')}
                </Alert>
              )}
              <Card variant="outlined" sx={{ p: 1.5 }}>
                <Typography variant="body2">
                  {translate('{n} soru · toplam ağırlık {agirlik} · {kritik} kritik', { n: chosen.length, agirlik: weight, kritik: critical })}
                </Typography>
              </Card>
            </Stack>
          </Grid>
          <Grid size={{ xs: 12, md: 4 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>
              {translate('Formdaki sorular')}
            </Typography>
            {show('questionIds') && (
              <Alert severity="error" sx={{ mb: 1 }}>
                {show('questionIds')}
              </Alert>
            )}
            {chosen.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {translate('Sağdaki listeden soru ekleyin.')}
              </Typography>
            ) : (
              <List dense aria-label={translate('Formdaki sorular')} sx={{ maxHeight: 460, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }}>
                {chosen.map((q, i) => (
                  <ListItem
                    key={q.id}
                    divider
                    secondaryAction={
                      <Stack direction="row">
                        <IconButton size="small" aria-label={translate('{n}. soruyu yukarı taşı', { n: i + 1 })} disabled={i === 0} onClick={() => move(i, -1)}>
                          <ArrowUpIcon fontSize="inherit" />
                        </IconButton>
                        <IconButton size="small" aria-label={translate('{n}. soruyu aşağı taşı', { n: i + 1 })} disabled={i === chosen.length - 1} onClick={() => move(i, 1)}>
                          <ArrowDownIcon fontSize="inherit" />
                        </IconButton>
                        <IconButton size="small" aria-label={translate('{n}. soruyu formdan çıkar', { n: i + 1 })} onClick={() => set('questionIds', d.questionIds.filter((x) => x !== q.id))}>
                          <CloseIcon fontSize="inherit" />
                        </IconButton>
                      </Stack>
                    }
                    sx={{ pr: 13 }}
                  >
                    <ListItemText primary={`${i + 1}. ${q.text}`} secondary={`${q.sectionName ?? translate('Bölümsüz')} · ${ruleSummary(q)}`} />
                  </ListItem>
                ))}
              </List>
            )}
          </Grid>
          <Grid size={{ xs: 12, md: 4 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>
              {translate('Soru bankası')}
            </Typography>
            <SearchField value={pickQ} onChange={setPickQ} placeholder={translate('Bankada ara')} />
            {sectionsAvailable.length > 0 && (
              <TextField select size="small" label={translate('Bölümü topluca ekle')} value="" onChange={(e) => addSection(e.target.value === 'none' ? null : e.target.value)} fullWidth sx={{ mt: 1 }}>
                {sectionsAvailable.map(([id, name]) => (
                  <MenuItem key={id ?? 'none'} value={id ?? 'none'}>
                    {name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <List dense aria-label={translate('Eklenebilecek sorular')} sx={{ maxHeight: 400, overflow: 'auto', mt: 1 }}>
              {available.map((q) => (
                <ListItem key={q.id} disablePadding>
                  <FormControlLabel
                    sx={{ m: 0, alignItems: 'flex-start', py: 0.5 }}
                    control={<Checkbox size="small" checked={false} onChange={() => set('questionIds', [...d.questionIds, q.id])} sx={{ pt: 0 }} />}
                    label={
                      <Box>
                        <Typography variant="body2">{q.text}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {q.sectionName ?? translate('Bölümsüz')} · {ruleSummary(q)}
                        </Typography>
                      </Box>
                    }
                  />
                </ListItem>
              ))}
              {available.length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  {bank.length === 0 ? translate('Soru bankası boş. Önce soru bankasına soru ekleyin.') : translate('Eklenecek başka soru yok.')}
                </Typography>
              )}
            </List>
          </Grid>
        </Grid>
        <ErrorAlert error={save.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending || (touched && !valid)}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const SORT_KEYS = ['name', 'questions', 'weight', 'pass', 'completed', 'avg', 'last'] as const;
type SortKey = (typeof SORT_KEYS)[number];

export function FormsPage() {
  const meta = useInspectionMeta();
  const [tab, setTab] = useUrlParam('durum');
  const [q, setQ] = useUrlParam('ara');
  const archivedTab = tab === 'arsiv';
  const forms = useForms(true);
  const issues = useSurveyIssues(!!forms.data?.items.some((f) => f.dailySurvey && !f.archived));
  const waiting = (id: string) => waitingIssues(issues.data, id).length;
  const [sort, onSort] = useSort<SortKey>(SORT_KEYS, { key: 'name', dir: 'asc' });
  const [edit, setEdit] = useState<string | null | 'new'>(null);
  const [archiving, setArchiving] = useState<Form | null>(null);
  const [survey, setSurvey] = useState<Form | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const archive = useAccountMutation((api, v: { id: string; archived: boolean }) => api.post<{ ok: true; schedulesArchived: number }>(`/inspections/forms/${v.id}/${v.archived ? 'archive' : 'restore'}`), INSPECTION_INVALIDATE);
  const duplicate = useAccountMutation((api, id: string) => api.post<Form>(`/inspections/forms/${id}/duplicate`), INSPECTION_INVALIDATE);

  const rows = useMemo(() => {
    const r = (forms.data?.items ?? []).filter((f) => f.archived === archivedTab && (!q || f.name.toLocaleLowerCase('tr').includes(q.toLocaleLowerCase('tr'))));
    return sortRows(r, sort, (f, k) => {
      switch (k) {
        case 'name':
          return f.name;
        case 'questions':
          return f.questionCount;
        case 'weight':
          return f.totalWeight;
        case 'pass':
          return f.passPct;
        case 'completed':
          return f.completedCount;
        case 'avg':
          return f.avgPct;
        case 'last':
          return f.lastCompletedAt;
      }
    });
  }, [forms.data, archivedTab, q, sort]);

  if (meta.isPending || forms.isPending) return <Loading />;
  if (!meta.data || !forms.data) return <ErrorAlert error={meta.error ?? forms.error} />;
  const canEdit = forms.data.canEdit;

  return (
    <>
      <PageHeader
        title={translate('Denetim formları')}
        subtitle={translate('Her form soru bankasından seçilen soruların sıralı listesidir. Denetim açılırken sorular o anki halleriyle kopyalanır.')}
        action={
          canEdit ? (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEdit('new')}>
              {translate('Yeni form')}
            </Button>
          ) : undefined
        }
      />
      <InspectionTabs meta={meta.data} />
      {notice && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mb: 1 }}>
        <Tabs data-tour="i-denetim-form-durum" value={archivedTab ? 'arsiv' : ''} onChange={(_, v: string) => setTab(v)}>
          <Tab value="" label={translate('Etkin ({length})', { length: forms.data.items.filter((f) => !f.archived).length })} />
          <Tab value="arsiv" label={translate('Arşiv ({length})', { length: forms.data.items.filter((f) => f.archived).length })} />
        </Tabs>
        <SearchField value={q} onChange={setQ} placeholder={translate('Form ara')} />
      </Stack>
      <ErrorAlert error={duplicate.error ?? (archiving ? null : archive.error)} />
      {rows.length === 0 ? (
        <EmptyState
          title={archivedTab ? translate('Arşivde form yok') : q ? translate('Aramaya uyan form yok') : translate('Henüz denetim formu yok')}
          text={archivedTab || q ? undefined : translate('Önce soru bankasına soruları ekleyin, sonra bir form oluşturup soruları seçin.')}
        />
      ) : (
        <TableContainer component={Card}>
          <Table size="small" aria-label={translate('Formlar')}>
            <TableHead>
              <TableRow>
                <SortCell id="name" sort={sort} onSort={onSort}>
                  {translate('Form')}
                </SortCell>
                <SortCell id="questions" sort={sort} onSort={onSort} align="right">
                  {translate('Soru')}
                </SortCell>
                <SortCell id="weight" sort={sort} onSort={onSort} align="right">
                  {translate('Ağırlık')}
                </SortCell>
                <SortCell id="pass" sort={sort} onSort={onSort} align="right">
                  {translate('Eşik')}
                </SortCell>
                <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>{translate('İşletme')}</TableCell>
                <SortCell id="completed" sort={sort} onSort={onSort} align="right">
                  {translate('Denetim')}
                </SortCell>
                <SortCell id="avg" sort={sort} onSort={onSort} align="right">
                  {translate('Ortalama')}
                </SortCell>
                <SortCell id="last" sort={sort} onSort={onSort} sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                  {translate('Son denetim')}
                </SortCell>
                {canEdit && <TableCell align="right">{translate('İşlem|eylem')}</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((f) => (
                <TableRow key={f.id} hover>
                  <TableCell>
                    <Typography variant="body2" fontWeight={500}>
                      {f.name}
                    </Typography>
                    <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
                      {f.criticalCount > 0 && <StatusBadge status="critical" label={translate('{criticalCount} kritik', { criticalCount: f.criticalCount })} />}
                      {f.autoTasks && <StatusBadge status="info" label={translate('Otomatik görev')} />}
                      {f.dailySurvey && <StatusBadge status="ontrack" label={translate('Günlük anket')} />}
                      {f.dailySurvey && (
                        <Button size="small" onClick={() => setSurvey(f)} aria-label={translate('{name} anket sonuçları', { name: f.name })}>
                          {translate('Anket sonuçları')}
                        </Button>
                      )}
                      {f.dailySurvey && waiting(f.id) > 0 && <StatusBadge status="behind" label={translate('{n} sorun tekrar ediyor', { n: waiting(f.id) })} />}
                      {f.scheduleCount > 0 && <StatusBadge status="ontrack" label={translate('{scheduleCount} plan', { scheduleCount: f.scheduleCount })} />}
                      {f.archivedQuestionCount > 0 && <StatusBadge status="behind" label={translate('{archivedQuestionCount} arşivli soru atlanır', { archivedQuestionCount: f.archivedQuestionCount })} />}
                      {f.description && (
                        <Typography variant="caption" color="text.secondary">
                          {f.description}
                        </Typography>
                      )}
                    </Stack>
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {f.questionCount}
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {f.totalWeight}
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    %{f.passPct}
                  </TableCell>
                  <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>{f.businessNames.length ? f.businessNames.join(', ') : translate('Tümü')}</TableCell>
                  <TableCell align="right" sx={numCell}>
                    {f.completedCount}
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {pctText(f.avgPct)}
                  </TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' }, whiteSpace: 'nowrap' }}>{f.lastCompletedAt ? fmtDateTime(f.lastCompletedAt) : '–'}</TableCell>
                  {canEdit && (
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {f.archived ? (
                        <Button size="small" onClick={() => archive.mutate({ id: f.id, archived: false }, { onSuccess: () => setNotice(translate('"{name}" arşivden çıkarıldı. Planları ayrıca geri almanız gerekir.', { name: f.name })) })}>
                          {translate('Geri al|arşiv')}
                        </Button>
                      ) : (
                        <>
                          <Button size="small" onClick={() => setEdit(f.id)}>
                            {translate('Düzenle')}
                          </Button>
                          <Button size="small" disabled={duplicate.isPending} onClick={() => duplicate.mutate(f.id, { onSuccess: (c) => setNotice(translate('"{name}" oluşturuldu.', { name: c.name })) })}>
                            {translate('Kopyala')}
                          </Button>
                          <Button size="small" onClick={() => setArchiving(f)}>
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
      {edit && <FormDialog meta={meta.data} formId={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {survey && <SurveySummaryDialog form={survey} branches={meta.data.branches} onClose={() => setSurvey(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title={translate('Form arşivlensin mi?')}
        text={
          archiving
            ? archiving.scheduleCount
              ? translate('"{name}" ile yeni denetim açılamaz. Formun {n} planı da durdurulur. Açık denetimler ve geçmiş sonuçlar yerinde kalır. Arşiv sekmesinden geri alınabilir.', { name: archiving.name, n: archiving.scheduleCount })
              : translate('"{name}" ile yeni denetim açılamaz. Açık denetimler ve geçmiş sonuçlar yerinde kalır. Arşiv sekmesinden geri alınabilir.', { name: archiving.name })
            : ''
        }
        confirmLabel={translate('Arşivle')}
        busy={archive.isPending}
        error={archive.error}
        onConfirm={() =>
          archiving &&
          archive.mutate(
            { id: archiving.id, archived: true },
            {
              onSuccess: (r) => {
                setNotice(r.schedulesArchived ? translate('"{name}" arşivlendi. {n} plan durduruldu.', { name: archiving.name, n: r.schedulesArchived }) : translate('"{name}" arşivlendi.', { name: archiving.name }));
                setArchiving(null);
              },
            },
          )
        }
        onClose={() => {
          archive.reset();
          setArchiving(null);
        }}
      />
    </>
  );
}
