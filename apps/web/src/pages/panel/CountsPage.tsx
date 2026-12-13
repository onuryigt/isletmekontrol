/**
 * Gün sonu kör sayım, yönetici sayfası (33. aşama): sayımlar ve farkları,
 * sayım şablonları. Beklenen değer ve fark sunucuda hesaplanır.
 */
import AddIcon from '@mui/icons-material/Add';
import ArrowDownIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpIcon from '@mui/icons-material/ArrowUpward';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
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
import type { Theme } from '@mui/material/styles';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { CountEntryView, CountItemKind, CountSessionView, CountTemplate } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { dsOf } from '../../design/ds';
import {
  EXPECTATION_OPTIONS,
  fmtCountValue,
  fmtDifference,
  formFromTemplate,
  ItemRow,
  newRow,
  rowsToItems,
  TemplateForm,
} from '../../lib/counts';
import { addDays, dayKey, fmtDate, fmtDateTime } from '../../lib/format';
import { MODULES_PATH } from '../../lib/modules';
import { useAccountMutation, useBranches, useBusinesses, useCountReport, useCountTemplates } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { useSession } from '../../lib/session';
import { activeAttendancePreset, ATTENDANCE_PRESETS, attendancePreset } from './attendanceInsights';
import { BranchSelect } from './BranchFilter';
import { byCounter, filterSessions, flaggedNames, missingCounts, repeatedDifferences } from './countInsights';
import { Row, SimpleTable } from './SalesInsights';

const INVALIDATE = ['counts', 'count-templates'];

export function CountsPage() {
  const [tab, setTab] = useState(0);
  return (
    <>
      <PageHeader title="Gün sonu sayım" subtitle="Personel kör sayar; beklenenle farkı yalnızca burada görürsünüz." />
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label="Sayımlar" />
        <Tab label="Sayım şablonları" />
      </Tabs>
      {tab === 0 ? <CountsTab onTemplates={() => setTab(1)} /> : <TemplatesTab />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Sayımlar
// ---------------------------------------------------------------------------

function CountsTab({ onTemplates }: { onTemplates(): void }) {
  const today = dayKey(new Date());
  const [from, setFrom] = useState(dayKey(addDays(new Date(), -6)));
  const [to, setTo] = useState(today);
  const [flagged, setFlagged] = useState(false);
  const [voided, setVoided] = useState(false);
  const [search, setSearch] = useSearchParams();
  const openId = search.get('sayim');
  const branches = useBranches();
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const businesses = useBusinesses();
  const report = useCountReport({
    from,
    to,
    branchId: branchId || undefined,
    flagged: flagged ? 'true' : undefined,
    includeVoided: voided ? 'true' : undefined,
  });
  const data = report.data;
  const templates = useCountTemplates();
  const [q, setQ] = useState('');
  const preset = activeAttendancePreset({ from, to });
  const sessions = useMemo(() => filterSessions(data?.sessions ?? [], q), [data, q]);
  const repeated = useMemo(() => repeatedDifferences(data?.sessions ?? []), [data]);
  const counters = useMemo(() => byCounter(data?.sessions ?? []), [data]);
  const missing = useMemo(
    () => (data && templates.data && branches.data && !flagged ? missingCounts(templates.data, branches.data, data.sessions, { from: data.from, to: data.to }, today, branchId || undefined) : []),
    [data, templates.data, branches.data, flagged, today, branchId],
  );
  const missingDays = missing.reduce((a, m) => a + m.days.length, 0);
  const setOpen = (id: string | null) => {
    const next = new URLSearchParams(search);
    if (id) next.set('sayim', id);
    else next.delete('sayim');
    setSearch(next, { replace: true });
  };

  return (
    <>
      <Card sx={{ p: 2, mb: 2 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }} role="group" aria-label="Hazır aralıklar">
          {ATTENDANCE_PRESETS.map((p) => (
            <Chip
              key={p.value}
              label={p.label}
              clickable
              aria-pressed={preset === p.value}
              color={preset === p.value ? 'primary' : 'default'}
              variant={preset === p.value ? 'filled' : 'outlined'}
              onClick={() => {
                const r = attendancePreset(p.value);
                setFrom(r.from);
                setTo(r.to);
              }}
            />
          ))}
        </Stack>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} flexWrap="wrap" useFlexGap>
          <TextField type="date" label="Başlangıç" value={from} onChange={(e) => setFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField type="date" label="Bitiş" value={to} onChange={(e) => setTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <BranchSelect branches={branches.data ?? []} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel="Bütün şubeler" />
          <FormControlLabel control={<Switch checked={flagged} onChange={(e) => setFlagged(e.target.checked)} />} label="Yalnızca farklı olanlar" />
          <FormControlLabel control={<Switch checked={voided} onChange={(e) => setVoided(e.target.checked)} />} label="Geçersiz sayılanlar" />
        </Stack>
      </Card>
      <ErrorAlert error={report.error} />
      {data && !data.salesModuleOn && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Satış modülü kapalı: nakit kasada ve satıştan hesaplanan ürünlerde beklenen hesaplanmaz, yalnızca sayılan kaydedilir.{' '}
          <RouterLink to={MODULES_PATH}>Modüller</RouterLink>
        </Alert>
      )}
      {report.isPending ? (
        <Loading />
      ) : !data || data.sessions.length === 0 ? (
        <EmptyState
          title="Bu aralıkta sayım yok"
          text="Personel, sayım şablonu tanımlı şubelerde gün sonunda sayım girer."
          action={
            <Button variant="outlined" onClick={onTemplates}>
              Sayım şablonları
            </Button>
          }
        />
      ) : (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile
                label="Sayım"
                value={String(data.totals.sessions)}
                note={missingDays ? <StatusBadge status="behind" label={`${missingDays} gün sayılmadı`} /> : templates.data && !flagged ? 'eksik gün yok' : undefined}
              />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile
                label="Farklı çıkan sayım"
                value={String(data.totals.flaggedSessions)}
                note={data.totals.flaggedSessions ? <StatusBadge status="critical" label="İncelenmeli" /> : 'hepsi tutarlı'}
              />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile
                label="Farklı kalem"
                value={String(data.totals.flaggedItems)}
                note={repeated.length ? `${repeated.length} kalem tekrar tekrar farklı` : data.totals.flaggedItems ? 'tekrarlayan fark yok' : undefined}
              />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile
                label="Toplam nakit farkı"
                value={fmtDifference('CASH', data.totals.cashDifference)}
                note={
                  data.totals.cashDifference ? (
                    <StatusBadge status={data.totals.cashDifference < 0 ? 'critical' : 'behind'} label={data.totals.cashDifference < 0 ? 'Kasa açığı' : 'Kasa fazlası'} />
                  ) : (
                    'fark yok'
                  )
                }
              />
            </Grid>
          </Grid>
          {(missing.length > 0 || repeated.length > 0) && (
            <Grid container spacing={2} sx={{ mb: 2 }}>
              {missing.length > 0 && (
                <Grid size={{ xs: 12, md: repeated.length ? 5 : 12 }}>
                  <SectionCard title="Sayımı girilmemiş günler" subtitle="Şablonu olan şubelerde dünden geriye sayım girilmemiş günler.">
                    <SimpleTable label="Sayımı girilmemiş günler" head={['Şube', 'Gün', 'Günler']}>
                      {missing.map((m) => (
                        <Row key={m.branchId} cells={[m.branchName, m.days.length, missingDaysText(m.days)]} />
                      ))}
                    </SimpleTable>
                  </SectionCard>
                </Grid>
              )}
              {repeated.length > 0 && (
                <Grid size={{ xs: 12, md: missing.length ? 7 : 12 }}>
                  <SectionCard title="Tekrarlayan farklar" subtitle="Aynı şubede birden çok sayımda farklı çıkan kalemler; tek seferlik hatadan çok düzenli bir kayba işaret eder.">
                    <SimpleTable label="Tekrarlayan farklar" head={['Kalem', 'Şube', 'Farklı çıktı', 'Toplam fark', 'Son']}>
                      {repeated.slice(0, 8).map((r) => (
                        <Row
                          key={r.key}
                          cells={[
                            r.name,
                            r.branchName,
                            `${r.times} / ${r.counted} sayım`,
                            <Box key="t" component="span" sx={{ color: diffColor(r.total), fontWeight: 600 }}>
                              {fmtDifference(r.kind, Math.round(r.total * 100) / 100, r.unit)}
                            </Box>,
                            fmtDate(r.lastDay),
                          ]}
                        />
                      ))}
                    </SimpleTable>
                  </SectionCard>
                </Grid>
              )}
            </Grid>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 1 }}>
            <Typography variant="h6" sx={{ flex: 1 }}>
              Sayımlar
            </Typography>
            <TextField size="small" label="Şube, sayım, kişi ya da kalem ara" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 280 }} />
          </Stack>
          <Card sx={{ mb: 2 }}>
            <TableContainer>
              <Table size="small" aria-label="Sayımlar">
                <TableHead>
                  <TableRow>
                    <TableCell>Gün</TableCell>
                    <TableCell>Şube</TableCell>
                    <TableCell>Sayım</TableCell>
                    <TableCell>Sayan</TableCell>
                    <TableCell>Farklı kalemler</TableCell>
                    <TableCell align="right">Nakit farkı</TableCell>
                    <TableCell>Durum</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {sessions.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={7}>
                        <Typography variant="body2" color="text.secondary">
                          Aramaya uyan sayım yok.
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )}
                  {sessions.map((s) => (
                    <TableRow key={s.id} hover sx={{ cursor: 'pointer', opacity: s.status === 'VOIDED' ? 0.55 : 1 }} onClick={() => setOpen(s.id)}>
                      <TableCell>{fmtDate(s.businessDate)}</TableCell>
                      <TableCell>{s.branchName}</TableCell>
                      <TableCell>{s.templateName}</TableCell>
                      <TableCell>{s.countedBy.name}</TableCell>
                      <TableCell sx={{ color: 'text.secondary' }}>{flaggedNames(s) || '–'}</TableCell>
                      <TableCell align="right" sx={{ color: diffColor(s.summary.cashDifference) }}>
                        {fmtDifference('CASH', s.summary.cashDifference)}
                      </TableCell>
                      <TableCell>
                        <SessionChip s={s} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Card>
          {counters.length > 1 && (
            <SectionCard title="Sayan kişiye göre" subtitle="Farklı çıkan sayım tek kişide toplanıyorsa sayım alışkanlığına ya da kasaya bakın.">
              <SimpleTable label="Sayan kişiye göre" head={['Kişi', 'Sayım', 'Farklı çıkan', 'Nakit farkı toplamı']}>
                {counters.map((c) => (
                  <Row
                    key={c.id}
                    cells={[
                      c.name,
                      c.sessions,
                      c.flagged ? <StatusBadge key="f" status="critical" label={`${c.flagged} sayım`} /> : '0',
                      <Box key="c" component="span" sx={{ color: diffColor(c.cash) }}>
                        {fmtDifference('CASH', c.cash)}
                      </Box>,
                    ]}
                  />
                ))}
              </SimpleTable>
            </SectionCard>
          )}
        </>
      )}
      {openId && <SessionDialog id={openId} onClose={() => setOpen(null)} />}
    </>
  );
}

/** "1, 3, 4 Ara" ya da fazlası için "1, 3, 4 Ara ve 2 gün daha". */
export function missingDaysText(days: string[]): string {
  const head = days.slice(0, 3).map((d) => fmtDate(d)).join(', ');
  return days.length > 3 ? `${head} ve ${days.length - 3} gün daha` : head;
}

/** Nakit farkının rengi: açık kritik, fazla dikkat; sıfır nötr. */
const diffColor = (d: number | null) => (t: Theme) => (d ? (d < 0 ? dsOf(t).crit : dsOf(t).warn) : undefined);

export function SessionChip({ s }: { s: Pick<CountSessionView, 'status' | 'summary'> }) {
  if (s.status === 'VOIDED') return <StatusBadge status="locked" label="Geçersiz" />;
  if (s.summary.flagged > 0) return <StatusBadge status="critical" label={`${s.summary.flagged} kalemde fark`} />;
  return <StatusBadge status="ahead" label="Tutarlı" />;
}

/** Beklenen değerin nasıl bulunduğu ya da neden bulunamadığı. */
export function entryExplanation(e: CountEntryView): string {
  if (e.reasonText) return e.reasonText;
  const parts: string[] = [];
  if (e.kind === 'CASH') {
    parts.push(`açılış ${fmtCountValue('CASH', e.openingAmount ?? 0)}`);
    if (e.sales) parts.push(`nakit satış ${fmtCountValue('CASH', e.sales.value)} (${e.sales.receipts} fiş)`);
    if (e.cashOutTotal) parts.push(`kasadan çıkan ${fmtCountValue('CASH', e.cashOutTotal)}`);
    if (e.sales?.missingPayment) parts.push(`${e.sales.missingPayment} fişte ödeme bilgisi yok`);
  } else {
    if (e.previous) parts.push(`önceki sayım ${fmtCountValue('ITEM', e.previous.value, e.unit)}`);
    if (e.received) parts.push(`gelen ${fmtCountValue('ITEM', e.received, e.unit)}`);
    if (e.sales) parts.push(`satılan ${fmtCountValue('ITEM', e.sales.value, e.unit)}`);
  }
  if (e.tolerance) parts.push(`tolerans ${fmtCountValue(e.kind, e.tolerance, e.unit)}`);
  return parts.join(' · ');
}

function SessionDialog({ id, onClose }: { id: string; onClose(): void }) {
  const { api, accountId } = useSession();
  const q = useQuery({ queryKey: ['counts', accountId, 'detail', id], queryFn: () => api.get<CountSessionView>(`/counts/${id}`), enabled: !!accountId });
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const voidIt = useAccountMutation((a, body: { reason: string }) => a.post<CountSessionView>(`/counts/${id}/void`, body), INVALIDATE);
  const s = q.data;

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{s ? `${s.branchName} · ${s.templateName} · ${fmtDate(s.businessDate)}` : 'Sayım'}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={q.error} />
        {!s ? (
          <Loading />
        ) : (
          <>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
              <SessionChip s={s} />
              <Typography variant="body2" color="text.secondary">
                {s.countedBy.name} · {fmtDateTime(s.submittedAt)}
              </Typography>
            </Stack>
            {s.voided && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                {s.voided.byName} geçersiz saydı{s.voided.at ? ` (${fmtDateTime(s.voided.at)})` : ''}: {s.voided.reason}
              </Alert>
            )}
            {s.note && (
              <Alert severity="info" sx={{ mb: 2 }}>
                Personelin notu: {s.note}
              </Alert>
            )}
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Kalem</TableCell>
                    <TableCell align="right">Sayılan</TableCell>
                    <TableCell align="right">Beklenen</TableCell>
                    <TableCell align="right">Fark</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {s.entries.map((e) => (
                    <TableRow key={e.id} sx={{ bgcolor: e.flagged ? 'error.50' : undefined }}>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600}>
                          {e.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {entryExplanation(e)}
                        </Typography>
                        {e.cashOuts.map((c, i) => (
                          <Typography key={i} variant="caption" display="block" color="text.secondary">
                            Kasadan çıkan: {fmtCountValue('CASH', c.amount)} · {c.note}
                          </Typography>
                        ))}
                      </TableCell>
                      <TableCell align="right">{fmtCountValue(e.kind, e.counted, e.unit)}</TableCell>
                      <TableCell align="right">{fmtCountValue(e.kind, e.expected, e.unit)}</TableCell>
                      <TableCell align="right" sx={{ fontWeight: e.flagged ? 700 : undefined, color: e.flagged ? diffColor(e.difference) : undefined }}>
                        {fmtDifference(e.kind, e.difference, e.unit)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            {voiding && (
              <Box sx={{ mt: 2 }}>
                <ErrorAlert error={voidIt.error} />
                <TextField
                  fullWidth
                  autoFocus
                  label="Neden geçersiz sayılıyor"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  helperText="Personel aynı gün için yeniden sayım girebilir."
                />
              </Box>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        {s?.status === 'ACTIVE' &&
          (voiding ? (
            <Button color="error" variant="contained" disabled={reason.trim().length < 3 || voidIt.isPending} onClick={() => voidIt.mutate({ reason: reason.trim() }, { onSuccess: onClose })}>
              Geçersiz say
            </Button>
          ) : (
            <Button color="error" onClick={() => setVoiding(true)}>
              Geçersiz say
            </Button>
          ))}
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Şablonlar
// ---------------------------------------------------------------------------

function TemplatesTab() {
  const templates = useCountTemplates();
  const businesses = useBusinesses();
  const [editing, setEditing] = useState<CountTemplate | 'new' | null>(null);
  const [removing, setRemoving] = useState<CountTemplate | null>(null);
  const remove = useAccountMutation((api, id: string) => api.delete(`/counts/templates/${id}`), INVALIDATE);
  const list = templates.data ?? [];
  const multiBusiness = (businesses.data ?? []).length > 1;

  return (
    <>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
        <Typography color="text.secondary" variant="body2">
          Şablon, gün sonunda nelerin sayılacağını belirler. Bir işletmenin bütün şubelerine ya da tek şubeye tanımlanır.
        </Typography>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
          Yeni şablon
        </Button>
      </Stack>
      <ErrorAlert error={templates.error ?? remove.error} />
      {templates.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <EmptyState title="Henüz sayım şablonu yok" text="Örnek: kasa (nakit), süt, ekmek, kahve çekirdeği." />
      ) : (
        <Stack spacing={2}>
          {list.map((t) => (
            <Card key={t.id}>
              <CardContent>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <Typography variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>
                    {t.name}
                    <Typography component="span" variant="body2" color="text.secondary">
                      {' · '}
                      {multiBusiness ? `${t.businessName} · ` : ''}
                      {t.branchName ?? 'Bütün şubeler'}
                    </Typography>
                  </Typography>
                  {t.canEdit && (
                    <>
                      <IconButton aria-label={`${t.name} düzenle`} onClick={() => setEditing(t)}>
                        <EditIcon />
                      </IconButton>
                      <IconButton aria-label={`${t.name} kaldır`} onClick={() => setRemoving(t)}>
                        <DeleteIcon />
                      </IconButton>
                    </>
                  )}
                </Stack>
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                  {t.items.map((i) => (
                    <Chip key={i.id} size="small" variant="outlined" label={`${i.name}${i.unit ? ` (${i.unit})` : ''} · ${i.expectationLabel}`} />
                  ))}
                </Stack>
              </CardContent>
            </Card>
          ))}
        </Stack>
      )}
      {editing && <TemplateDialog template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!removing}
        title="Şablon kaldırılsın mı?"
        text={`"${removing?.name ?? ''}" artık sayılmaz. Girilmiş sayımlar ve farkları silinmez.`}
        confirmLabel="Kaldır"
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
        onClose={() => setRemoving(null)}
      />
    </>
  );
}

function TemplateDialog({ template, onClose }: { template: CountTemplate | null; onClose(): void }) {
  const businesses = useBusinesses();
  const branches = useBranches();
  const [form, setForm] = useState<TemplateForm>(() =>
    template ? formFromTemplate(template) : { businessId: '', branchId: '', name: 'Gün sonu', rows: [newRow('CASH'), newRow('ITEM')] },
  );
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation(
    (api, body: object) => (template ? api.put<CountTemplate>(`/counts/templates/${template.id}`, body) : api.post<CountTemplate>('/counts/templates', body)),
    INVALIDATE,
  );
  const businessId = form.businessId || businesses.data?.[0]?.id || '';
  const branchList = (branches.data ?? []).filter((b) => b.businessId === businessId);
  const setRow = (key: string, patch: Partial<ItemRow>) => setForm((f) => ({ ...f, rows: f.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)) }));
  const move = (idx: number, dir: -1 | 1) =>
    setForm((f) => {
      const rows = [...f.rows];
      const j = idx + dir;
      if (j < 0 || j >= rows.length) return f;
      [rows[idx], rows[j]] = [rows[j]!, rows[idx]!];
      return { ...f, rows };
    });

  function submit() {
    if (!form.name.trim()) return setError('Şablona ad verin.');
    const r = rowsToItems(form.rows);
    if (r.error) return setError(r.error);
    setError(null);
    const body = template
      ? { name: form.name.trim(), branchId: form.branchId || null, items: r.items }
      : { businessId, ...(form.branchId ? { branchId: form.branchId } : {}), name: form.name.trim(), items: r.items };
    save.mutate(body, { onSuccess: onClose });
  }

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{template ? 'Sayım şablonunu düzenle' : 'Yeni sayım şablonu'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label="Şablon adı" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} fullWidth />
            {!template && (businesses.data ?? []).length > 1 && (
              <TextField select label="İşletme" value={businessId} onChange={(e) => setForm({ ...form, businessId: e.target.value, branchId: '' })} sx={{ minWidth: 200 }}>
                {businesses.data!.map((b) => (
                  <MenuItem key={b.id} value={b.id}>
                    {b.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <BranchSelect branches={branchList} businesses={[]} value={form.branchId} onChange={(id) => setForm({ ...form, branchId: id })} allLabel="Bütün şubeler" />
          </Stack>
          {form.rows.map((r, idx) => (
            <Card key={r.key} variant="outlined">
              <CardContent>
                <Stack spacing={1.5}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
                    <TextField
                      select
                      label="Tür"
                      value={r.kind}
                      disabled={!!r.id}
                      onChange={(e) => {
                        const kind = e.target.value as CountItemKind;
                        setRow(r.key, { kind, expectation: kind === 'CASH' ? 'SALES' : 'NONE' });
                      }}
                      sx={{ minWidth: 130 }}
                    >
                      <MenuItem value="CASH">Nakit kasa</MenuItem>
                      <MenuItem value="ITEM">Ürün / malzeme</MenuItem>
                    </TextField>
                    <TextField label="Ad" value={r.name} onChange={(e) => setRow(r.key, { name: e.target.value })} fullWidth />
                    {r.kind === 'ITEM' && <TextField label="Birim" value={r.unit} onChange={(e) => setRow(r.key, { unit: e.target.value })} sx={{ width: 110 }} placeholder="adet" />}
                    <Stack direction="row">
                      <IconButton aria-label="Yukarı" onClick={() => move(idx, -1)} disabled={idx === 0}>
                        <ArrowUpIcon />
                      </IconButton>
                      <IconButton aria-label="Aşağı" onClick={() => move(idx, 1)} disabled={idx === form.rows.length - 1}>
                        <ArrowDownIcon />
                      </IconButton>
                      <IconButton aria-label={`${r.name || 'Kalem'} kaldır`} onClick={() => setForm({ ...form, rows: form.rows.filter((x) => x.key !== r.key) })}>
                        <DeleteIcon />
                      </IconButton>
                    </Stack>
                  </Stack>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                    <TextField
                      select
                      label="Beklenen"
                      value={r.expectation}
                      onChange={(e) => setRow(r.key, { expectation: e.target.value as ItemRow['expectation'] })}
                      fullWidth
                    >
                      {EXPECTATION_OPTIONS[r.kind].map((o) => (
                        <MenuItem key={o.value} value={o.value}>
                          {o.label}
                        </MenuItem>
                      ))}
                    </TextField>
                    {r.kind === 'CASH' && (
                      <TextField
                        label="Açılış (TL)"
                        value={r.openingAmount}
                        onChange={(e) => setRow(r.key, { openingAmount: e.target.value })}
                        helperText="Güne başlarken kasada bırakılan"
                        sx={{ minWidth: 150 }}
                      />
                    )}
                    {r.expectation !== 'NONE' && (
                      <TextField
                        label={r.kind === 'CASH' ? 'Tolerans (TL)' : `Tolerans${r.unit ? ` (${r.unit})` : ''}`}
                        value={r.tolerance}
                        onChange={(e) => setRow(r.key, { tolerance: e.target.value })}
                        helperText="Bu kadarına kadar fark sayılmaz"
                        sx={{ minWidth: 150 }}
                      />
                    )}
                  </Stack>
                  {r.kind === 'ITEM' && r.expectation === 'SALES' && (
                    <TextField
                      label="Satıştaki ürün adı ya da kodu"
                      value={r.productMatch}
                      onChange={(e) => setRow(r.key, { productMatch: e.target.value })}
                      helperText="Virgülle ayırın. Kasadan gelen satırlarda bu ad ya da kod birebir aranır (büyük/küçük harf fark etmez)."
                    />
                  )}
                </Stack>
              </CardContent>
            </Card>
          ))}
          <Stack direction="row" spacing={1}>
            <Button startIcon={<AddIcon />} onClick={() => setForm({ ...form, rows: [...form.rows, newRow('ITEM')] })}>
              Ürün ekle
            </Button>
            <Button startIcon={<AddIcon />} onClick={() => setForm({ ...form, rows: [...form.rows, newRow('CASH')] })}>
              Nakit kasa ekle
            </Button>
          </Stack>
          {error && <Alert severity="warning">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}
