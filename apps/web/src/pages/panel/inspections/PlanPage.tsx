/**
 * Denetim planı: şube başına düzenli denetimler. Haftanın belirli günleri
 * ya da ayın belirli günleri seçilir; o gün şubede planlı bir denetim
 * açılır, saatinde tamamlanmazsa gecikti sayılır ve yöneticiye bir kez
 * bildirilir. Denetçi atanmazsa şubede denetim izni olan herkes yapabilir.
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
import { useMemo, useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { fmtDate } from '../../../lib/format';
import { INSPECTION_INVALIDATE, type InspectionMeta, pctText, type Schedule, useAuditors, useForms, useInspectionMeta, useSchedules, WEEKDAYS } from '../../../lib/inspections';
import { useAccountMutation } from '../../../lib/queries';
import { BranchPicker, Filters, InspectionTabs, numCell, SortCell, sortRows, useSort, useUrlParam } from './common';

const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

function ScheduleDialog({ meta, schedule, onClose }: { meta: InspectionMeta; schedule: Schedule | null; onClose(): void }) {
  const branches = meta.branches.filter((b) => b.canManage);
  const [branchId, setBranchId] = useState(schedule?.branchId ?? (branches.length === 1 ? branches[0].id : ''));
  const [formId, setFormId] = useState(schedule?.formId ?? '');
  const [frequency, setFrequency] = useState<'WEEKLY' | 'MONTHLY'>(schedule?.frequency ?? 'WEEKLY');
  const [weekdays, setWeekdays] = useState<number[]>(schedule?.weekdays ?? [1]);
  const [monthDays, setMonthDays] = useState<number[]>(schedule?.monthDays ?? [1]);
  const [dueTime, setDueTime] = useState(schedule?.dueTime ?? '18:00');
  const [auditorId, setAuditorId] = useState(schedule?.auditorId ?? '');
  const forms = useForms();
  const auditors = useAuditors(branchId || undefined);
  const branch = meta.branches.find((b) => b.id === branchId);
  const usable = (forms.data?.items ?? []).filter((f) => !f.archived && (!branch || f.businessIds.length === 0 || f.businessIds.includes(branch.businessId)));
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (schedule ? api.patch(`/inspections/schedules/${schedule.id}`, body) : api.post('/inspections/schedules', body)),
    INSPECTION_INVALIDATE,
  );
  const days = frequency === 'WEEKLY' ? weekdays : monthDays;
  const valid = !!branchId && usable.some((f) => f.id === formId) && days.length > 0 && /^([01]\d|2[0-3]):[0-5]\d$/.test(dueTime);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{schedule ? 'Planı düzenle' : 'Yeni plan'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <BranchPicker branches={branches} value={branchId} onChange={setBranchId} required fullWidth />
          <TextField select size="small" label="Form" value={usable.some((f) => f.id === formId) ? formId : ''} onChange={(e) => setFormId(e.target.value)} required fullWidth helperText={usable.length === 0 && !forms.isPending ? 'Bu şubede kullanılabilecek form yok.' : undefined}>
            {usable.map((f) => (
              <MenuItem key={f.id} value={f.id}>
                {f.name} · {f.questionCount} soru
              </MenuItem>
            ))}
          </TextField>
          <ToggleButtonGroup exclusive size="small" value={frequency} onChange={(_, v) => v && setFrequency(v)} aria-label="Sıklık">
            <ToggleButton value="WEEKLY">Haftalık</ToggleButton>
            <ToggleButton value="MONTHLY">Aylık</ToggleButton>
          </ToggleButtonGroup>
          {frequency === 'WEEKLY' ? (
            <ToggleButtonGroup size="small" value={weekdays} onChange={(_, v: number[]) => setWeekdays([...v].sort((a, b) => a - b))} aria-label="Hafta günleri">
              {WEEKDAYS.map((d, i) => (
                <ToggleButton key={d} value={i + 1} aria-label={d}>
                  {d}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          ) : (
            <div>
              <ToggleButtonGroup size="small" value={monthDays} onChange={(_, v: number[]) => setMonthDays([...v].sort((a, b) => a - b))} aria-label="Ayın günleri" sx={{ flexWrap: 'wrap' }}>
                {MONTH_DAYS.map((d) => (
                  <ToggleButton key={d} value={d} sx={{ width: 40 }}>
                    {d}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                Ayda o gün yoksa (örneğin 31) denetim ayın son gününe açılır.
              </Typography>
            </div>
          )}
          {days.length === 0 && <Alert severity="warning">En az bir gün seçin.</Alert>}
          <TextField size="small" type="time" label="Tamamlanma saati" value={dueTime} onChange={(e) => setDueTime(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} helperText="Bu saate kadar tamamlanmayan denetim gecikti sayılır." />
          <TextField select size="small" label="Denetçi" value={auditorId} onChange={(e) => setAuditorId(e.target.value)} fullWidth disabled={!branchId} helperText="Atanmazsa şubede denetim izni olan herkes yapabilir.">
            <MenuItem value="">Atanmadı</MenuItem>
            {(auditors.data ?? []).map((a) => (
              <MenuItem key={a.id} value={a.id}>
                {a.name} · {a.roleName}
              </MenuItem>
            ))}
          </TextField>
          <ErrorAlert error={save.error ?? forms.error ?? auditors.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button
          variant="contained"
          disabled={!valid || save.isPending}
          onClick={() => save.mutate({ branchId, formId, frequency, weekdays: frequency === 'WEEKLY' ? weekdays : [], monthDays: frequency === 'MONTHLY' ? monthDays : [], dueTime, auditorId: auditorId || null }, { onSuccess: onClose })}
        >
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const SORT_KEYS = ['branch', 'form', 'next', 'generated', 'completed', 'missed', 'last'] as const;
type SortKey = (typeof SORT_KEYS)[number];

export function PlanPage() {
  const meta = useInspectionMeta();
  const [tab, setTab] = useUrlParam('durum');
  const [branchId, setBranchId] = useUrlParam('sube');
  const archivedTab = tab === 'arsiv';
  const schedules = useSchedules({ includeArchived: true, branchId: branchId || undefined });
  const [sort, onSort] = useSort<SortKey>(SORT_KEYS, { key: 'next', dir: 'asc' });
  const [edit, setEdit] = useState<Schedule | null | 'new'>(null);
  const [archiving, setArchiving] = useState<Schedule | null>(null);
  const archive = useAccountMutation((api, v: { id: string; archived: boolean }) => api.post(`/inspections/schedules/${v.id}/${v.archived ? 'archive' : 'restore'}`), INSPECTION_INVALIDATE);

  const all = schedules.data?.items ?? [];
  const rows = useMemo(
    () =>
      sortRows(
        all.filter((s) => s.archived === archivedTab),
        sort,
        (s, k) => {
          switch (k) {
            case 'branch':
              return s.branchName;
            case 'form':
              return s.formName;
            case 'next':
              return s.nextDay;
            case 'generated':
              return s.generated;
            case 'completed':
              return s.completed;
            case 'missed':
              return s.missed;
            case 'last':
              return s.lastPct;
          }
        },
      ),
    [all, archivedTab, sort],
  );

  if (meta.isPending) return <Loading />;
  if (!meta.data) return <ErrorAlert error={meta.error} />;
  const m = meta.data;
  const totals = rows.reduce((t, s) => ({ generated: t.generated + s.generated, completed: t.completed + s.completed, missed: t.missed + s.missed }), { generated: 0, completed: 0, missed: 0 });

  return (
    <>
      <PageHeader
        title="Denetim planı"
        subtitle="Şubelerde düzenli denetim günleri. Plan günü gelince denetim kendiliğinden açılır; saatinde tamamlanmazsa yöneticiye bildirilir."
        action={
          m.canPlan ? (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEdit('new')}>
              Yeni plan
            </Button>
          ) : undefined
        }
      />
      <InspectionTabs meta={m} />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mb: 1 }}>
        <Tabs data-tour="i-denetim-plan-durum" value={archivedTab ? 'arsiv' : ''} onChange={(_, v: string) => setTab(v)}>
          <Tab value="" label={`Etkin (${all.filter((s) => !s.archived).length})`} />
          <Tab value="arsiv" label={`Durdurulan (${all.filter((s) => s.archived).length})`} />
        </Tabs>
        <Filters>
          <BranchPicker branches={m.branches} value={branchId} onChange={setBranchId} allLabel="Bütün şubeler" />
        </Filters>
      </Stack>
      <ErrorAlert error={schedules.error ?? (archiving ? null : archive.error)} />
      {schedules.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          title={archivedTab ? 'Durdurulmuş plan yok' : 'Henüz denetim planı yok'}
          text={archivedTab ? undefined : 'Bir şube için form ve gün seçin; denetimler o günlerde kendiliğinden açılır.'}
        />
      ) : (
        <TableContainer component={Card}>
          <Table size="small" aria-label="Planlar">
            <TableHead>
              <TableRow>
                <SortCell id="branch" sort={sort} onSort={onSort}>
                  Şube
                </SortCell>
                <SortCell id="form" sort={sort} onSort={onSort}>
                  Form
                </SortCell>
                <TableCell>Sıklık</TableCell>
                <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Denetçi</TableCell>
                <SortCell id="next" sort={sort} onSort={onSort}>
                  Sıradaki
                </SortCell>
                <SortCell id="generated" sort={sort} onSort={onSort} align="right">
                  Açılan
                </SortCell>
                <SortCell id="completed" sort={sort} onSort={onSort} align="right">
                  Tamamlanan
                </SortCell>
                <SortCell id="missed" sort={sort} onSort={onSort} align="right">
                  Kaçan
                </SortCell>
                <SortCell id="last" sort={sort} onSort={onSort} align="right">
                  Son puan
                </SortCell>
                <TableCell align="right">İşlem</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.id} hover>
                  <TableCell>
                    {s.branchName}
                    <Typography variant="caption" color="text.secondary" display="block">
                      {s.businessName}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    {s.formName}
                    {s.formArchived && (
                      <>
                        {' '}
                        <StatusBadge status="locked" label="Form arşivde" />
                      </>
                    )}
                  </TableCell>
                  <TableCell>{s.description}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{s.auditorName ?? 'Atanmadı'}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{s.nextDay && !s.archived ? `${fmtDate(s.nextDay)} ${s.dueTime}` : '–'}</TableCell>
                  <TableCell align="right" sx={numCell}>
                    {s.generated}
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {s.completed}
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {s.missed ? <StatusBadge status="behind" label={String(s.missed)} /> : 0}
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {s.lastPct === null ? '–' : <StatusBadge status={s.lastPassed ? 'ahead' : 'behind'} label={pctText(s.lastPct)} />}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {s.canManage &&
                      (s.archived ? (
                        <Button size="small" disabled={s.formArchived} onClick={() => archive.mutate({ id: s.id, archived: false })}>
                          Yeniden başlat
                        </Button>
                      ) : (
                        <>
                          <Button size="small" onClick={() => setEdit(s)}>
                            Düzenle
                          </Button>
                          <Button size="small" onClick={() => setArchiving(s)}>
                            Durdur
                          </Button>
                        </>
                      ))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableHead>
              <TableRow>
                <TableCell colSpan={5}>Toplam ({rows.length} plan)</TableCell>
                <TableCell align="right" sx={numCell}>
                  {totals.generated}
                </TableCell>
                <TableCell align="right" sx={numCell}>
                  {totals.completed}
                </TableCell>
                <TableCell align="right" sx={numCell}>
                  {totals.missed}
                </TableCell>
                <TableCell colSpan={2} />
              </TableRow>
            </TableHead>
          </Table>
        </TableContainer>
      )}
      {edit && <ScheduleDialog meta={m} schedule={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title="Plan durdurulsun mu?"
        text={archiving ? `${archiving.branchName} şubesinde "${archiving.formName}" için yeni denetim açılmaz. Açılmış denetimler yerinde kalır. Durdurulanlar sekmesinden yeniden başlatılabilir.` : ''}
        confirmLabel="Durdur"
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
