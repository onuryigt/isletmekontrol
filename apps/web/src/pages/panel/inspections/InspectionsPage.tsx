/**
 * Operasyon denetimleri: şube ve güne göre bütün denetimler. Açık,
 * geciken, tamamlanan, iptal ve arşiv sekmeleri; şube, form, sonuç,
 * arama ve tarih süzgeçleri adreste tutulur. Toplamlar süzgece göre
 * hesaplanır; liste CSV ya da Excel olarak indirilir.
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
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
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import {
  APPEAL_BADGE,
  INSPECTION_INVALIDATE,
  inspectionPath,
  inspectionQs,
  type InspectionMeta,
  type InspectionRow,
  pctText,
  useAuditors,
  useForms,
  useInspectionMeta,
  useInspections,
} from '../../../lib/inspections';
import { useAccountMutation } from '../../../lib/queries';
import {
  BranchPicker,
  DayField,
  ExportButtons,
  Filters,
  InspectionTabs,
  numCell,
  Pager,
  RangeFields,
  ResultBadge,
  SearchField,
  SortCell,
  sortRows,
  todayKey,
  usePage,
  useSort,
  useUrlParam,
  useUrlRange,
} from './common';
import { RepeatFails } from './RepeatFails';
import { t as translate, tx } from '../../../i18n';

const TABS = [
  { key: '', label: tx('Tümü') },
  { key: 'OPEN', label: tx('Açık') },
  { key: 'OVERDUE', label: tx('Geciken') },
  { key: 'COMPLETED', label: tx('Tamamlanan') },
  { key: 'itiraz', label: tx('İtiraz bekleyen') },
  { key: 'CANCELLED', label: tx('İptal edilen') },
  { key: 'arsiv', label: tx('Arşiv') },
] as const;

const SORT_KEYS = ['day', 'branch', 'form', 'auditor', 'score', 'failed'] as const;
type SortKey = (typeof SORT_KEYS)[number];

/** Yeni denetim: hemen başlat (kendisi yapar) ya da ileri güne planla ve kişiye ata. */
export function NewInspectionDialog({ meta, onClose }: { meta: InspectionMeta; onClose(): void }) {
  const navigate = useNavigate();
  const branches = meta.branches.filter((b) => b.canManage || b.canStart);
  const [branchId, setBranchId] = useState(branches.length === 1 ? branches[0].id : '');
  const branch = branches.find((b) => b.id === branchId);
  const [mode, setMode] = useState<'start' | 'plan'>('start');
  const [formId, setFormId] = useState('');
  const [plannedDay, setPlannedDay] = useState(todayKey());
  const [dueTime, setDueTime] = useState('18:00');
  const [auditorId, setAuditorId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const forms = useForms();
  const auditors = useAuditors(branch?.canManage && mode === 'plan' ? branchId : undefined);
  const usable = (forms.data?.items ?? []).filter((f) => !f.archived && f.questionCount > 0 && (!branch || f.businessIds.length === 0 || f.businessIds.includes(branch.businessId)));
  const create = useAccountMutation((api, body: Record<string, unknown>) => api.post<{ id: string }>('/inspections', body), INSPECTION_INVALIDATE);
  const canPlan = !!branch?.canManage;
  const effectiveMode = canPlan ? mode : 'start';

  const submit = () => {
    if (!branchId) return setError(translate('Şubeyi seçin.'));
    if (!formId) return setError(translate('Formu seçin.'));
    if (effectiveMode === 'plan' && !plannedDay) return setError(translate('Denetim gününü seçin.'));
    setError(null);
    const body = effectiveMode === 'start' ? { branchId, formId, start: true } : { branchId, formId, plannedDay, dueTime: dueTime || undefined, auditorId: auditorId || null };
    create.mutate(body, { onSuccess: (r) => (effectiveMode === 'start' ? navigate(inspectionPath(r.id)) : onClose()) });
  };

  return (
    <Dialog open onClose={create.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{translate('Yeni denetim')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <BranchPicker branches={branches} value={branchId} onChange={setBranchId} required fullWidth />
          <TextField select size="small" label={translate('Form')} value={usable.some((f) => f.id === formId) ? formId : ''} onChange={(e) => setFormId(e.target.value)} required fullWidth helperText={forms.data && usable.length === 0 ? translate('Bu şubede kullanılabilen form yok. Önce Formlar bölümünde form kurun.') : undefined}>
            {usable.map((f) => (
              <MenuItem key={f.id} value={f.id}>
                {f.name} · {translate('{n} soru · eşik %{oran}', { n: f.questionCount, oran: f.passPct })}
              </MenuItem>
            ))}
          </TextField>
          {canPlan && (
            <ToggleButtonGroup exclusive size="small" value={mode} onChange={(_, v: 'start' | 'plan' | null) => v && setMode(v)} aria-label={translate('Denetim zamanı')}>
              <ToggleButton value="start">{translate('Şimdi başlat')}</ToggleButton>
              <ToggleButton value="plan">{translate('İleri güne planla')}</ToggleButton>
            </ToggleButtonGroup>
          )}
          {effectiveMode === 'start' ? (
            <Typography variant="body2" color="text.secondary">
              {translate('Denetim bugün için açılır ve sizin adınıza başlar; soruları hemen yanıtlayabilirsiniz.')}
            </Typography>
          ) : (
            <>
              <Stack direction="row" spacing={1.5}>
                <DayField label={translate('Denetim günü')} value={plannedDay} onChange={setPlannedDay} min={todayKey()} required fullWidth />
                <TextField size="small" type="time" label={translate('Bitiş saati')} value={dueTime} onChange={(e) => setDueTime(e.target.value)} fullWidth slotProps={{ inputLabel: { shrink: true } }} />
              </Stack>
              <TextField select size="small" label={translate('Denetçi')} value={auditorId} onChange={(e) => setAuditorId(e.target.value)} fullWidth helperText={translate('Boş bırakılırsa şubede denetim yapabilen herkes başlatabilir.')}>
                <MenuItem value="">{translate('Atanmadı')}</MenuItem>
                {(auditors.data ?? []).map((a) => (
                  <MenuItem key={a.id} value={a.id}>
                    {a.name} · {a.roleName}
                  </MenuItem>
                ))}
              </TextField>
            </>
          )}
          {error && <Alert severity="warning">{error}</Alert>}
          <ErrorAlert error={create.error ?? forms.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={create.isPending}>
          {effectiveMode === 'start' ? translate('Başlat') : translate('Planla')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function sortValue(r: InspectionRow, key: SortKey): string | number | null {
  switch (key) {
    case 'day':
      return r.plannedDay;
    case 'branch':
      return r.branchName;
    case 'form':
      return r.formName;
    case 'auditor':
      return r.completedByName ?? r.auditorName;
    case 'score':
      return r.scorePct;
    case 'failed':
      return r.status === 'COMPLETED' ? r.failedCount : null;
  }
}

export function InspectionsPage() {
  const navigate = useNavigate();
  const meta = useInspectionMeta();
  const forms = useForms(true);
  const [tab, setTab] = useUrlParam('durum');
  const [branchId, setBranchId] = useUrlParam('sube');
  const [formId, setFormId] = useUrlParam('form');
  const [result, setResult] = useUrlParam('sonuc');
  const [q, setQ] = useUrlParam('ara');
  const { range, setRange, error: rangeError, today } = useUrlRange('last30');
  const [page, setPage] = usePage();
  const [sort, toggleSort] = useSort(SORT_KEYS, { key: 'day', dir: 'desc' });
  const [adding, setAdding] = useState(false);
  const m = meta.data;
  const appealTab = tab === 'itiraz';
  // Açık, geciken ve itirazı bekleyen denetimler günden bağımsız listelenir.
  const openTab = tab === 'OPEN' || tab === 'OVERDUE' || appealTab;
  const archived = tab === 'arsiv';
  const filter = {
    status: archived || appealTab ? undefined : tab || undefined,
    archived: archived || undefined,
    branchId: branchId || undefined,
    formId: formId || undefined,
    result: result && result !== 'appealed' ? result : undefined,
    appeal: appealTab ? 'PENDING' : result === 'appealed' ? 'ANY' : undefined,
    q: q.trim() || undefined,
    from: openTab ? undefined : range.from,
    to: openTab ? undefined : range.to,
  };
  const list = useInspections({ ...filter, page });
  const data = list.data;
  const rows = data ? sortRows(data.items, sort, sortValue) : [];
  const filtered = !!(branchId || formId || result || q.trim());
  const canCreate = !!m && m.branches.some((b) => b.canManage || b.canStart);

  return (
    <>
      <PageHeader
        title={translate('Operasyon denetimi')}
        subtitle={translate('Ağırlıklı sorularla tarihli şube denetimleri: puan, kritik maddeler, düzeltici görevler ve şube karşılaştırması.')}
        action={
          canCreate && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
              {translate('Yeni denetim')}
            </Button>
          )
        }
      />
      <InspectionTabs meta={m} />
      <Tabs value={TABS.some((t) => t.key === tab) ? tab : ''} onChange={(_, v: string) => setTab(v)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }} aria-label={translate('Denetim durumu')}>
        {TABS.filter((t) => t.key !== 'itiraz' || m?.acceptsAppeals || appealTab).map((t) => (
          <Tab key={t.key} value={t.key} label={t.key === 'OVERDUE' && data && !archived && tab !== 'OVERDUE' && data.totals.overdue ? `${translate(t.label)} (${data.totals.overdue})` : translate(t.label)} />
        ))}
      </Tabs>
      <Filters>
        <BranchPicker branches={m?.branches ?? []} value={branchId} onChange={setBranchId} allLabel={translate('Bütün şubeler')} />
        <TextField select size="small" label={translate('Form')} value={(forms.data?.items ?? []).some((f) => f.id === formId) ? formId : ''} onChange={(e) => setFormId(e.target.value)} sx={{ minWidth: 180 }}>
          <MenuItem value="">{translate('Bütün formlar')}</MenuItem>
          {(forms.data?.items ?? []).map((f) => (
            <MenuItem key={f.id} value={f.id}>
              {f.name}
              {f.archived ? ` ${translate('(arşivli)')}` : ''}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={translate('Sonuç')} value={result} onChange={(e) => setResult(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">{translate('Bütün sonuçlar')}</MenuItem>
          <MenuItem value="passed">{translate('Geçen')}</MenuItem>
          <MenuItem value="failed">{translate('Kalan|denetim')}</MenuItem>
          <MenuItem value="critical">{translate('Kritik uygunsuzluklu')}</MenuItem>
          {(m?.acceptsAppeals || result === 'appealed') && <MenuItem value="appealed">{translate('İtiraz edilen')}</MenuItem>}
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder={translate('Form, şube ya da not')} />
        {!openTab && <RangeFields range={range} onRange={setRange} today={today} />}
      </Filters>
      {rangeError && !openTab && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {(!tab || tab === 'COMPLETED') && m?.canViewReports && <RepeatFails branchId={branchId} formId={formId} />}
      {(list.isPending || meta.isPending) && <Loading />}
      <ErrorAlert error={list.error ?? meta.error} />

      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 4, xl: 2 }}>
              <StatTile label={translate('Denetim')} value={data.totals.count} note={translate('{completed} tamamlandı', { completed: data.totals.completed })} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, xl: 2 }}>
              <StatTile label={translate('Ortalama puan')} value={pctText(data.totals.avgPct)} note={translate('Tamamlananlar')} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, xl: 2 }}>
              <StatTile label={translate('Geçme oranı')} value={pctText(data.totals.passRate)} note={translate('{failed} denetim kaldı', { failed: data.totals.failed })} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, xl: 2 }}>
              <StatTile label={translate('Kritik uygunsuzluk')} value={data.totals.criticalFails} note={translate('Denetim sayısı')} trend={data.totals.criticalFails ? 'bad' : 'neutral'} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, xl: 2 }}>
              <StatTile label={translate('Açık / geciken')} value={`${data.totals.open} / ${data.totals.overdue}`} note={translate('Planlı ya da süren')} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, xl: 2 }}>
              <StatTile label={translate('Açık düzeltici görev')} value={data.totals.openTasks} note={translate('Tamamlananlardan')} />
            </Grid>
          </Grid>

          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }} flexWrap="wrap" useFlexGap spacing={1}>
            <Typography variant="body2" color="text.secondary">
              {openTab ? translate('Bütün günler') : `${fmtDate(range.from)} – ${fmtDate(range.to)}`} · {translate('{n} denetim', { n: data.count })}
            </Typography>
            <ExportButtons path={`/inspections/export${inspectionQs(filter)}`} name="denetimler" disabled={data.count === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState
              title={filtered ? translate('Süzgeçlere uyan denetim yok') : archived ? translate('Arşivde denetim yok') : translate('Bu görünümde denetim yok')}
              text={canCreate && !filtered && !archived ? translate('Bir form seçip denetimi hemen başlatın ya da ileri bir güne planlayın. Düzenli denetimler için Plan bölümünden zamanlama kurun.') : translate('Süzgeçleri, sekmeyi ya da tarih aralığını değiştirin.')}
              action={
                canCreate &&
                !filtered &&
                !archived && (
                  <Button variant="contained" onClick={() => setAdding(true)}>
                    {translate('Yeni denetim')}
                  </Button>
                )
              }
            />
          ) : (
            <>
              <TableContainer component={Card}>
                <Table size="small" aria-label={translate('Denetimler')}>
                  <TableHead>
                    <TableRow>
                      <SortCell id="day" sort={sort} onSort={toggleSort}>
                        {translate('Gün')}
                      </SortCell>
                      <SortCell id="branch" sort={sort} onSort={toggleSort}>
                        {translate('Şube')}
                      </SortCell>
                      <SortCell id="form" sort={sort} onSort={toggleSort}>
                        {translate('Form')}
                      </SortCell>
                      <SortCell id="auditor" sort={sort} onSort={toggleSort} sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                        {translate('Denetçi')}
                      </SortCell>
                      <TableCell>{translate('Durum')}</TableCell>
                      <SortCell id="score" sort={sort} onSort={toggleSort} align="right">
                        {translate('Puan|skor')}
                      </SortCell>
                      <SortCell id="failed" sort={sort} onSort={toggleSort} align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        {translate('Uygunsuz')}
                      </SortCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', lg: 'table-cell' } }}>
                        {translate('Görev')}
                      </TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.id} hover sx={{ cursor: 'pointer', ...(r.status === 'CANCELLED' ? { opacity: 0.6 } : {}) }} onClick={() => navigate(inspectionPath(r.id))}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          {fmtDate(r.plannedDay)}
                          <Typography variant="caption" color="text.secondary" display="block">
                            {r.completedAt ? translate('Bitti {tarih}', { tarih: fmtDateTime(r.completedAt) }) : r.dueAt ? translate('Son {tarih}', { tarih: fmtDateTime(r.dueAt) }) : r.scheduled ? translate('Zamanlanmış') : ''}
                          </Typography>
                        </TableCell>
                        <TableCell>{r.branchName}</TableCell>
                        <TableCell>
                          {r.formName}
                          {r.status !== 'COMPLETED' && r.status !== 'CANCELLED' && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              {translate('{yanitlanan} / {toplam} yanıt', { yanitlanan: r.answeredCount, toplam: r.questionCount })}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{r.completedByName ?? r.auditorName ?? translate('Atanmadı')}</TableCell>
                        <TableCell>
                          <ResultBadge row={r} />
                          {r.appealStatus && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              {translate(APPEAL_BADGE[r.appealStatus].label)}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right" sx={numCell}>
                          {r.status === 'COMPLETED' ? pctText(r.scorePct) : r.status === 'IN_PROGRESS' ? <Typography variant="caption">{translate('{puan} (anlık)', { puan: pctText(r.scorePct) })}</Typography> : '–'}
                        </TableCell>
                        <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                          {r.status === 'COMPLETED' ? `${r.failedCount}${r.criticalFailed ? ` (${translate('{n} kritik', { n: r.criticalFailed })})` : ''}` : '–'}
                        </TableCell>
                        <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', lg: 'table-cell' } }}>
                          {r.taskCount ? translate('{openTaskCount} açık / {taskCount}', { openTaskCount: r.openTaskCount, taskCount: r.taskCount }) : '–'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
              <Pager page={data.page} pageSize={data.pageSize} count={data.count} onPage={setPage} />
            </>
          )}
        </>
      )}
      {adding && m && <NewInspectionDialog meta={m} onClose={() => setAdding(false)} />}
    </>
  );
}
