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
import { BranchSelect } from './BranchFilter';

export const WEEKDAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const SHORT_WEEKDAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

type Row = { key: number; weekday: number; start: string; end: string; headcount: number; label: string; membershipId: string };
let rowKey = 0;
const newRow = (r: Partial<Row> = {}): Row => ({ key: ++rowKey, weekday: 1, start: '09:00', end: '17:00', headcount: 1, label: '', membershipId: '', ...r });

/** Satırlar istemcide denetlenir; sunucu da aynı kuralları uygular. */
export function templateRowsError(rows: Pick<Row, 'weekday' | 'start' | 'end' | 'headcount' | 'membershipId'>[]): string | null {
  for (const [i, r] of rows.entries()) {
    const n = `${i + 1}. satır`;
    if (!r.start || !r.end) return `${n}: başlangıç ve bitiş saatini girin.`;
    if (r.start === r.end) return `${n}: başlangıç ve bitiş aynı olamaz.`;
    if (!Number.isInteger(r.headcount) || r.headcount < 1 || r.headcount > 20) return `${n}: kişi sayısı 1 ile 20 arasında olmalı.`;
    if (r.membershipId && r.headcount !== 1) return `${n}: kişi seçilen satır tek kişiliktir.`;
  }
  return null;
}

const slotSummary = (s: { start: string; end: string; overnight?: boolean }) => `${s.start}–${s.end}${s.overnight || s.end <= s.start ? ' (ertesi gün)' : ''}`;

export function ShiftTemplatesPage() {
  const { data: access } = useAccess();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const [editing, setEditing] = useState<ShiftTemplate | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ShiftTemplate | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!branchId && branches.data?.length) setBranchId(branches.data[0].id, { remember: false });
  }, [branchId, branches.data]);

  const templates = useShiftTemplates(branchId || undefined);
  const remove = useAccountMutation((api, id: string) => api.delete(`/shift-templates/${id}`), ['shift-templates']);

  return (
    <>
      <PageHeader
        title="Vardiya şablonları"
        subtitle="Haftalık düzeni bir kez kurun, istediğiniz haftaya Vardiya planı sayfasından uygulayın."
        action={
          branchId ? (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              Şablon ekle
            </Button>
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
        <EmptyState title="Şube yok" text="Şablon kurmak için önce bir şube ekleyin." />
      ) : (templates.data ?? []).length === 0 ? (
        <EmptyState
          title="Henüz şablon yok"
          text='Örneğin "Normal hafta" ve "Yoğun hafta" diye iki şablon kurabilirsiniz. Planladığınız bir haftayı da Vardiya planı sayfasından şablon olarak kaydedebilirsiniz.'
        />
      ) : (
        <Stack spacing={2}>
          {templates.data!.map((t) => (
            <Card key={t.id} component="section" aria-label={`${t.name} şablonu`}>
              <CardContent>
                <Stack direction="row" justifyContent="space-between" alignItems="baseline" flexWrap="wrap" gap={1}>
                  <Typography variant="h6">{t.name}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {t.shiftCount} vardiya · {t.totalHours} sa{t.openCount ? ` · ${t.openCount} açık` : ''}
                    {t.lastAppliedWeek ? ` · son uygulama ${fmtDate(t.lastAppliedWeek)} haftası` : ''}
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
                      label={`${SHORT_WEEKDAYS[s.weekday - 1]} ${slotSummary(s)} · ${s.personName ?? `${s.headcount} kişi`}${s.label ? ` · ${s.label}` : ''}`}
                    />
                  ))}
                </Stack>
                {t.slots.some((s) => s.personActive === false) && (
                  <Typography variant="body2" color="error" sx={{ mt: 1 }}>
                    Şablondaki bazı kişiler artık çalışmıyor; uygularken o satırlar açık vardiya olur.
                  </Typography>
                )}
              </CardContent>
              {t.canManage && (
                <CardActions>
                  <Button size="small" onClick={() => navigate(`/panel/vardiya?sablon=${t.id}`)}>
                    Bir haftaya uygula
                  </Button>
                  <Button size="small" onClick={() => setEditing(t)}>
                    Düzenle
                  </Button>
                  <Button size="small" color="error" onClick={() => setDeleting(t)}>
                    Sil
                  </Button>
                </CardActions>
              )}
            </Card>
          ))}
        </Stack>
      )}
      {editing && <TemplateDialog branchId={branchId} template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!deleting}
        title="Şablon silinsin mi?"
        text={`"${deleting?.name ?? ''}" şablonu silinir. Daha önce bu şablonla kurulmuş vardiyalar planda kalır.`}
        confirmLabel="Sil"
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
      if (s.membershipId && !list.some((p) => p.membershipId === s.membershipId)) list.push({ membershipId: s.membershipId, fullName: s.personName ?? 'Ayrılan kişi', roleName: '' });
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
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{template ? 'Şablonu düzenle' : 'Yeni vardiya şablonu'}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                label="Şablon adı"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Örn. Normal hafta"
                error={touched && !name.trim()}
                helperText={touched && !name.trim() ? 'Bir ad girin.' : ' '}
                sx={{ flex: 1 }}
              />
              <TextField label="Not (isteğe bağlı)" value={note} onChange={(e) => setNote(e.target.value)} sx={{ flex: 2 }} helperText=" " />
            </Stack>
            <Typography variant="body2" color="text.secondary">
              Kişi seçmezseniz satır açık vardiya olarak yayınlanır; personel başvurur, siz seçersiniz. Bitiş başlangıçtan önceyse vardiya ertesi gün biter.
            </Typography>
            {rows.map((r, i) => (
              <Stack key={r.key} direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} component="fieldset" aria-label={`${i + 1}. satır`} sx={{ border: 0, p: 0, m: 0 }}>
                <TextField select size="small" label="Gün" value={r.weekday} onChange={(e) => update(r.key, { weekday: Number(e.target.value) })} sx={{ minWidth: 130 }}>
                  {WEEKDAYS.map((d, idx) => (
                    <MenuItem key={d} value={idx + 1}>
                      {d}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField size="small" type="time" label="Başlangıç" value={r.start} onChange={(e) => update(r.key, { start: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
                <TextField size="small" type="time" label="Bitiş" value={r.end} onChange={(e) => update(r.key, { end: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
                <TextField
                  size="small"
                  type="number"
                  label="Kişi sayısı"
                  value={r.headcount}
                  disabled={!!r.membershipId}
                  onChange={(e) => update(r.key, { headcount: Number(e.target.value) })}
                  slotProps={{ htmlInput: { min: 1, max: 20 } }}
                  sx={{ width: 110 }}
                />
                <TextField size="small" label="Görev" placeholder="Örn. Kasa" value={r.label} onChange={(e) => update(r.key, { label: e.target.value })} slotProps={{ htmlInput: { maxLength: 40 } }} />
                <TextField select size="small" label="Kişi" value={r.membershipId} onChange={(e) => update(r.key, { membershipId: e.target.value })} sx={{ minWidth: 170 }}>
                  <MenuItem value="">Açık vardiya</MenuItem>
                  {people.map((p) => (
                    <MenuItem key={p.membershipId} value={p.membershipId}>
                      {p.fullName}
                    </MenuItem>
                  ))}
                </TextField>
                <IconButton aria-label={`${i + 1}. satırı sil`} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                  <DeleteIcon />
                </IconButton>
              </Stack>
            ))}
            <Box>
              <Button
                startIcon={<AddIcon />}
                onClick={() => setRows((rs) => [...rs, newRow(rs.length ? { ...rs[rs.length - 1], membershipId: '', key: undefined } : {})])}
              >
                Satır ekle
              </Button>
            </Box>
            {touched && rowError && <Alert severity="error">{rowError}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Vardiya planı sayfasından: şablonu bir haftaya uygula / haftayı şablon yap.

const ACTION_TEXT: Record<ShiftTemplatePlan['items'][number]['action'], string> = {
  SHIFT: 'Vardiya yazılır',
  OPEN: 'Açık vardiya',
  SKIP: 'Atlanır',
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
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [plan, setPlan] = useState<ShiftTemplatePlan | null>(null);
  const [done, setDone] = useState<ShiftTemplatePlan | null>(null);
  const preview = useAccountMutation((api, body: { id: string; weekStart: string; mode: ShiftTemplateMode; keepShiftIds: string[] }) => {
    const { id, ...rest } = body;
    if (copyFrom) return api.post<ShiftTemplatePlan>('/shift-templates/copy-week/preview', { ...rest, branchId, fromWeek: copyFrom });
    return api.post<ShiftTemplatePlan>(`/shift-templates/${id}/preview`, rest);
  }, []);
  const apply = useAccountMutation((api, body: { id: string; weekStart: string; mode: ShiftTemplateMode; keepShiftIds: string[]; allowUnavailable: boolean }) => {
    const { id, ...rest } = body;
    if (copyFrom) return api.post<ShiftTemplatePlan>('/shift-templates/copy-week/apply', { ...rest, branchId, fromWeek: copyFrom });
    return api.post<ShiftTemplatePlan>(`/shift-templates/${id}/apply`, rest);
  }, SHIFT_TEMPLATE_INVALIDATE);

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

  if (done) {
    return (
      <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
        <DialogTitle>{copying ? 'Hafta kopyalandı' : 'Şablon uygulandı'}</DialogTitle>
        <DialogContent>
          <Typography>{appliedText(done)}</Typography>
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={onClose}>
            Tamam
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  const c = plan?.counts;
  const nothing = c && c.shifts + c.openShifts + c.removed + c.cancelledOpen === 0;
  const userKeptOnly = (e: ShiftTemplatePlan['existing'][number]) => e.action === 'REMOVE' || e.protectedReason === 'Korunmasını seçtiniz.';

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        {copying ? `${fmtDate(copyFrom!)} haftasını kopyala · ${fmtDate(weekStart)} haftasına` : `Şablondan oluştur · ${fmtDate(weekStart)} haftası`}
      </DialogTitle>
      <DialogContent>
        <ErrorAlert error={(copying ? null : templates.error) ?? preview.error ?? apply.error} />
        {!copying && templates.isPending ? (
          <Loading />
        ) : !copying && (templates.data ?? []).length === 0 ? (
          <Typography sx={{ mt: 1 }}>Bu şubede henüz şablon yok. Vardiya şablonları sayfasından ekleyebilir ya da bu haftayı şablon olarak kaydedebilirsiniz.</Typography>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            {!copying && (
              <TextField select label="Şablon" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                {templates.data!.map((t) => (
                  <MenuItem key={t.id} value={t.id}>
                    {t.name} ({t.shiftCount} vardiya)
                  </MenuItem>
                ))}
              </TextField>
            )}
            <RadioGroup aria-label="Haftadaki mevcut vardiyalar" value={mode} onChange={(e) => setMode(e.target.value as ShiftTemplateMode)}>
              <FormControlLabel value="ADD" control={<Radio />} label={`Üzerine ekle: mevcut vardiyalar kalır, ${copying ? 'kopyalananlar' : 'şablondakiler'} eklenir`} />
              <FormControlLabel value="REPLACE" control={<Radio />} label="Temizleyip yeniden kur: korunmayan vardiyalar silinir" />
            </RadioGroup>
            {!plan ? (
              preview.isPending && <Loading label="Önizleme hazırlanıyor" />
            ) : (
              <>
                <Alert severity={nothing ? 'info' : 'success'} icon={false}>
                  {nothing
                    ? `Bu haftada değişecek bir şey yok; ${copying ? 'kaynak haftadaki' : 'şablondaki'} her şey zaten planda.`
                    : planSummary(plan)}
                </Alert>
                {plan.needsConfirmation && (
                  <Alert severity="warning">
                    {plan.counts.warnings} vardiya, uygun olmadığını bildiren birine yazılacak. Uygularsanız yine de yazılır
                    {copying ? '.' : '; isterseniz önce şablonu değiştirin.'}
                  </Alert>
                )}
                <Box>
                  <Typography variant="subtitle2">{copying ? 'Kopyalanacaklar' : 'Şablondan gelecekler'}</Typography>
                  <List dense aria-label={copying ? 'Kopyalanacaklar' : 'Şablondan gelecekler'}>
                    {plan.items.map((it, i) => (
                      <ListItem key={i} disableGutters>
                        <ListItemText
                          primary={`${fmtDay(it.startsAt)} ${timeOf(it.startsAt)}–${timeOf(it.endsAt)} · ${it.personName ?? 'Açık vardiya'}${it.label ? ` · ${it.label}` : ''}`}
                          secondary={[ACTION_TEXT[it.action], it.reason, it.availability?.message].filter(Boolean).join(' · ')}
                          slotProps={{ secondary: { color: it.availability?.message ? 'error' : it.action === 'SKIP' ? 'text.disabled' : 'text.secondary' } }}
                        />
                      </ListItem>
                    ))}
                  </List>
                </Box>
                {mode === 'REPLACE' && plan.existing.length > 0 && (
                  <Box>
                    <Typography variant="subtitle2">Haftadaki mevcut vardiyalar</Typography>
                    <Typography variant="body2" color="text.secondary">
                      İşaretli olanlar kalır. Başlamış, açık vardiyadan verilmiş, talebi olan ya da {copying ? 'kaynak haftadakiyle' : 'şablondakiyle'} aynı vardiyalar hep korunur.
                    </Typography>
                    <List dense aria-label="Haftadaki mevcut vardiyalar">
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
                                  slotProps={{ input: { 'aria-label': `${label} korunsun` } }}
                                />
                              }
                              label={
                                <Box>
                                  <Typography variant="body2">{label}</Typography>
                                  <Typography variant="caption" color={e.action === 'REMOVE' ? 'error' : 'text.secondary'}>
                                    {e.action === 'REMOVE' ? 'Silinecek' : e.protectedReason}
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
        <Button onClick={onClose}>Vazgeç</Button>
        <Button
          variant="contained"
          color={plan?.needsConfirmation ? 'warning' : 'primary'}
          disabled={!plan || !!nothing || apply.isPending}
          onClick={() =>
            plan &&
            apply.mutate(
              { id: sourceId, weekStart, mode, keepShiftIds: [...keep], allowUnavailable: plan.needsConfirmation },
              { onSuccess: setDone },
            )
          }
        >
          {plan?.needsConfirmation ? 'Yine de uygula' : 'Uygula'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function planSummary(p: ShiftTemplatePlan): string {
  const c = p.counts;
  const parts = [
    c.shifts && `${c.shifts} vardiya yazılır`,
    c.openShifts && `${c.openShifts} açık vardiya yayınlanır`,
    c.removed && `${c.removed} vardiya silinir`,
    c.cancelledOpen && `${c.cancelledOpen} açık vardiya kaldırılır`,
    c.skipped && `${c.skipped} satır atlanır`,
  ].filter(Boolean);
  return `${parts.join(', ')}.`;
}

function appliedText(p: ShiftTemplatePlan): string {
  const c = p.counts;
  const parts = [
    c.shifts && `${c.shifts} vardiya yazıldı`,
    c.openShifts && `${c.openShifts} açık vardiya yayınlandı`,
    c.removed && `${c.removed} vardiya silindi`,
    c.cancelledOpen && `${c.cancelledOpen} açık vardiya kaldırıldı`,
  ].filter(Boolean);
  return `${parts.join(', ') || 'Değişiklik olmadı'}. İlgili kişilere bildirim gitti.`;
}

export function SaveWeekAsTemplateDialog({ branchId, weekStart, onClose }: { branchId: string; weekStart: string; onClose(): void }) {
  const [name, setName] = useState('');
  const save = useAccountMutation((api, body: object) => api.post<ShiftTemplate>('/shift-templates/from-week', body), ['shift-templates']);
  const [saved, setSaved] = useState<ShiftTemplate | null>(null);
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) save.mutate({ branchId, weekStart, name: name.trim() }, { onSuccess: setSaved });
        }}
      >
        <DialogTitle>Bu haftayı şablon olarak kaydet</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          {saved ? (
            <Typography sx={{ mt: 1 }}>
              "{saved.name}" şablonu {saved.shiftCount} vardiyayla kaydedildi. Başka bir haftaya "Şablondan oluştur" ile uygulayabilirsiniz.
            </Typography>
          ) : (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="body2" color="text.secondary">
                {fmtDate(weekStart)} haftasındaki vardiyalar gün ve saatleriyle, kişileriyle birlikte şablona aktarılır. Açık vardiyalar aktarılmaz.
              </Typography>
              <TextField autoFocus label="Şablon adı" value={name} onChange={(e) => setName(e.target.value)} placeholder="Örn. Normal hafta" />
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {saved ? (
            <Button variant="contained" onClick={onClose}>
              Tamam
            </Button>
          ) : (
            <>
              <Button onClick={onClose}>Vazgeç</Button>
              <Button type="submit" variant="contained" disabled={!name.trim() || save.isPending}>
                Kaydet
              </Button>
            </>
          )}
        </DialogActions>
      </form>
    </Dialog>
  );
}
