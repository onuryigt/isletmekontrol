/**
 * Kişi ve rol planlama sınırları (56. aşama): kişi kartının "Mesai planlama"
 * bölümü ve planlama ayarlarındaki rol sınırları aynı formu kullanır.
 */
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useState } from 'react';

import { ErrorAlert, Loading } from '../../components/common';
import { SectionCard } from '../../components/ui';
import { useAccountMutation } from '../../lib/queries';
import {
  fmtHours,
  hoursToMinutes,
  LIMIT_SOURCE_LABEL,
  type LimitRow,
  minutesToHoursText,
  type Station,
  SUGGEST_INVALIDATE,
  usePersonLimits,
  useRoleLimits,
  WEEKDAYS,
  WORK_MODE_LABEL,
  type WorkMode,
} from '../../lib/shiftSuggest';
import { t as translate } from '../../i18n';

interface FormState {
  workMode: WorkMode | '';
  target: string;
  weeklyMax: string;
  dailyMax: string;
  minRest: string;
  consecutive: string;
  workDays: number[];
  stationIds: string[];
  note: string;
}

const toForm = (r: LimitRow | null): FormState => ({
  workMode: r?.workMode ?? '',
  target: minutesToHoursText(r?.weeklyTargetMinutes),
  weeklyMax: minutesToHoursText(r?.weeklyMaxMinutes),
  dailyMax: minutesToHoursText(r?.dailyMaxMinutes),
  minRest: r?.minRestHours === null || r?.minRestHours === undefined ? '' : String(r.minRestHours),
  consecutive: r?.maxConsecutiveDays === null || r?.maxConsecutiveDays === undefined ? '' : String(r.maxConsecutiveDays),
  workDays: r?.workDays ?? [],
  stationIds: r?.stationIds ?? [],
  note: r?.note ?? '',
});

const intOrNull = (t: string): number | null => (t.trim() ? Number(t) : null);

/** Formu gövdeye çevirir; hatalıysa ilk hatanın metni. */
export function formBody(f: FormState): { body?: object; error?: string } {
  const target = hoursToMinutes(f.target);
  const weeklyMax = hoursToMinutes(f.weeklyMax);
  const dailyMax = hoursToMinutes(f.dailyMax);
  const minRest = intOrNull(f.minRest);
  const consecutive = intOrNull(f.consecutive);
  if (Number.isNaN(target) || (target !== null && target > 6000)) return { error: translate('Haftalık hedef saat 0 ile 100 arasında olmalı.') };
  if (Number.isNaN(weeklyMax) || (weeklyMax !== null && (weeklyMax < 60 || weeklyMax > 6000))) return { error: translate('Haftalık en fazla süre 1 ile 100 saat arasında olmalı.') };
  if (Number.isNaN(dailyMax) || (dailyMax !== null && (dailyMax < 60 || dailyMax > 1440))) return { error: translate('Günlük en fazla süre 1 ile 24 saat arasında olmalı.') };
  if (minRest !== null && (!Number.isInteger(minRest) || minRest < 0 || minRest > 24)) return { error: translate('En az dinlenme 0 ile 24 saat arasında olmalı.') };
  if (consecutive !== null && (!Number.isInteger(consecutive) || consecutive < 1 || consecutive > 13)) return { error: translate('Üst üste en fazla gün 1 ile 13 arasında olmalı.') };
  if (target !== null && weeklyMax !== null && target > weeklyMax) return { error: translate('Haftalık hedef, haftalık en fazla süreyi geçemez.') };
  return {
    body: {
      workMode: f.workMode || null,
      weeklyTargetMinutes: target,
      weeklyMaxMinutes: weeklyMax,
      dailyMaxMinutes: dailyMax,
      minRestHours: minRest,
      maxConsecutiveDays: consecutive,
      workDays: f.workDays,
      stationIds: f.stationIds,
      note: f.note.trim() || null,
    },
  };
}

function LimitsForm({ value, onChange, stations }: { value: FormState; onChange(next: FormState): void; stations: Station[] }) {
  const set = (patch: Partial<FormState>) => onChange({ ...value, ...patch });
  const num = (t: string) => t.replace(/[^\d,.]/g, '');
  return (
    <Stack spacing={2} sx={{ mt: 1 }}>
      <TextField select label={translate('Çalışma şekli')} value={value.workMode} onChange={(e) => set({ workMode: e.target.value as WorkMode | '' })}>
        <MenuItem value="">{translate('Belirtilmemiş')}</MenuItem>
        {(Object.keys(WORK_MODE_LABEL) as WorkMode[]).map((k) => (
          <MenuItem key={k} value={k}>
            {translate(WORK_MODE_LABEL[k])}
          </MenuItem>
        ))}
      </TextField>
      <Grid container spacing={2}>
        <Grid size={{ xs: 12, sm: 6 }}>
          <TextField fullWidth label={translate('Haftalık hedef (saat)')} value={value.target} onChange={(e) => set({ target: num(e.target.value) })} helperText={translate('Plan önerisi bu süreyi doldurmaya çalışır.')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <TextField fullWidth label={translate('Haftalık en fazla (saat)')} value={value.weeklyMax} onChange={(e) => set({ weeklyMax: num(e.target.value) })} helperText={translate('İşletmenin haftalık süresinden fazla olamaz.')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
        </Grid>
        <Grid size={{ xs: 12, sm: 4 }}>
          <TextField fullWidth label={translate('Günlük en fazla (saat)')} value={value.dailyMax} onChange={(e) => set({ dailyMax: num(e.target.value) })} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
        </Grid>
        <Grid size={{ xs: 12, sm: 4 }}>
          <TextField fullWidth label={translate('En az dinlenme (saat)')} value={value.minRest} onChange={(e) => set({ minRest: e.target.value.replace(/\D/g, '') })} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
        </Grid>
        <Grid size={{ xs: 12, sm: 4 }}>
          <TextField fullWidth label={translate('Üst üste en fazla gün')} value={value.consecutive} onChange={(e) => set({ consecutive: e.target.value.replace(/\D/g, '') })} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
        </Grid>
      </Grid>
      <Box>
        <Typography variant="body2" sx={{ mb: 0.5 }}>
          {translate('Çalışabildiği günler')}
        </Typography>
        <Stack direction="row" useFlexGap flexWrap="wrap">
          {WEEKDAYS.map((d) => (
            <FormControlLabel
              key={d.n}
              control={
                <Checkbox
                  checked={value.workDays.includes(d.n)}
                  onChange={(e) => set({ workDays: e.target.checked ? [...value.workDays, d.n].sort((a, b) => a - b) : value.workDays.filter((x) => x !== d.n) })}
                />
              }
              label={translate(d.short)}
            />
          ))}
        </Stack>
        <Typography variant="caption" color="text.secondary">
          {translate('Hiçbiri seçilmezse her gün çalışabilir.')}
        </Typography>
      </Box>
      {stations.length > 0 && (
        <TextField
          select
          label={translate('İstasyonlar')}
          value={value.stationIds}
          onChange={(e) => set({ stationIds: typeof e.target.value === 'string' ? e.target.value.split(',') : (e.target.value as string[]) })}
          helperText={translate('İlk seçilen ana istasyondur. Boşsa her istasyonda çalışabilir.')}
          slotProps={{
            select: {
              multiple: true,
              renderValue: (sel) => (
                <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
                  {(sel as string[]).map((id, i) => (
                    <Chip key={id} size="small" label={`${stations.find((s) => s.id === id)?.name ?? translate('İstasyon')}${i === 0 ? ' ' + translate('(ana)') : ''}`} />
                  ))}
                </Stack>
              ),
            },
          }}
        >
          {stations.map((s) => (
            <MenuItem key={s.id} value={s.id}>
              {s.name}
            </MenuItem>
          ))}
        </TextField>
      )}
      <TextField label={translate('Planlama notu')} value={value.note} onChange={(e) => set({ note: e.target.value.slice(0, 500) })} multiline minRows={2} helperText={translate('Planı yapanlar görür (ör. okul günleri öğleden sonra).')} />
    </Stack>
  );
}

function LimitsDialog({ open, title, initial, stations, busy, error, onClose, onSave }: { open: boolean; title: string; initial: LimitRow | null; stations: Station[]; busy: boolean; error: unknown; onClose(): void; onSave(body: object): void }) {
  const [form, setForm] = useState<FormState>(toForm(initial));
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setForm(toForm(initial));
      setProblem(null);
    }
  }, [open, initial]);
  const save = () => {
    const r = formBody(form);
    if (r.error) setProblem(r.error);
    else onSave(r.body!);
  };
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={error} />
        {problem && <Alert severity="warning">{problem}</Alert>}
        <LimitsForm value={form} onChange={setForm} stations={stations} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{translate('Vazgeç')}</Button>
        <Button onClick={() => onSave({ workDays: [], stationIds: [] })} disabled={busy}>
          {translate('Sınırları kaldır')}
        </Button>
        <Button variant="contained" onClick={save} disabled={busy}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const src = (s: { source: keyof typeof LIMIT_SOURCE_LABEL }) => ` (${translate(LIMIT_SOURCE_LABEL[s.source])})`;

/** Kişi kartında "Mesai planlama": geçerli sınırlar ve kaynakları; düzenleme yetkisi varsa form. */
export function PersonPlanningLimitsCard({ membershipId }: { membershipId: string }) {
  const q = usePersonLimits(membershipId);
  const [open, setOpen] = useState(false);
  const save = useAccountMutation((api, body: object) => api.put(`/planning/limits/people/${membershipId}`, body), SUGGEST_INVALIDATE);
  if (q.isPending) return <Loading rows={2} />;
  if (q.error) return <ErrorAlert error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  const e = d.effective;
  const stationNames = e.stationIds.value.map((id, i) => `${d.stations.find((s) => s.id === id)?.name ?? translate('İstasyon')}${i === 0 ? ' ' + translate('(ana)') : ''}`);
  const rows: [string, string][] = [
    [translate('Çalışma şekli'), e.workMode.value ? translate(WORK_MODE_LABEL[e.workMode.value]) + src(e.workMode) : translate('Belirtilmemiş')],
    [translate('Haftalık hedef'), e.weeklyTargetMinutes.value === null ? translate('Hedef yok') : fmtHours(e.weeklyTargetMinutes.value) + src(e.weeklyTargetMinutes)],
    [translate('Haftalık en fazla'), e.weeklyMaxMinutes.value === null ? translate('Sınır yok') : fmtHours(e.weeklyMaxMinutes.value) + src(e.weeklyMaxMinutes)],
    [translate('Günlük en fazla'), e.dailyMaxMinutes.value === null ? translate('Sınır yok') : fmtHours(e.dailyMaxMinutes.value) + src(e.dailyMaxMinutes)],
    [translate('En az dinlenme'), translate('{n} sa', { n: e.minRestHours.value }) + src(e.minRestHours)],
    [translate('Üst üste en fazla gün'), e.maxConsecutiveDays.value === null ? translate('Sınır yok') : translate('{n} gün', { n: e.maxConsecutiveDays.value }) + src(e.maxConsecutiveDays)],
    [translate('Çalışabildiği günler'), e.workDays.value.length ? WEEKDAYS.filter((w) => e.workDays.value.includes(w.n)).map((w) => translate(w.short)).join(', ') + src(e.workDays) : translate('Her gün')],
    [translate('İstasyonlar'), stationNames.length ? stationNames.join(', ') + src(e.stationIds) : translate('Hepsi')],
  ];
  return (
    <SectionCard
      title={translate('Mesai planlama')}
      subtitle={translate('Plan önerisi ve vardiya uyarıları bu sınırlara bakar. Öncelik: kişi, sonra rol ({rol}), sonra işletme.', { rol: d.roleName })}
      action={d.canEdit && <Button onClick={() => setOpen(true)}>{translate('Sınırları düzenle')}</Button>}
    >
      <TableContainer>
        <Table size="small" aria-label={translate('Mesai planlama sınırları')}>
          <TableBody>
            {rows.map(([k, v]) => (
              <TableRow key={k}>
                <TableCell sx={{ width: 220, color: 'text.secondary' }}>{k}</TableCell>
                <TableCell>{v}</TableCell>
              </TableRow>
            ))}
            {d.person?.note && (
              <TableRow>
                <TableCell sx={{ color: 'text.secondary' }}>{translate('Planlama notu')}</TableCell>
                <TableCell sx={{ whiteSpace: 'pre-wrap' }}>{d.person.note}</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
      <LimitsDialog
        open={open}
        title={translate('{kisi}: mesai planlama', { kisi: d.personName })}
        initial={d.person}
        stations={d.stations}
        busy={save.isPending}
        error={save.error}
        onClose={() => {
          save.reset();
          setOpen(false);
        }}
        onSave={(body) => save.mutate(body, { onSuccess: () => setOpen(false) })}
      />
    </SectionCard>
  );
}

/** Planlama ayarlarında rol düzeyindeki sınırlar. */
export function RolePlanningLimitsCard() {
  const q = useRoleLimits();
  const [editing, setEditing] = useState<{ id: string; name: string; limits: LimitRow | null } | null>(null);
  const save = useAccountMutation((api, v: { id: string; body: object }) => api.put(`/planning/limits/roles/${v.id}`, v.body), SUGGEST_INVALIDATE);
  if (q.isPending) return <Loading rows={2} />;
  if (q.error) return <ErrorAlert error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  const roles = d.roles.filter((r) => !r.isOwner);
  return (
    <SectionCard
      title={translate('Rol planlama sınırları')}
      subtitle={translate('Bir roldeki herkese geçen hedef ve sınırlar (ör. yarı zamanlı rolü için haftalık 20 saat). Kişiye özel sınır her zaman önce gelir; işletme kurallarını yalnızca daraltabilir.')}
    >
      {!d.canEdit && <Alert severity="info" sx={{ mb: 2 }}>{translate('Rol sınırları bütün hesabı etkilediği için hesap genelinde vardiya yönetimi yetkisiyle değiştirilir.')}</Alert>}
      <TableContainer>
        <Table size="small" aria-label={translate('Rol planlama sınırları')}>
          <TableHead>
            <TableRow>
              <TableCell>{translate('Rol')}</TableCell>
              <TableCell align="right">{translate('Kişi')}</TableCell>
              <TableCell>{translate('Çalışma şekli')}</TableCell>
              <TableCell align="right">{translate('Hedef')}</TableCell>
              <TableCell align="right">{translate('Haftalık en fazla')}</TableCell>
              <TableCell align="right">{translate('Günlük en fazla')}</TableCell>
              <TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {roles.map((r) => (
              <TableRow key={r.id}>
                <TableCell>{r.name}</TableCell>
                <TableCell align="right">{r.members}</TableCell>
                <TableCell>{r.limits?.workMode ? translate(WORK_MODE_LABEL[r.limits.workMode]) : '-'}</TableCell>
                <TableCell align="right">{r.limits?.weeklyTargetMinutes != null ? fmtHours(r.limits.weeklyTargetMinutes) : '-'}</TableCell>
                <TableCell align="right">{r.limits?.weeklyMaxMinutes != null ? fmtHours(r.limits.weeklyMaxMinutes) : '-'}</TableCell>
                <TableCell align="right">{r.limits?.dailyMaxMinutes != null ? fmtHours(r.limits.dailyMaxMinutes) : '-'}</TableCell>
                <TableCell align="right">
                  {d.canEdit && (
                    <Button size="small" onClick={() => setEditing(r)} aria-label={translate('{name} sınırlarını düzenle', { name: r.name })}>
                      {translate('Düzenle')}
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <LimitsDialog
        open={!!editing}
        title={translate('{rol} rolü: planlama sınırları', { rol: editing?.name ?? '' })}
        initial={editing?.limits ?? null}
        stations={d.stations}
        busy={save.isPending}
        error={save.error}
        onClose={() => {
          save.reset();
          setEditing(null);
        }}
        onSave={(body) => editing && save.mutate({ id: editing.id, body }, { onSuccess: () => setEditing(null) })}
      />
    </SectionCard>
  );
}
