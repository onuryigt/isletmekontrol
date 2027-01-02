import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActions,
  CardContent,
  Checkbox,
  Chip,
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
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import type { ShiftTemplate, ShiftTemplateMode, ShiftTemplatePlan, ShiftTemplateSlotInput, StaffPerson } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { fmtDate, fmtDay, timeOf } from '../../lib/format';
import { can } from '../../lib/permissions';
import { SHIFT_TEMPLATE_INVALIDATE, useAccountMutation, useBranches, useBranchStaff, useBusinesses, useShiftTemplates } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { useAccess } from '../../lib/session';
import { Meter, StatTile, StatusBadge } from '../../components/ui';
import { HistoryTemplateDialog } from './ShiftHistoryTemplate';
import { BranchSelect } from './BranchFilter';
import { Row as TableRow, SimpleTable } from './SalesInsights';
import { busiestDay, personLoads, slotHours, templateWarnings, weekLoad, WEEKLY_LIMIT_H } from './templateInsights';
import { DraftOutcome, type WriteTarget, WriteTargetChoice } from './ShiftDraftTarget';
import { t as translate, tx } from '../../i18n';

export const WEEKDAYS = [tx('Pazartesi'), tx('Salı'), tx('Çarşamba'), tx('Perşembe'), tx('Cuma'), tx('Cumartesi'), tx('Pazar')];
const SHORT_WEEKDAYS = [tx('Pzt'), tx('Sal'), tx('Çar'), tx('Per'), tx('Cum'), tx('Cmt'), tx('Paz')];

type Row = { key: number; weekday: number; start: string; end: string; headcount: number; label: string; membershipId: string };
let rowKey = 0;
const newRow = (r: Partial<Row> = {}): Row => ({ key: ++rowKey, weekday: 1, start: '09:00', end: '17:00', headcount: 1, label: '', membershipId: '', ...r });

/** Satırlar istemcide denetlenir; sunucu da aynı kuralları uygular. */
export function templateRowsError(rows: Pick<Row, 'weekday' | 'start' | 'end' | 'headcount' | 'membershipId'>[]): string | null {
  for (const [i, r] of rows.entries()) {
    const n = translate('{sira}. satır', { sira: i + 1 });
    if (!r.start || !r.end) return translate('{n}: başlangıç ve bitiş saatini girin.', { n });
    if (r.start === r.end) return translate('{n}: başlangıç ve bitiş aynı olamaz.', { n });
    if (!Number.isInteger(r.headcount) || r.headcount < 1 || r.headcount > 20) return translate('{n}: kişi sayısı 1 ile 20 arasında olmalı.', { n });
    if (r.membershipId && r.headcount !== 1) return translate('{n}: kişi seçilen satır tek kişiliktir.', { n });
  }
  return null;
}

const slotSummary = (s: { start: string; end: string; overnight?: boolean }) => `${s.start}–${s.end}${s.overnight || s.end <= s.start ? translate(' (ertesi gün)') : ''}`;

export function ShiftTemplatesPage() {
  const { data: access } = useAccess();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const [editing, setEditing] = useState<ShiftTemplate | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ShiftTemplate | null>(null);
  const [fromHistory, setFromHistory] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (!branchId && branches.data?.length) setBranchId(branches.data[0].id, { remember: false });
  }, [branchId, branches.data]);

  const templates = useShiftTemplates(branchId || undefined);
  const remove = useAccountMutation((api, id: string) => api.delete(`/shift-templates/${id}`), ['shift-templates']);

  return (
    <>
      <PageHeader
        title={translate('Vardiya şablonları')}
        subtitle={translate('Haftalık düzeni bir kez kurun, istediğiniz haftaya Vardiya planı sayfasından uygulayın.')}
        action={
          branchId ? (
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
              <Button data-tour="c-sablon-gecmis" variant="outlined" onClick={() => setFromHistory(true)}>
                {translate('Geçmişten üret')}
              </Button>
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
                {translate('Şablon ekle')}
              </Button>
            </Stack>
          ) : undefined
        }
      />
      {(branches.data?.length ?? 0) > 1 && (
        <Box sx={{ mb: 2 }}>
          <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} />
        </Box>
      )}
      <ErrorAlert error={branches.error ?? templates.error} />
      {branches.isPending || (branchId && templates.isPending) ? (
        <Loading />
      ) : !branchId ? (
        <EmptyState title={translate('Şube yok')} text={translate('Şablon kurmak için önce bir şube ekleyin.')} />
      ) : (templates.data ?? []).length === 0 ? (
        <EmptyState
          title={translate('Henüz şablon yok')}
          text={translate('Örneğin "Normal hafta" ve "Yoğun hafta" diye iki şablon kurabilirsiniz. Planladığınız bir haftayı da Vardiya planı sayfasından şablon olarak kaydedebilirsiniz.')}
        />
      ) : (
        <Stack spacing={2} data-tour="c-sablon-liste">
          <TemplateTiles templates={templates.data!} />
          {templates.data!.map((t) => (
            <Card key={t.id} component="section" aria-label={translate('{name} şablonu', { name: t.name })}>
              <CardContent>
                <Stack direction="row" justifyContent="space-between" alignItems="baseline" flexWrap="wrap" gap={1}>
                  <Typography variant="h6">{t.name}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {translate('{vardiya} vardiya · {saat} sa', { vardiya: t.shiftCount, saat: t.totalHours })}{t.openCount ? translate(' · {n} açık', { n: t.openCount }) : ''}
                    {t.lastAppliedWeek ? translate(' · son uygulama {hafta} haftası', { hafta: fmtDate(t.lastAppliedWeek) }) : ''}
                  </Typography>
                </Stack>
                {t.note && (
                  <Typography variant="body2" color="text.secondary">
                    {t.note}
                  </Typography>
                )}
                <Stack direction="row" flexWrap="wrap" gap={1} sx={{ mt: 1.5 }}>
                  {t.slots.map((s) => (
                    <Chip
                      key={s.id}
                      size="small"
                      variant="outlined"
                      color={s.personActive === false ? 'error' : s.membershipId ? 'primary' : 'default'}
                      label={`${translate(SHORT_WEEKDAYS[s.weekday - 1])} ${slotSummary(s)} · ${s.personName ?? translate('{headcount} kişi', { headcount: s.headcount })}${s.label ? ` · ${s.label}` : ''}`}
                    />
                  ))}
                </Stack>
                {t.slots.some((s) => s.personActive === false) && (
                  <Typography variant="body2" color="error" sx={{ mt: 1 }}>
                    {translate('Şablondaki bazı kişiler artık çalışmıyor; uygularken o satırlar açık vardiya olur.')}
                  </Typography>
                )}
                <TemplateDepth template={t} />
              </CardContent>
              {t.canManage && (
                <CardActions>
                  <Button size="small" onClick={() => navigate(`/panel/vardiya?sablon=${t.id}`)}>
                    {translate('Bir haftaya uygula')}
                  </Button>
                  <Button size="small" onClick={() => setEditing(t)}>
                    {translate('Düzenle')}
                  </Button>
                  <Button size="small" color="error" onClick={() => setDeleting(t)}>
                    {translate('Sil')}
                  </Button>
                </CardActions>
              )}
            </Card>
          ))}
        </Stack>
      )}
      {fromHistory && branchId && <HistoryTemplateDialog branchId={branchId} onClose={() => setFromHistory(false)} />}
      {editing && <TemplateDialog branchId={branchId} template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!deleting}
        title={translate('Şablon silinsin mi?')}
        text={translate('"{ad}" şablonu silinir. Daha önce bu şablonla kurulmuş vardiyalar planda kalır.', { ad: deleting?.name ?? '' })}
        confirmLabel={translate('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}

function TemplateDialog({ branchId, template, onClose }: { branchId: string; template: ShiftTemplate | null; onClose(): void }) {
  const staff = useBranchStaff(branchId);
  const [name, setName] = useState(template?.name ?? '');
  const [note, setNote] = useState(template?.note ?? '');
  const [rows, setRows] = useState<Row[]>(() =>
    template
      ? template.slots.map((s) => newRow({ weekday: s.weekday, start: s.start, end: s.end === '24:00' ? '00:00' : s.end, headcount: s.headcount, label: s.label ?? '', membershipId: s.membershipId ?? '' }))
      : [newRow()],
  );
  const [touched, setTouched] = useState(false);
  const save = useAccountMutation(
    (api, body: object) => (template ? api.patch<ShiftTemplate>(`/shift-templates/${template.id}`, body) : api.post<ShiftTemplate>('/shift-templates', body)),
    ['shift-templates'],
  );

  // Şablondaki kişi artık şubede değilse yine de adıyla görünsün.
  const people: StaffPerson[] = useMemo(() => {
    const list = [...(staff.data ?? [])];
    for (const s of template?.slots ?? []) {
      if (s.membershipId && !list.some((p) => p.membershipId === s.membershipId)) list.push({ membershipId: s.membershipId, fullName: s.personName ?? translate('Ayrılan kişi'), roleName: '' });
    }
    return list;
  }, [staff.data, template]);

  const rowError = templateRowsError(rows);
  const update = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch, ...(patch.membershipId ? { headcount: 1 } : {}) } : r)));

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!name.trim() || rowError) return;
    const slots: ShiftTemplateSlotInput[] = rows.map((r) => ({
      weekday: r.weekday,
      start: r.start,
      end: r.end === '00:00' ? '24:00' : r.end,
      headcount: r.headcount,
      ...(r.label.trim() ? { label: r.label.trim() } : {}),
      ...(r.membershipId ? { membershipId: r.membershipId } : {}),
    }));
    const body = template ? { name: name.trim(), note: note.trim() || null, slots } : { branchId, name: name.trim(), ...(note.trim() ? { note: note.trim() } : {}), slots };
    save.mutate(body, { onSuccess: onClose });
  }

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{template ? translate('Şablonu düzenle') : translate('Yeni vardiya şablonu')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                label={translate('Şablon adı')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={translate('Örn. Normal hafta')}
                error={touched && !name.trim()}
                helperText={touched && !name.trim() ? translate('Bir ad girin.') : ' '}
                sx={{ flex: 1 }}
              />
              <TextField label={translate('Not (isteğe bağlı)')} value={note} onChange={(e) => setNote(e.target.value)} sx={{ flex: 2 }} helperText=" " />
            </Stack>
            <Typography variant="body2" color="text.secondary">
              {translate('Kişi seçmezseniz satır açık vardiya olarak yayınlanır; personel başvurur, siz seçersiniz. Bitiş başlangıçtan önceyse vardiya ertesi gün biter.')}
            </Typography>
            {rows.map((r, i) => (
              <Stack key={r.key} direction={{ xs: 'column', md: 'row' }} spacing={1} useFlexGap flexWrap={{ md: 'wrap' }} alignItems={{ md: 'center' }} component="fieldset" aria-label={translate('{sira}. satır', { sira: i + 1 })} sx={{ border: 0, p: 0, m: 0 }}>
                <TextField select size="small" label={translate('Gün')} value={r.weekday} onChange={(e) => update(r.key, { weekday: Number(e.target.value) })} sx={{ minWidth: 130 }}>
                  {WEEKDAYS.map((d, idx) => (
                    <MenuItem key={d} value={idx + 1}>
                      {translate(d)}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField size="small" type="time" label={translate('Başlangıç')} value={r.start} onChange={(e) => update(r.key, { start: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
                <TextField size="small" type="time" label={translate('Bitiş')} value={r.end} onChange={(e) => update(r.key, { end: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
                <TextField
                  size="small"
                  type="number"
                  label={translate('Kişi sayısı')}
                  value={r.headcount}
                  disabled={!!r.membershipId}
                  onChange={(e) => update(r.key, { headcount: Number(e.target.value) })}
                  slotProps={{ htmlInput: { min: 1, max: 20 } }}
                  sx={{ width: { md: 150 } }}
                />
                <TextField size="small" label={translate('Görev')} placeholder={translate('Örn. Kasa')} value={r.label} onChange={(e) => update(r.key, { label: e.target.value })} slotProps={{ htmlInput: { maxLength: 40 } }} />
                <TextField select size="small" label={translate('Kişi')} value={r.membershipId} onChange={(e) => update(r.key, { membershipId: e.target.value })} sx={{ minWidth: 170 }}>
                  <MenuItem value="">{translate('Açık vardiya')}</MenuItem>
                  {people.map((p) => (
                    <MenuItem key={p.membershipId} value={p.membershipId}>
                      {p.fullName}
                    </MenuItem>
                  ))}
                </TextField>
                <IconButton aria-label={translate('{sira}. satırı sil', { sira: i + 1 })} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                  <DeleteIcon />
                </IconButton>
              </Stack>
            ))}
            <Box>
              <Button
                startIcon={<AddIcon />}
                onClick={() => setRows((rs) => [...rs, newRow(rs.length ? { ...rs[rs.length - 1], membershipId: '', key: undefined } : {})])}
              >
                {translate('Satır ekle')}
              </Button>
            </Box>
            <DraftSummary rows={rows} people={people} />
            {touched && rowError && <Alert severity="error">{rowError}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Derinlik: özet kartlar, gün gün yük, kişi başı saat, canlı taslak özeti.

function TemplateTiles({ templates }: { templates: ShiftTemplate[] }) {
  const stats = useMemo(() => {
    const neverApplied = templates.filter((t) => !t.lastAppliedWeek).length;
    const last = [...templates].filter((t) => t.lastAppliedAt).sort((a, b) => (b.lastAppliedAt! > a.lastAppliedAt! ? 1 : -1))[0];
    const warned = templates.filter((t) => templateWarnings(t.slots).some((w) => !w.endsWith('boş kalıyor.'))).length;
    let top: { name: string; hours: number; template: string } | null = null;
    for (const t of templates) for (const p of personLoads(t.slots)) if (!top || p.hours > top.hours) top = { name: p.name, hours: p.hours, template: t.name };
    return { neverApplied, last, warned, top };
  }, [templates]);
  return (
    <Grid container spacing={2}>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label={translate('Şablon')} value={templates.length} note={stats.neverApplied ? translate('{neverApplied} tanesi hiç uygulanmadı', { neverApplied: stats.neverApplied }) : translate('Hepsi en az bir kez uygulandı')} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile
          label={translate('Son uygulanan')}
          value={stats.last ? stats.last.name : '—'}
          note={stats.last ? translate('{fmtDate} haftasına', { fmtDate: fmtDate(stats.last.lastAppliedWeek!) }) : translate('Henüz bir haftaya uygulanmadı')}
        />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile
          label={translate('Uyarısı olan')}
          value={stats.warned}
          trend={stats.warned ? 'bad' : 'good'}
          change={stats.warned ? translate('Kartlarda ayrıntısı var') : undefined}
          note={stats.warned ? undefined : translate('Yasal sınır ve ayrılan kişi sorunu yok')}
        />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile
          label={translate('En yüksek kişi saati')}
          value={stats.top ? translate('{n} sa', { n: stats.top.hours }) : '—'}
          trend={stats.top && stats.top.hours > WEEKLY_LIMIT_H ? 'bad' : undefined}
          note={stats.top ? `${stats.top.name}, ${stats.top.template}` : translate('Şablonlarda kişi atanmamış')}
        />
      </Grid>
    </Grid>
  );
}

function TemplateDepth({ template: t }: { template: ShiftTemplate }) {
  const days = useMemo(() => weekLoad(t.slots), [t.slots]);
  const people = useMemo(() => personLoads(t.slots), [t.slots]);
  const warnings = useMemo(() => templateWarnings(t.slots).filter((w) => !w.includes('artık çalışmıyor')), [t.slots]);
  const peak = busiestDay(days);
  const maxHours = Math.max(1, ...days.map((d) => d.hours));
  return (
    <Box sx={{ mt: 2 }}>
      <Box component="ul" aria-label={translate('{name} gün gün', { name: t.name })} sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 1 }}>
        {days.map((d) => (
          <Box component="li" key={d.weekday} aria-label={translate('{gun}: {people} kişi, {hours} sa', { gun: translate(WEEKDAYS[d.weekday - 1]), people: d.people, hours: d.hours })} sx={{ minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: peak?.weekday === d.weekday ? 700 : 400 }}>
              {translate(SHORT_WEEKDAYS[d.weekday - 1])}
            </Typography>
            <Meter value={d.hours} max={maxHours} label={translate('{gun} yükü', { gun: translate(WEEKDAYS[d.weekday - 1]) })} height={6} />
            <Typography variant="body2" sx={{ mt: 0.5 }} noWrap>
              {d.shifts ? translate('{people} kişi', { people: d.people }) : translate('Boş')}
            </Typography>
            <Typography variant="caption" color="text.secondary" noWrap component="div">
              {d.shifts ? `${translate('{saat} sa', { saat: d.hours })}${d.open ? translate(' · {n} açık', { n: d.open }) : ''}` : '—'}
            </Typography>
          </Box>
        ))}
      </Box>
      {peak && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {translate('En yoğun gün {gun}: {kisi} kişi, {saat} kişi-saat.', { gun: translate(WEEKDAYS[peak.weekday - 1]), kisi: peak.people, saat: peak.hours })}
        </Typography>
      )}
      {warnings.length > 0 && (
        <Box component="ul" aria-label={translate('{name} uyarıları', { name: t.name })} sx={{ m: 0, mt: 1, pl: 2.5 }}>
          {warnings.map((w) => (
            <Typography component="li" variant="body2" color={w.includes('sınır') ? 'error' : 'text.secondary'} key={w}>
              {w}
            </Typography>
          ))}
        </Box>
      )}
      {people.length > 0 && (
        <Box sx={{ mt: 1.5 }}>
          <SimpleTable head={[translate('Kişi'), translate('Gün'), translate('Haftalık'), translate('Durum')]} label={translate('{name} kişi başı saat', { name: t.name })}>
            {people.map((p) => (
              <TableRow
                key={p.membershipId}
                cells={[
                  p.name,
                  translate('{days} gün', { days: p.days }),
                  translate('{n} sa', { n: p.hours }),
                  <StatusBadge
                    key="b"
                    status={!p.active ? 'locked' : p.overWeekly || p.overDaily ? 'critical' : p.hours > WEEKLY_LIMIT_H - 5 ? 'behind' : 'ontrack'}
                    label={!p.active ? translate('Ayrıldı') : p.overWeekly ? translate('45 sa üstü') : p.overDaily ? translate('Günlük 11 sa üstü') : p.hours > WEEKLY_LIMIT_H - 5 ? translate('Sınıra yakın') : translate('Uygun')}
                  />,
                ]}
              />
            ))}
          </SimpleTable>
        </Box>
      )}
    </Box>
  );
}

function DraftSummary({ rows, people }: { rows: Row[]; people: StaffPerson[] }) {
  const names = useMemo(() => Object.fromEntries(people.map((p) => [p.membershipId, p.fullName])), [people]);
  const valid = rows.filter((r) => r.start && r.end && r.start !== r.end && r.headcount >= 1);
  const slots = valid.map((r) => ({ weekday: r.weekday, start: r.start, end: r.end, headcount: r.headcount, membershipId: r.membershipId || null }));
  const total = Math.round(slots.reduce((a, s) => a + slotHours(s) * s.headcount, 0) * 10) / 10;
  const open = slots.filter((s) => !s.membershipId).reduce((a, s) => a + s.headcount, 0);
  const warnings = templateWarnings(slots, names).filter((w) => w.includes('sınır'));
  if (!slots.length) return null;
  return (
    <Box aria-label={translate('Taslak özeti')} component="section">
      <Typography variant="body2">
        {translate('Haftada {saat} kişi-saat · {satir} satır', { saat: total, satir: slots.length })}{open ? translate(' · {open} kişilik açık vardiya', { open }) : ''}
      </Typography>
      {warnings.map((w) => (
        <Alert key={w} severity="warning" sx={{ mt: 1 }}>
          {w}
        </Alert>
      ))}
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Vardiya planı sayfasından: şablonu bir haftaya uygula / haftayı şablon yap.

const ACTION_TEXT: Record<ShiftTemplatePlan['items'][number]['action'], string> = {
  SHIFT: tx('Vardiya yazılır'),
  OPEN: tx('Açık vardiya'),
  SKIP: tx('Atlanır'),
};

export function ApplyTemplateDialog({
  branchId,
  weekStart,
  initialTemplateId,
  copyFrom,
  onClose,
}: {
  branchId: string;
  /** Haftanın Pazartesi'si, "YYYY-AA-GG". */
  weekStart: string;
  initialTemplateId?: string;
  /** Verilirse şablon yerine bu haftanın (Pazartesi) vardiyaları kopyalanır. */
  copyFrom?: string;
  onClose(): void;
}) {
  const copying = !!copyFrom;
  const templates = useShiftTemplates(branchId, !copying);
  const [templateId, setTemplateId] = useState(initialTemplateId ?? '');
  const [mode, setMode] = useState<ShiftTemplateMode>('ADD');
  // Varsayılan: taslağa yaz (yalnız "Üzerine ekle"; açık vardiya yayınlanmaz, bildirim gitmez).
  const [target, setTarget] = useState<WriteTarget>('draft');
  const toDraft = target === 'draft';
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [plan, setPlan] = useState<ShiftTemplatePlan | null>(null);
  const [done, setDone] = useState<ShiftTemplatePlan | null>(null);
  const preview = useAccountMutation((api, body: { id: string; weekStart: string; mode: ShiftTemplateMode; keepShiftIds: string[] }) => {
    const { id, ...rest } = body;
    if (copyFrom) return api.post<ShiftTemplatePlan>('/shift-templates/copy-week/preview', { ...rest, branchId, fromWeek: copyFrom });
    return api.post<ShiftTemplatePlan>(`/shift-templates/${id}/preview`, rest);
  }, []);
  const apply = useAccountMutation(
    (api, body: { id: string; weekStart: string; mode: ShiftTemplateMode; keepShiftIds: string[]; allowUnavailable?: boolean; target?: 'draft' }) => {
      const { id, ...rest } = body;
      if (copyFrom) return api.post<ShiftTemplatePlan>('/shift-templates/copy-week/apply', { ...rest, branchId, fromWeek: copyFrom });
      return api.post<ShiftTemplatePlan>(`/shift-templates/${id}/apply`, rest);
    },
    [...SHIFT_TEMPLATE_INVALIDATE, 'shift-drafts'],
  );
  const chooseTarget = (t: WriteTarget) => {
    setTarget(t);
    // Taslakta mevcut vardiyalar silinmez.
    if (t === 'draft' && mode === 'REPLACE') setMode('ADD');
  };

  useEffect(() => {
    if (!templateId && templates.data?.length) setTemplateId(templates.data[0].id);
  }, [templateId, templates.data]);

  const keepKey = [...keep].sort().join(',');
  const { mutate: runPreview } = preview;
  const sourceId = copying ? 'hafta' : templateId;
  useEffect(() => {
    if (!sourceId) return;
    setPlan(null);
    runPreview({ id: sourceId, weekStart, mode, keepShiftIds: [...keep] }, { onSuccess: setPlan });
  }, [sourceId, weekStart, mode, keepKey, runPreview]);

  const toggleKeep = (id: string) =>
    setKeep((k) => {
      const n = new Set(k);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  if (done?.target === 'draft') {
    return (
      <Dialog open onClose={apply.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
        <DialogTitle>{copying ? translate('Hafta taslağa kopyalandı') : translate('Şablon taslağa yazıldı')}</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5}>
            <DraftOutcome created={done.drafted ?? 0} skipped={done.draftSkipped ?? []} warnings={done.draftWarnings} unassigned={done.draftUnassigned} />
            <Typography variant="body2" color="text.secondary">
              {translate('Taslaklar plandaki hücrelerde kesik çizgiyle görünür. Gözden geçirip "Tümünü onayla" ile yayınlarsınız.')}
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={onClose} disabled={apply.isPending}>
            {translate('Taslakları göster')}
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  if (done) {
    return (
      <Dialog open onClose={apply.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
        <DialogTitle>{copying ? translate('Hafta kopyalandı') : translate('Şablon uygulandı')}</DialogTitle>
        <DialogContent>
          <Typography>{appliedText(done)}</Typography>
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={onClose} disabled={apply.isPending}>
            {translate('Tamam')}
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  const c = plan?.counts;
  const nothing = c && c.shifts + c.openShifts + c.removed + c.cancelledOpen === 0;
  const userKeptOnly = (e: ShiftTemplatePlan['existing'][number]) => e.action === 'REMOVE' || e.protectedReason === 'Korunmasını seçtiniz.';

  return (
    <Dialog open onClose={apply.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        {copying ? translate('{kaynak} haftasını kopyala · {hedef} haftasına', { kaynak: fmtDate(copyFrom!), hedef: fmtDate(weekStart) }) : translate('Şablondan oluştur · {hafta} haftası', { hafta: fmtDate(weekStart) })}
      </DialogTitle>
      <DialogContent>
        <ErrorAlert error={(copying ? null : templates.error) ?? preview.error ?? apply.error} />
        {!copying && templates.isPending ? (
          <Loading />
        ) : !copying && (templates.data ?? []).length === 0 ? (
          <Typography sx={{ mt: 1 }}>{translate('Bu şubede henüz şablon yok. Vardiya şablonları sayfasından ekleyebilir ya da bu haftayı şablon olarak kaydedebilirsiniz.')}</Typography>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            {!copying && (
              <TextField select label={translate('Şablon')} value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                {templates.data!.map((t) => (
                  <MenuItem key={t.id} value={t.id}>
                    {translate('{ad} ({n} vardiya)', { ad: t.name, n: t.shiftCount })}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <WriteTargetChoice
              value={target}
              onChange={chooseTarget}
              draftHint={translate('Kişili satırlar taslağa yazılır; personel görmez, bildirim gitmez, açık vardiya yayınlanmaz. Mevcut vardiyalara dokunulmaz. Plandaki taslakları "Tümünü onayla" ile yayınlarsınız.')}
            />
            <RadioGroup aria-label={translate('Haftadaki mevcut vardiyalar')} value={mode} onChange={(e) => setMode(e.target.value as ShiftTemplateMode)}>
              <FormControlLabel value="ADD" control={<Radio />} label={(copying ? translate('Üzerine ekle: mevcut vardiyalar kalır, kopyalananlar eklenir') : translate('Üzerine ekle: mevcut vardiyalar kalır, şablondakiler eklenir'))} />
              <FormControlLabel
                value="REPLACE"
                control={<Radio />}
                disabled={toDraft}
                label={toDraft ? translate('Temizleyip yeniden kur (yalnız hemen yayınlarken)') : translate('Temizleyip yeniden kur: korunmayan vardiyalar silinir')}
              />
            </RadioGroup>
            {!plan ? (
              preview.isPending && <Loading label={translate('Önizleme hazırlanıyor')} />
            ) : (
              <>
                <Alert severity={nothing ? 'info' : 'success'} icon={false}>
                  {nothing
                    ? (copying ? translate('Bu haftada değişecek bir şey yok; kaynak haftadaki her şey zaten planda.') : translate('Bu haftada değişecek bir şey yok; şablondaki her şey zaten planda.'))
                    : toDraft
                      ? draftPlanSummary(plan)
                      : planSummary(plan)}
                </Alert>
                {plan.needsConfirmation && !toDraft && (
                  <Alert severity="warning">
                    {translate('{n} vardiya, uygun olmadığını bildiren birine yazılacak. Uygularsanız yine de yazılır', { n: plan.counts.warnings })}
                    {copying ? '.' : translate('; isterseniz önce şablonu değiştirin.')}
                  </Alert>
                )}
                <Box>
                  <Typography variant="subtitle2">{copying ? translate('Kopyalanacaklar') : translate('Şablondan gelecekler')}</Typography>
                  <List dense aria-label={copying ? translate('Kopyalanacaklar') : translate('Şablondan gelecekler')}>
                    {plan.items.map((it, i) => (
                      <ListItem key={i} disableGutters>
                        <ListItemText
                          primary={`${fmtDay(it.startsAt)} ${timeOf(it.startsAt)}–${timeOf(it.endsAt)} · ${it.personName ?? translate('Açık vardiya')}${it.label ? ` · ${it.label}` : ''}`}
                          secondary={[translate(toDraft ? DRAFT_ACTION_TEXT[it.action] : ACTION_TEXT[it.action]), it.reason, it.availability?.message].filter(Boolean).join(' · ')}
                          slotProps={{ secondary: { color: it.availability?.message ? 'error' : it.action === 'SKIP' ? 'text.disabled' : 'text.secondary' } }}
                        />
                      </ListItem>
                    ))}
                  </List>
                </Box>
                {mode === 'REPLACE' && plan.existing.length > 0 && (
                  <Box>
                    <Typography variant="subtitle2">{translate('Haftadaki mevcut vardiyalar')}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {copying ? translate('İşaretli olanlar kalır. Başlamış, açık vardiyadan verilmiş, talebi olan ya da kaynak haftadakiyle aynı vardiyalar hep korunur.') : translate('İşaretli olanlar kalır. Başlamış, açık vardiyadan verilmiş, talebi olan ya da şablondakiyle aynı vardiyalar hep korunur.')}
                    </Typography>
                    <List dense aria-label={translate('Haftadaki mevcut vardiyalar')}>
                      {plan.existing.map((e) => {
                        const label = `${e.personName} ${fmtDay(e.startsAt)} ${timeOf(e.startsAt)}–${timeOf(e.endsAt)}`;
                        return (
                          <ListItem key={e.id} disableGutters>
                            <FormControlLabel
                              control={
                                <Checkbox
                                  checked={e.action === 'KEEP'}
                                  disabled={!userKeptOnly(e)}
                                  onChange={() => toggleKeep(e.id)}
                                  slotProps={{ input: { 'aria-label': translate('{label} korunsun', { label }) } }}
                                />
                              }
                              label={
                                <Box>
                                  <Typography variant="body2">{label}</Typography>
                                  <Typography variant="caption" color={e.action === 'REMOVE' ? 'error' : 'text.secondary'}>
                                    {e.action === 'REMOVE' ? translate('Silinecek') : e.protectedReason && translate(e.protectedReason)}
                                  </Typography>
                                </Box>
                              }
                            />
                          </ListItem>
                        );
                      })}
                    </List>
                  </Box>
                )}
              </>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={apply.isPending}>{translate('Vazgeç')}</Button>
        <Button
          variant="contained"
          color={plan?.needsConfirmation && !toDraft ? 'warning' : 'primary'}
          disabled={!plan || !!nothing || apply.isPending || (toDraft && !!c && c.shifts === 0)}
          onClick={() =>
            plan &&
            apply.mutate(
              toDraft
                ? { id: sourceId, weekStart, mode: 'ADD', keepShiftIds: [], target: 'draft' }
                : { id: sourceId, weekStart, mode, keepShiftIds: [...keep], allowUnavailable: plan.needsConfirmation },
              { onSuccess: setDone },
            )
          }
        >
          {toDraft ? translate('Taslağa yaz') : plan?.needsConfirmation ? translate('Yine de uygula') : translate('Uygula')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const DRAFT_ACTION_TEXT: Record<ShiftTemplatePlan['items'][number]['action'], string> = {
  SHIFT: tx('Taslağa yazılır'),
  OPEN: tx('Taslağa yazılmaz (kişisiz)'),
  SKIP: tx('Atlanır'),
};

/** Taslağa yazarken önizleme özeti: yalnız kişili satırlar yazılır. */
function draftPlanSummary(p: ShiftTemplatePlan): string {
  const c = p.counts;
  const parts = [
    c.shifts ? translate('{shifts} vardiya taslağa yazılır', { shifts: c.shifts }) : translate('Taslağa yazılacak kişili satır yok'),
    c.openShifts && translate('{openShifts} kişisiz satır taslağa yazılmaz (açık vardiya için "Hemen yayınla")', { openShifts: c.openShifts }),
    c.skipped && translate('{skipped} satır atlanır', { skipped: c.skipped }),
  ].filter(Boolean);
  return translate('{ozet}. Mevcut vardiyalara dokunulmaz; kimseye bildirim gitmez.', { ozet: parts.join(', ') });
}

function planSummary(p: ShiftTemplatePlan): string {
  const c = p.counts;
  const parts = [
    c.shifts && translate('{shifts} vardiya yazılır', { shifts: c.shifts }),
    c.openShifts && translate('{openShifts} açık vardiya yayınlanır', { openShifts: c.openShifts }),
    c.removed && translate('{n} vardiya silinir', { n: c.removed }),
    c.cancelledOpen && translate('{cancelledOpen} açık vardiya kaldırılır', { cancelledOpen: c.cancelledOpen }),
    c.skipped && translate('{skipped} satır atlanır', { skipped: c.skipped }),
  ].filter(Boolean);
  return `${parts.join(', ')}.`;
}

function appliedText(p: ShiftTemplatePlan): string {
  const c = p.counts;
  const parts = [
    c.shifts && translate('{shifts} vardiya yazıldı', { shifts: c.shifts }),
    c.openShifts && translate('{openShifts} açık vardiya yayınlandı', { openShifts: c.openShifts }),
    c.removed && translate('{n} vardiya silindi', { n: c.removed }),
    c.cancelledOpen && translate('{cancelledOpen} açık vardiya kaldırıldı', { cancelledOpen: c.cancelledOpen }),
  ].filter(Boolean);
  return translate('{ozet}. İlgili kişilere bildirim gitti.', { ozet: parts.join(', ') || translate('Değişiklik olmadı') });
}

export function SaveWeekAsTemplateDialog({ branchId, weekStart, onClose }: { branchId: string; weekStart: string; onClose(): void }) {
  const [name, setName] = useState('');
  const save = useAccountMutation((api, body: object) => api.post<ShiftTemplate>('/shift-templates/from-week', body), ['shift-templates']);
  const [saved, setSaved] = useState<ShiftTemplate | null>(null);
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) save.mutate({ branchId, weekStart, name: name.trim() }, { onSuccess: setSaved });
        }}
      >
        <DialogTitle>{translate('Bu haftayı şablon olarak kaydet')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          {saved ? (
            <Typography sx={{ mt: 1 }}>
              {translate('"{ad}" şablonu {n} vardiyayla kaydedildi. Başka bir haftaya "Şablondan oluştur" ile uygulayabilirsiniz.', { ad: saved.name, n: saved.shiftCount })}
            </Typography>
          ) : (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="body2" color="text.secondary">
                {translate('{hafta} haftasındaki vardiyalar gün ve saatleriyle, kişileriyle birlikte şablona aktarılır. Açık vardiyalar aktarılmaz.', { hafta: fmtDate(weekStart) })}
              </Typography>
              <TextField autoFocus label={translate('Şablon adı')} value={name} onChange={(e) => setName(e.target.value)} placeholder={translate('Örn. Normal hafta')} />
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {saved ? (
            <Button variant="contained" onClick={onClose}>
              {translate('Tamam')}
            </Button>
          ) : (
            <>
              <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
              <Button type="submit" variant="contained" disabled={!name.trim() || save.isPending}>
                {translate('Kaydet')}
              </Button>
            </>
          )}
        </DialogActions>
      </form>
    </Dialog>
  );
}
