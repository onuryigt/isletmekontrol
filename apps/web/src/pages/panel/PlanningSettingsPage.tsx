/**
 * Planlama ayarları (41. aşama): istasyonlar, hazır vardiyalar, kadro kuralları
 * ve dinlenme / ardışık gün kuralları. Her kural "uyar" ya da "engelle" kipinde
 * çalışır; vardiya yazılırken çakışma penceresinde aynı sözlerle görünür.
 */
import { green } from '@mui/material/colors';
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormLabel,
  MenuItem,
  Radio,
  RadioGroup,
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
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import type { PlanningMode, PlanningRules, QuickShift, StaffingRule, Station } from '../../api/phase41';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { StatusBadge } from '../../components/ui';
import { can } from '../../lib/permissions';
import { minuteOf, minutesLabel, MODE_LABEL, PLANNING_KEYS, usePlanningRules, useQuickShifts, useQuickShiftSuggestions, useStaffingRules, useStations, WEEKDAYS } from '../../lib/phase41';
import { useAccountMutation, useBranches, useBusinesses } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { BranchSelect } from './BranchFilter';
import { RolePlanningLimitsCard } from './PlanningLimits';
import { StaffingSuggestDialog } from './StaffingSuggestDialog';
import { t as translate, tx } from '../../i18n';

const TABS = [
  { slug: 'istasyonlar', label: tx('İstasyonlar') },
  { slug: 'hazir-vardiyalar', label: tx('Hazır vardiyalar') },
  { slug: 'kadro', label: tx('Kadro kuralları') },
  { slug: 'kurallar', label: tx('Dinlenme ve ardışık gün') },
  { slug: 'rol-sinirlari', label: tx('Rol sınırları') },
] as const;
type TabSlug = (typeof TABS)[number]['slug'];

function ModeField({ label, value, onChange, disabled }: { label: string; value: PlanningMode; onChange(v: PlanningMode): void; disabled?: boolean }) {
  const id = useId();
  return (
    <FormControl disabled={disabled}>
      <FormLabel id={id}>{label}</FormLabel>
      <RadioGroup row aria-labelledby={id} value={value} onChange={(e) => onChange(e.target.value as PlanningMode)}>
        <FormControlLabel value="WARN" control={<Radio />} label={translate('Uyar (yönetici onaylarsa yazılır)')} />
        <FormControlLabel value="BLOCK" control={<Radio />} label={translate('Engelle (vardiya yazılamaz)')} />
      </RadioGroup>
    </FormControl>
  );
}

/** Etkin / arşiv düğmeleri ve "ekle" düğmesi olan liste başlığı. */
function ListBar({ archived, onArchived, action }: { archived: boolean; onArchived(v: boolean): void; action?: ReactNode }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
      <Button size="small" variant={archived ? 'text' : 'outlined'} aria-pressed={!archived} onClick={() => onArchived(false)}>
        {translate('Etkin')}
      </Button>
      <Button size="small" variant={archived ? 'outlined' : 'text'} aria-pressed={archived} onClick={() => onArchived(true)}>
        {translate('Arşiv')}
      </Button>
      <Box sx={{ flex: 1 }} />
      {action}
    </Stack>
  );
}

type Archiving = { path: string; name: string; restore: boolean };

function useArchive() {
  const [target, setTarget] = useState<Archiving | null>(null);
  const run = useAccountMutation((api, t: Archiving) => api.post(`${t.path}/${t.restore ? 'restore' : 'archive'}`, {}), PLANNING_KEYS);
  const dialog = (
    <ConfirmDialog
      open={!!target}
      title={target?.restore ? translate('Arşivden geri alınsın mı?') : translate('Arşive kaldırılsın mı?')}
      text={
        target?.restore
          ? translate('"{name}" yeniden kullanıma açılır.', { name: target.name })
          : translate('"{ad}" listelerden kalkar; geçmiş kayıtlar değişmez. Arşiv sekmesinden geri alabilirsiniz.', { ad: target?.name ?? '' })
      }
      confirmLabel={target?.restore ? translate('Geri al|arşiv') : translate('Arşive kaldır')}
      danger={!target?.restore}
      busy={run.isPending}
      error={run.error}
      onClose={() => {
        setTarget(null);
        run.reset();
      }}
      onConfirm={() => target && run.mutate(target, { onSuccess: () => setTarget(null) })}
    />
  );
  return { ask: setTarget, dialog };
}

// ---------------------------------------------------------------------------
// İstasyonlar
// ---------------------------------------------------------------------------

function StationsTab({ businessId, canEdit }: { businessId: string; canEdit: boolean }) {
  const [archived, setArchived] = useState(false);
  const list = useStations(businessId, archived);
  const [editing, setEditing] = useState<Station | 'new' | null>(null);
  const archive = useArchive();
  return (
    <>
      <ListBar
        archived={archived}
        onArchived={setArchived}
        action={
          canEdit && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              {translate('İstasyon ekle')}
            </Button>
          )
        }
      />
      <ErrorAlert error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : !list.data?.length ? (
        <EmptyState
          title={archived ? translate('Arşivde istasyon yok') : translate('Henüz istasyon yok')}
          text={archived ? translate('Arşive kaldırdığınız istasyonlar burada görünür.') : translate('Bar, kasa, mutfak gibi çalışma yerlerini ekleyin; vardiya yazarken kişinin nerede çalışacağını seçebilirsiniz.')}
        />
      ) : (
        <TableContainer component={Card}>
          <Table size="small" aria-label={translate('İstasyonlar')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('İstasyon')}</TableCell>
                <TableCell align="right">{translate('İşlem|eylem')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.data.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Box aria-hidden sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: s.color ?? 'action.disabled' }} />
                      <Typography variant="body2" fontWeight={600}>
                        {s.name}
                      </Typography>
                    </Stack>
                  </TableCell>
                  <TableCell align="right">
                    {canEdit &&
                      (archived ? (
                        <Button size="small" onClick={() => archive.ask({ path: `/planning/stations/${s.id}`, name: s.name, restore: true })}>
                          {translate('Geri al|arşiv')}
                        </Button>
                      ) : (
                        <>
                          <Button size="small" onClick={() => setEditing(s)}>
                            {translate('Düzenle')}
                          </Button>
                          <Button size="small" color="error" onClick={() => archive.ask({ path: `/planning/stations/${s.id}`, name: s.name, restore: false })}>
                            {translate('Arşive kaldır')}
                          </Button>
                        </>
                      ))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {editing && <StationDialog businessId={businessId} station={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {archive.dialog}
    </>
  );
}

function StationDialog({ businessId, station, onClose }: { businessId: string; station?: Station; onClose(): void }) {
  const [name, setName] = useState(station?.name ?? '');
  const [color, setColor] = useState(station?.color ?? green[800]);
  const save = useAccountMutation(
    (api, body: object) => (station ? api.patch<Station>(`/planning/stations/${station.id}`, body) : api.post<Station>('/planning/stations', { businessId, ...body })),
    PLANNING_KEYS,
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ name: name.trim(), color }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{station ? translate('İstasyonu düzenle') : translate('İstasyon ekle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label={translate('İstasyon adı')} value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder={translate('Örn. Bar')} slotProps={{ htmlInput: { maxLength: 60 } }} />
            <TextField type="color" label={translate('Renk')} value={color} onChange={(e) => setColor(e.target.value)} helperText={translate('Planda istasyonu ayırt etmek için.')} slotProps={{ inputLabel: { shrink: true } }} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={!name.trim() || save.isPending}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Hazır vardiyalar
// ---------------------------------------------------------------------------

function QuickShiftsTab({ businessId, canEdit }: { businessId: string; canEdit: boolean }) {
  const [archived, setArchived] = useState(false);
  const list = useQuickShifts(businessId, archived);
  const [editing, setEditing] = useState<QuickShift | 'new' | null>(null);
  const archive = useArchive();
  return (
    <>
      <ListBar
        archived={archived}
        onArchived={setArchived}
        action={
          canEdit && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              {translate('Hazır vardiya ekle')}
            </Button>
          )
        }
      />
      <ErrorAlert error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : !list.data?.length ? (
        <EmptyState
          title={archived ? translate('Arşivde hazır vardiya yok') : translate('Henüz hazır vardiya yok')}
          text={archived ? translate('Arşive kaldırdığınız hazır vardiyalar burada görünür.') : translate('Sık kullandığınız saat aralıklarını (açılış, kapanış gibi) ekleyin; vardiya yazarken tek dokunuşla seçersiniz.')}
        />
      ) : (
        <TableContainer component={Card}>
          <Table size="small" aria-label={translate('Hazır vardiyalar')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Ad')}</TableCell>
                <TableCell>{translate('Saat')}</TableCell>
                <TableCell>{translate('Süre')}</TableCell>
                <TableCell>{translate('İstasyon')}</TableCell>
                <TableCell align="right">{translate('İşlem|eylem')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.data.map((q) => (
                <TableRow key={q.id}>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600}>
                      {q.name}
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {q.start}–{q.end}
                    {q.overnight && (
                      <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                        {translate('ertesi gün biter')}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>{minutesLabel(q.durationMinutes)}</TableCell>
                  <TableCell>{q.stationName ?? '–'}</TableCell>
                  <TableCell align="right">
                    {canEdit &&
                      (archived ? (
                        <Button size="small" onClick={() => archive.ask({ path: `/planning/quick-shifts/${q.id}`, name: q.name, restore: true })}>
                          {translate('Geri al|arşiv')}
                        </Button>
                      ) : (
                        <>
                          <Button size="small" onClick={() => setEditing(q)}>
                            {translate('Düzenle')}
                          </Button>
                          <Button size="small" color="error" onClick={() => archive.ask({ path: `/planning/quick-shifts/${q.id}`, name: q.name, restore: false })}>
                            {translate('Arşive kaldır')}
                          </Button>
                        </>
                      ))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {canEdit && !archived && <FrequentHours businessId={businessId} />}
      {editing && <QuickShiftDialog businessId={businessId} quick={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {archive.dialog}
    </>
  );
}

/** Son haftalarda sık yazılan saatler; dokununca adı sorulup hazır vardiya olur. */
function FrequentHours({ businessId }: { businessId: string }) {
  const rules = usePlanningRules(businessId);
  const q = useQuickShiftSuggestions(businessId, rules.data?.weeklyMode !== undefined);
  const [picked, setPicked] = useState<{ start: string; end: string } | null>(null);
  if (!q.data?.items.length) return null;
  return (
    <Box component="section" aria-label={translate('Sık kullandığınız saatler')} sx={{ mt: 3 }}>
      <Typography variant="subtitle1" component="h2" fontWeight={600}>
        {translate('Sık kullandığınız saatler')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {translate('Son {n} haftanın vardiyalarından. Dokununca hazır vardiya olarak eklersiniz.', { n: q.data.weeks })}
      </Typography>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
        {q.data.items.map((i) => (
          <Button key={`${i.startMinute}-${i.endMinute}`} variant="outlined" startIcon={<AddIcon />} onClick={() => setPicked({ start: i.start, end: i.end })}>
            {translate('{saat} · {n} kez', { saat: `${i.start}–${i.end}`, n: i.count })}
          </Button>
        ))}
      </Stack>
      {picked && <QuickShiftDialog businessId={businessId} initial={picked} onClose={() => setPicked(null)} />}
    </Box>
  );
}

function QuickShiftDialog({ businessId, quick, initial, onClose }: { businessId: string; quick?: QuickShift; initial?: { start: string; end: string }; onClose(): void }) {
  const stations = useStations(businessId);
  const [name, setName] = useState(quick?.name ?? '');
  const [start, setStart] = useState(quick?.start ?? initial?.start ?? '09:00');
  const [end, setEnd] = useState(quick?.end ?? initial?.end ?? '17:00');
  const [stationId, setStationId] = useState(quick?.stationId ?? '');
  const save = useAccountMutation(
    (api, body: object) => (quick ? api.patch<QuickShift>(`/planning/quick-shifts/${quick.id}`, body) : api.post<QuickShift>('/planning/quick-shifts', { businessId, ...body })),
    PLANNING_KEYS,
  );
  const startMinute = minuteOf(start);
  const endMinute = minuteOf(end);
  const valid = !!name.trim() && startMinute !== null && endMinute !== null && startMinute !== endMinute && startMinute < 1440 && endMinute < 1440;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (valid) save.mutate({ name: name.trim(), startMinute, endMinute, stationId: stationId || null }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{quick ? translate('Hazır vardiyayı düzenle') : translate('Hazır vardiya ekle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label={translate('Ad')} value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder={translate('Örn. Açılış')} slotProps={{ htmlInput: { maxLength: 60 } }} />
            <Stack direction="row" spacing={2}>
              <TextField fullWidth type="time" label={translate('Başlangıç')} value={start} onChange={(e) => setStart(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField
                fullWidth
                type="time"
                label={translate('Bitiş')}
                value={end}
                onChange={(e) => setEnd(e.target.value)}
                error={startMinute !== null && startMinute === endMinute}
                helperText={startMinute !== null && startMinute === endMinute ? translate('Başlangıçla aynı olamaz.') : endMinute !== null && startMinute !== null && endMinute < startMinute ? translate('Ertesi gün biter.') : ' '}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Stack>
            {(stations.data?.length ?? 0) > 0 && (
              <TextField select label={translate('İstasyon')} value={stationId} onChange={(e) => setStationId(e.target.value)}>
                <MenuItem value="">{translate('İstasyon yok')}</MenuItem>
                {stations.data!.map((s) => (
                  <MenuItem key={s.id} value={s.id}>
                    {s.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={!valid || save.isPending}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Kadro kuralları
// ---------------------------------------------------------------------------

function StaffingTab({ branchId }: { branchId: string }) {
  const [archived, setArchived] = useState(false);
  const list = useStaffingRules(branchId, archived);
  const [editing, setEditing] = useState<StaffingRule | 'new' | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const archive = useArchive();
  return (
    <>
      <ListBar
        archived={archived}
        onArchived={setArchived}
        action={
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" justifyContent="flex-end">
            {!archived && (
              <Button variant="outlined" onClick={() => setSuggesting(true)}>
                {translate('Satışa göre öner')}
              </Button>
            )}
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              {translate('Kadro kuralı ekle')}
            </Button>
          </Stack>
        }
      />
      <ErrorAlert error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : !list.data?.length ? (
        <EmptyState
          title={archived ? translate('Arşivde kadro kuralı yok') : translate('Bu şubede kadro kuralı yok')}
          text={archived ? translate('Arşive kaldırdığınız kurallar burada görünür.') : translate('Belirli gün ve saatlerde aynı anda en az ve en çok kaç kişinin çalışacağını tanımlayın. Eksik kalan saatler vardiya planında gösterilir.')}
        />
      ) : (
        <TableContainer component={Card}>
          <Table size="small" aria-label={translate('Kadro kuralları')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Gün')}</TableCell>
                <TableCell>{translate('Saat')}</TableCell>
                <TableCell align="right">{translate('En az')}</TableCell>
                <TableCell align="right">{translate('En çok')}</TableCell>
                <TableCell>{translate('Aşılırsa')}</TableCell>
                <TableCell>{translate('Not')}</TableCell>
                <TableCell align="right">{translate('İşlem|eylem')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.data.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{r.weekday ? translate(WEEKDAYS[r.weekday - 1]) : translate('Her gün')}</TableCell>
                  <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {r.start}–{r.end}
                  </TableCell>
                  <TableCell align="right">{r.minPeople > 0 ? translate('{n} kişi', { n: r.minPeople }) : '–'}</TableCell>
                  <TableCell align="right">{r.maxPeople !== null ? translate('{n} kişi', { n: r.maxPeople }) : '–'}</TableCell>
                  <TableCell>{r.maxPeople !== null ? <StatusBadge status={r.mode === 'BLOCK' ? 'critical' : 'behind'} label={translate(MODE_LABEL[r.mode])} /> : '–'}</TableCell>
                  <TableCell>{r.note ?? '–'}</TableCell>
                  <TableCell align="right">
                    {archived ? (
                      <Button size="small" onClick={() => archive.ask({ path: `/planning/staffing-rules/${r.id}`, name: r.label, restore: true })}>
                        {translate('Geri al|arşiv')}
                      </Button>
                    ) : (
                      <>
                        <Button size="small" onClick={() => setEditing(r)}>
                          {translate('Düzenle')}
                        </Button>
                        <Button size="small" color="error" onClick={() => archive.ask({ path: `/planning/staffing-rules/${r.id}`, name: r.label, restore: false })}>
                          {translate('Arşive kaldır')}
                        </Button>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {suggesting && <StaffingSuggestDialog branchId={branchId} onClose={() => setSuggesting(false)} />}
      {editing && <StaffingDialog branchId={branchId} rule={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {archive.dialog}
    </>
  );
}

function StaffingDialog({ branchId, rule, onClose }: { branchId: string; rule?: StaffingRule; onClose(): void }) {
  const [weekday, setWeekday] = useState(rule?.weekday ? String(rule.weekday) : '');
  const [start, setStart] = useState(rule?.start ?? '12:00');
  const [end, setEnd] = useState(rule ? (rule.endMinute === 1440 ? '23:59' : rule.end) : '15:00');
  const [min, setMin] = useState(rule ? String(rule.minPeople || '') : '2');
  const [max, setMax] = useState(rule?.maxPeople != null ? String(rule.maxPeople) : '');
  const [mode, setMode] = useState<PlanningMode>(rule?.mode ?? 'WARN');
  const [note, setNote] = useState(rule?.note ?? '');
  const save = useAccountMutation(
    (api, body: object) => (rule ? api.patch<StaffingRule>(`/planning/staffing-rules/${rule.id}`, body) : api.post<StaffingRule>('/planning/staffing-rules', { branchId, ...body })),
    PLANNING_KEYS,
  );
  const startMinute = minuteOf(start);
  const endMinute = minuteOf(end);
  const minPeople = min.trim() ? Number(min) : 0;
  const maxPeople = max.trim() ? Number(max) : null;
  const problem =
    startMinute === null || endMinute === null
      ? translate('Saat aralığını girin.')
      : endMinute <= startMinute
        ? translate('Bitiş saati başlangıçtan sonra olmalı. Gece yarısını aşan aralığı iki kural olarak girin.')
        : !Number.isInteger(minPeople) || minPeople < 0 || (maxPeople !== null && (!Number.isInteger(maxPeople) || maxPeople < 1))
          ? translate('Kişi sayıları tam sayı olmalı.')
          : minPeople === 0 && maxPeople === null
            ? translate('En az ya da en çok kişi sayısından biri girilmeli.')
            : maxPeople !== null && maxPeople < minPeople
              ? translate('En çok kişi sayısı en az kişi sayısından küçük olamaz.')
              : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (problem) return;
    save.mutate({ weekday: weekday ? Number(weekday) : null, startMinute, endMinute, minPeople, maxPeople, mode, note: note.trim() || null }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{rule ? translate('Kadro kuralını düzenle') : translate('Kadro kuralı ekle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label={translate('Gün')} value={weekday} onChange={(e) => setWeekday(e.target.value)}>
              <MenuItem value="">{translate('Her gün')}</MenuItem>
              {WEEKDAYS.map((d, i) => (
                <MenuItem key={d} value={String(i + 1)}>
                  {translate(d)}
                </MenuItem>
              ))}
            </TextField>
            <Stack direction="row" spacing={2}>
              <TextField fullWidth type="time" label={translate('Başlangıç')} value={start} onChange={(e) => setStart(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField fullWidth type="time" label={translate('Bitiş')} value={end} onChange={(e) => setEnd(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField fullWidth label={translate('En az kişi')} value={min} onChange={(e) => setMin(e.target.value)} slotProps={{ htmlInput: { inputMode: 'numeric' } }} helperText={translate('Boş bırakılırsa alt sınır yok.')} />
              <TextField fullWidth label={translate('En çok kişi')} value={max} onChange={(e) => setMax(e.target.value)} slotProps={{ htmlInput: { inputMode: 'numeric' } }} helperText={translate('Boş bırakılırsa üst sınır yok.')} />
            </Stack>
            {maxPeople !== null && <ModeField label={translate('En çok kişi aşılırsa')} value={mode} onChange={setMode} />}
            <TextField label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} placeholder={translate('Örn. öğle yoğunluğu')} slotProps={{ htmlInput: { maxLength: 200 } }} />
            {problem && <Alert severity="warning">{problem}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={!!problem || save.isPending}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Dinlenme ve ardışık gün
// ---------------------------------------------------------------------------

function RulesTab({ businessId }: { businessId: string }) {
  const rules = usePlanningRules(businessId);
  const [form, setForm] = useState<{ rest: string; restMode: PlanningMode; limited: boolean; days: string; consecutiveMode: PlanningMode; weeklyMode?: PlanningMode; dailyMode?: PlanningMode } | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, body: object) => api.put<PlanningRules>('/planning/rules', body), PLANNING_KEYS);
  const data = rules.data;
  useEffect(() => {
    if (data && data.businessId === businessId) {
      setForm({ rest: String(data.minRestHours), restMode: data.restMode, limited: data.maxConsecutiveDays !== null, days: String(data.maxConsecutiveDays ?? 6), consecutiveMode: data.consecutiveMode, weeklyMode: data.weeklyMode, dailyMode: data.dailyMode });
    }
  }, [data, businessId]);
  if (rules.isPending) return <Loading />;
  if (!data || !form) return <ErrorAlert error={rules.error} />;
  const rest = Number(form.rest);
  const days = Number(form.days);
  const problem =
    !Number.isInteger(rest) || rest < 0 || rest > 24 ? translate('Dinlenme süresi 0 ile 24 saat arasında tam sayı olmalı.') : form.limited && (!Number.isInteger(days) || days < 1 || days > 13) ? translate('Ardışık gün sınırı 1 ile 13 arasında olmalı.') : null;
  const patch = (p: Partial<NonNullable<typeof form>>) => {
    setForm({ ...form, ...p });
    setSaved(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (problem) return;
    save.mutate(
      { businessId, minRestHours: rest, restMode: form.restMode, maxConsecutiveDays: form.limited ? days : null, consecutiveMode: form.consecutiveMode, ...(form.weeklyMode ? { weeklyMode: form.weeklyMode } : {}), ...(form.dailyMode ? { dailyMode: form.dailyMode } : {}) },
      { onSuccess: () => setSaved(true) },
    );
  };
  const locked = !data.canManage;
  return (
    <Card sx={{ p: 2.5, maxWidth: 720 }}>
      <form onSubmit={submit} noValidate>
        <Stack spacing={3}>
          <ErrorAlert error={save.error} />
          {locked && <Alert severity="info">{translate('Bu kuralları yalnız işletme ayarlarını düzenleme yetkisi olanlar değiştirebilir.')}</Alert>}
          {(!form.weeklyMode || !form.dailyMode) && (
            <Alert severity="info">
              {[!form.dailyMode && translate('Günlük saat sınırı · Uyar'), !form.weeklyMode && translate('Haftalık saat sınırı · Uyar')].filter(Boolean).map((line) => (
                <div key={String(line)}>{line}</div>
              ))}
              {translate('Kişi, rol veya işletme sınırı aşılırsa vardiyayı kaydetmeden önce onay istenir.')}
            </Alert>
          )}
          {!data.saved && <Alert severity="info">{translate('Henüz kural kaydedilmedi; varsayılanlar geçerli: {n} saat dinlenme uyarısı, ardışık gün denetimi kapalı.', { n: data.defaults.minRestHours })}</Alert>}
          <Box>
            <Typography variant="subtitle1" component="h2" fontWeight={600}>
              {translate('İki vardiya arası dinlenme')}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              {translate('Kişinin bir günkü vardiyasının bitişiyle ertesi günkü vardiyasının başlangıcı arasında kalması gereken süre. 0 yazılırsa denetlenmez.')}
            </Typography>
            <TextField label={translate('En az dinlenme (saat)')} value={form.rest} onChange={(e) => patch({ rest: e.target.value })} disabled={locked} slotProps={{ htmlInput: { inputMode: 'numeric' } }} sx={{ mb: 1.5, maxWidth: 220 }} />
            <Box>
              <ModeField label={translate('Süre kısa kalırsa')} value={form.restMode} onChange={(v) => patch({ restMode: v })} disabled={locked} />
            </Box>
          </Box>
          <Box>
            <Typography variant="subtitle1" component="h2" fontWeight={600}>
              {translate('Ardışık çalışma günü')}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {translate('Bir kişiye üst üste en fazla kaç gün vardiya yazılabileceği.')}
            </Typography>
            <FormControlLabel control={<Switch checked={form.limited} onChange={(e) => patch({ limited: e.target.checked })} disabled={locked} />} label={translate('Ardışık gün sınırı uygula')} />
            {form.limited && (
              <Stack spacing={1.5} sx={{ mt: 1.5 }}>
                <TextField label={translate('Üst üste en fazla gün')} value={form.days} onChange={(e) => patch({ days: e.target.value })} disabled={locked} slotProps={{ htmlInput: { inputMode: 'numeric' } }} sx={{ maxWidth: 220 }} />
                <ModeField label={translate('Sınır aşılırsa')} value={form.consecutiveMode} onChange={(v) => patch({ consecutiveMode: v })} disabled={locked} />
              </Stack>
            )}
          </Box>
          {form.weeklyMode && (
            <Box>
              <Typography variant="subtitle1" component="h2" fontWeight={600}>
                {translate('Haftalık saat sınırı')}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                {translate('Kişinin, rolünün ya da işletmenin haftalık sınırından düşük olanı geçerlidir.')}
              </Typography>
              <ModeField label={translate('Haftalık sınır aşılınca')} value={form.weeklyMode} onChange={(v) => patch({ weeklyMode: v })} disabled={locked} />
            </Box>
          )}
          {form.dailyMode && (
            <Box>
              <Typography variant="subtitle1" component="h2" fontWeight={600}>
                {translate('Günlük saat sınırı')}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                {translate('Kişinin ya da rolünün sınırlarındaki günlük en fazla süre geçerlidir; ikisi de boşsa denetlenmez. Aynı günün vardiyaları toplanır.')}
              </Typography>
              <ModeField label={translate('Günlük sınır aşılınca')} value={form.dailyMode} onChange={(v) => patch({ dailyMode: v })} disabled={locked} />
            </Box>
          )}
          {problem && <Alert severity="warning">{problem}</Alert>}
          {saved && !save.isPending && <Alert severity="success">{translate('Planlama kuralları kaydedildi.')}</Alert>}
          {!locked && (
            <Box>
              <Button type="submit" variant="contained" disabled={!!problem || save.isPending}>
                {translate('Kuralları kaydet')}
              </Button>
            </Box>
          )}
        </Stack>
      </form>
    </Card>
  );
}

// ---------------------------------------------------------------------------

export function PlanningSettingsPage() {
  const { data: access } = useAccess();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const [search, setSearch] = useSearchParams();
  const tab: TabSlug = TABS.find((t) => t.slug === search.get('sekme'))?.slug ?? 'istasyonlar';
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(search);
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    setSearch(next, { replace: true });
  };
  const branchList = branches.data ?? [];
  const businessIds = [...new Set(branchList.map((b) => b.businessId))];
  const businessId = businessIds.includes(search.get('isletme') ?? '') ? search.get('isletme')! : (businessIds[0] ?? '');
  const ownBranches = branchList.filter((b) => b.businessId === businessId);
  const branchId = ownBranches.some((b) => b.id === search.get('sube')) ? search.get('sube')! : (ownBranches[0]?.id ?? '');
  // İşletme genelindeki tanımları yalnız işletme (ya da hesap) kapsamında planlama yetkisi olan değiştirir.
  const scope = access?.permissions.SHIFT_MANAGE;
  const canEditBusiness = !!access?.role.isOwner || scope === 'ACCOUNT' || scope === 'BUSINESS';

  return (
    <>
      <PageHeader title={translate('Planlama ayarları')} subtitle={translate('İstasyonlar, hazır vardiyalar ve vardiya yazarken uygulanan kurallar. Kurallar vardiya eklerken uyarı ya da engel olarak görünür.')} />
      <ErrorAlert error={branches.error} />
      {businessIds.length > 1 && (
        <TextField select label={translate('İşletme')} value={businessId} onChange={(e) => set({ isletme: e.target.value, sube: '' })} sx={{ minWidth: 240, mb: 2 }}>
          {businessIds.map((id) => (
            <MenuItem key={id} value={id}>
              {businesses.data?.find((b) => b.id === id)?.name ?? translate('İşletme')}
            </MenuItem>
          ))}
        </TextField>
      )}
      <Tabs value={tab} onChange={(_, v: TabSlug) => set({ sekme: v === 'istasyonlar' ? '' : v })} variant="scrollable" sx={{ mb: 2 }} aria-label={translate('Planlama ayarları bölümleri')}>
        {TABS.map((t) => (
          <Tab key={t.slug} value={t.slug} label={translate(t.label)} />
        ))}
      </Tabs>
      {branches.isPending ? (
        <Loading />
      ) : !businessId ? (
        <EmptyState title={translate('Şube yok')} text={translate('Planlama ayarları için önce bir şube ekleyin.')} />
      ) : (
        <>
          {!canEditBusiness && (tab === 'istasyonlar' || tab === 'hazir-vardiyalar') && (
            <Alert severity="info" sx={{ mb: 2 }}>
              {translate('Bu tanımlar işletmenin bütün şubelerinde ortaktır; yalnız işletme genelinde planlama yetkisi olanlar değiştirebilir.')}
            </Alert>
          )}
          {tab === 'istasyonlar' && <StationsTab key={businessId} businessId={businessId} canEdit={canEditBusiness} />}
          {tab === 'hazir-vardiyalar' && <QuickShiftsTab key={businessId} businessId={businessId} canEdit={canEditBusiness} />}
          {tab === 'kadro' && (
            <>
              {ownBranches.length > 1 && (
                <Box sx={{ mb: 2 }}>
                  <BranchSelect branches={ownBranches} businesses={businesses.data ?? []} value={branchId} onChange={(id) => set({ sube: id })} />
                </Box>
              )}
              <StaffingTab key={branchId} branchId={branchId} />
            </>
          )}
          {tab === 'kurallar' && <RulesTab key={businessId} businessId={businessId} />}
          {tab === 'rol-sinirlari' && <RolePlanningLimitsCard />}
        </>
      )}
    </>
  );
}
