/**
 * Prim paylaşımı (kapanış turu, k-egitim): bir havuzu (bahşiş, takım primi,
 * kampanya ödülü) ekibe kurala göre dağıtır; payları personel ödemelerine
 * hak ediş olarak aktarır. Kayıt seçilince ayrıntı aynı sayfada açılır
 * (`?kayit=<id>`).
 */
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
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
import { FormEvent, useMemo, useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { ResponsiveTable } from '../../components/ResponsiveTable';
import { SectionCard, StatTile, StatusBadge } from '../../components/ui';
import {
  type BonusShareDetail,
  type HoursSource,
  HOURS_SOURCE_LABEL,
  hoursOf,
  kurusFromInput,
  type PlanPool,
  SHARE_METHOD_HELP,
  SHARE_METHOD_LABEL,
  type ShareMethod,
  tl,
  useBonusShare,
  useBonusShareMutation,
  useBonusShares,
} from '../../lib/bonusShare';
import { fmtDate } from '../../lib/format';
import { useBonusPlanList, useBranches, useBusinesses, useRoles } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { useUrlParam } from './stock/common';

const METHODS: ShareMethod[] = ['HOURS', 'HOURS_ROLE', 'EQUAL', 'ROLE', 'MANUAL'];
const todayKey = () => new Date().toISOString().slice(0, 10);
const monthStartKey = () => `${todayKey().slice(0, 8)}01`;

export function BonusSharePage() {
  const [id, setId] = useUrlParam('kayit');
  return id ? <ShareDetail id={id} onBack={() => setId('')} /> : <ShareList onOpen={setId} />;
}

function ShareList({ onOpen }: { onOpen(id: string): void }) {
  const q = useBonusShares();
  const [creating, setCreating] = useState(false);
  const rows = q.data ?? [];
  return (
    <>
      <PageHeader
        title="Prim paylaşımı"
        subtitle="Bahşiş, takım primi ya da kampanya ödülünü ekibe çalışılan saate, role ya da elle yüzdeye göre paylaştırın; payları personel ödemelerine aktarın."
        action={
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
            Yeni paylaşım
          </Button>
        }
      />
      {q.isPending ? (
        <Loading label="Paylaşımlar yükleniyor" />
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      ) : !rows.length ? (
        <EmptyState title="Henüz paylaşım yok" text="Yeni paylaşım ile dönemi, havuz tutarını ve dağıtım kuralını seçin; sistem şubede çalışanları ve sürelerini kendisi bulur." />
      ) : (
        <ResponsiveTable
          label="Paylaşımlar"
          rows={rows}
          rowKey={(r) => r.id}
          card={(r) => ({
            title: r.name,
            subtitle: `${fmtDate(r.periodStart)} – ${fmtDate(r.periodEnd)}${r.branchName ? ` · ${r.branchName}` : ''}`,
            amount: tl(r.poolAmount),
            badge: <StatusBadge status={r.status === 'FINAL' ? 'ahead' : 'info'} label={r.status === 'FINAL' ? 'Aktarıldı' : 'Taslak'} />,
            fields: [
              { label: 'Kural', value: r.methodLabel },
              { label: 'Pay alan', value: r.people },
            ],
            onOpen: () => onOpen(r.id),
          })}
        >
          <TableContainer>
            <Table size="small" aria-label="Paylaşımlar">
              <TableHead>
                <TableRow>
                  <TableCell>Ad</TableCell>
                  <TableCell>Dönem</TableCell>
                  <TableCell>Şube</TableCell>
                  <TableCell>Kural</TableCell>
                  <TableCell align="right">Havuz</TableCell>
                  <TableCell align="right">Pay alan</TableCell>
                  <TableCell>Durum</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} hover onClick={() => onOpen(r.id)} sx={{ cursor: 'pointer' }}>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>
                        {r.name}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      {fmtDate(r.periodStart)} – {fmtDate(r.periodEnd)}
                    </TableCell>
                    <TableCell>{r.branchName ?? 'Bütün şubeler'}</TableCell>
                    <TableCell>{r.methodLabel}</TableCell>
                    <TableCell align="right">{tl(r.poolAmount)}</TableCell>
                    <TableCell align="right">{r.people}</TableCell>
                    <TableCell>
                      <StatusBadge status={r.status === 'FINAL' ? 'ahead' : 'info'} label={r.status === 'FINAL' ? 'Aktarıldı' : 'Taslak'} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </ResponsiveTable>
      )}
      {creating && (
        <CreateDialog
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            onOpen(id);
          }}
        />
      )}
    </>
  );
}

function CreateDialog({ onClose, onCreated }: { onClose(): void; onCreated(id: string): void }) {
  const { api } = useSession();
  const businesses = useBusinesses();
  const branches = useBranches();
  const plans = useBonusPlanList('active');
  const pastPlans = useBonusPlanList('past');
  const [businessId, setBusinessId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [name, setName] = useState('');
  const [from, setFrom] = useState(monthStartKey());
  const [to, setTo] = useState(todayKey());
  const [pool, setPool] = useState('');
  const [method, setMethod] = useState<ShareMethod>('HOURS');
  const [hoursSource, setHoursSource] = useState<HoursSource>('ATTENDANCE');
  const [minHours, setMinHours] = useState('0');
  const [planId, setPlanId] = useState('');
  const [planPool, setPlanPool] = useState<PlanPool | null>(null);
  const [planError, setPlanError] = useState<unknown>(null);
  const biz = businessId || businesses.data?.[0]?.id || '';
  const targetPlans = [...(plans.data ?? []), ...(pastPlans.data ?? [])].filter((p) => p.businessId === biz && p.kind === 'TARGET');
  const create = useBonusShareMutation<void, { id: string }>((api) =>
    api.post<{ id: string }>('/bonus/shares', {
      businessId: biz,
      branchId: branchId || null,
      name: name.trim(),
      periodStart: from,
      periodEnd: to,
      poolAmount: kurusFromInput(pool),
      method,
      hoursSource,
      minMinutes: Math.round(Number(minHours.replace(',', '.') || 0) * 60),
      sourcePlanId: planId || null,
    }),
  );
  async function pickPlan(id: string) {
    setPlanId(id);
    setPlanPool(null);
    setPlanError(null);
    if (!id) return;
    try {
      const r = await api.get<PlanPool>(`/bonus/shares/plan-pool?planId=${id}`);
      setPlanPool(r);
      setPool((r.amount / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 }));
      setFrom(r.periodStart);
      setTo(r.periodEnd);
      if (!name.trim()) setName(`${r.planName} · ${r.label}`);
    } catch (e) {
      setPlanError(e);
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate(undefined, { onSuccess: (r) => onCreated(r.id) });
  }
  const poolOk = (kurusFromInput(pool) ?? 0) > 0;
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth component="form" onSubmit={submit}>
      <DialogTitle>Yeni prim paylaşımı</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {(businesses.data?.length ?? 0) > 1 && (
            <TextField select label="İşletme" value={biz} onChange={(e) => setBusinessId(e.target.value)}>
              {businesses.data!.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField select label="Şube" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <MenuItem value="">Bütün şubeler</MenuItem>
            {(branches.data ?? [])
              .filter((b) => b.businessId === biz)
              .map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
          </TextField>
          {targetPlans.length > 0 && (
            <TextField select label="Havuzu prim planından al (isteğe bağlı)" value={planId} onChange={(e) => pickPlan(e.target.value)} helperText="Planın dönem sonucundaki toplam prim havuz olur; dönem de plandan gelir.">
              <MenuItem value="">Elle gireceğim</MenuItem>
              {targetPlans.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {p.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <ErrorAlert error={planError} />
          {planPool && !planPool.ended && <Alert severity="info">Planın dönemi henüz bitmedi; tutar şu ana kadarki sonuçtur.</Alert>}
          <TextField label="Ad" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Aralık bahşiş havuzu" inputProps={{ maxLength: 120, minLength: 2 }} />
          <Stack direction="row" spacing={2}>
            <TextField label="Başlangıç" type="date" value={from} onChange={(e) => setFrom(e.target.value)} required InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
            <TextField label="Bitiş" type="date" value={to} onChange={(e) => setTo(e.target.value)} required InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
          </Stack>
          <TextField label="Havuz (₺)" value={pool} onChange={(e) => setPool(e.target.value)} required inputMode="decimal" placeholder="12.500,00" error={!!pool && !poolOk} />
          <TextField select label="Dağıtım kuralı" value={method} onChange={(e) => setMethod(e.target.value as ShareMethod)} helperText={SHARE_METHOD_HELP[method]}>
            {METHODS.map((m) => (
              <MenuItem key={m} value={m}>
                {SHARE_METHOD_LABEL[m]}
              </MenuItem>
            ))}
          </TextField>
          <Stack direction="row" spacing={2}>
            <TextField select label="Süre kaynağı" value={hoursSource} onChange={(e) => setHoursSource(e.target.value as HoursSource)} sx={{ flex: 1 }}>
              {(['ATTENDANCE', 'SHIFTS'] as const).map((h) => (
                <MenuItem key={h} value={h}>
                  {HOURS_SOURCE_LABEL[h]}
                </MenuItem>
              ))}
            </TextField>
            <TextField label="En az çalışma (saat)" value={minHours} onChange={(e) => setMinHours(e.target.value)} inputMode="decimal" sx={{ flex: 1 }} helperText="Altındakiler paya girmez" />
          </Stack>
          <ErrorAlert error={create.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button type="submit" variant="contained" disabled={create.isPending || !poolOk || name.trim().length < 2 || !biz}>
          Hesapla
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ShareDetail({ id, onBack }: { id: string; onBack(): void }) {
  const q = useBonusShare(id);
  return (
    <>
      <Button startIcon={<ArrowBackIcon />} size="small" onClick={onBack} sx={{ mb: 1 }}>
        Prim paylaşımı
      </Button>
      {q.isPending ? <Loading label="Paylaşım yükleniyor" /> : q.isError || !q.data ? <ErrorAlert error={q.error} onRetry={() => q.refetch()} /> : <DetailBody share={q.data} onBack={onBack} />}
    </>
  );
}

function DetailBody({ share: s, onBack }: { share: BonusShareDetail; onBack(): void }) {
  const roles = useRoles();
  const draft = s.status === 'DRAFT';
  const [confirm, setConfirm] = useState<'finalize' | 'reopen' | 'archive' | null>(null);
  const act = useBonusShareMutation<'finalize' | 'reopen' | 'archive' | 'calculate'>((api, a) => (a === 'archive' ? api.delete(`/bonus/shares/${s.id}`) : api.post(`/bonus/shares/${s.id}/${a}`)));
  const lines = useBonusShareMutation<{ membershipId: string; excluded?: boolean; manualPercent?: number | null }[]>((api, l) => api.put(`/bonus/shares/${s.id}/lines`, { lines: l }));
  const settings = useBonusShareMutation<Record<string, unknown>>((api, body) => api.put(`/bonus/shares/${s.id}`, body));
  const [weights, setWeights] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(s.roleWeights).map(([k, v]) => [k, String(v).replace('.', ',')])));
  const shareRoles = useMemo(() => {
    const ids = new Set(s.lines.map((l) => l.roleId).filter((x): x is string => !!x));
    return (roles.data ?? []).filter((r) => ids.has(r.id));
  }, [roles.data, s.lines]);
  const usesRoles = s.method === 'ROLE' || s.method === 'HOURS_ROLE';
  const confirmText = {
    finalize: `Her kişinin payı personel ödemelerine "Prim paylaşımı: ${s.name}" açıklamasıyla hak ediş olarak yazılır.`,
    reopen: 'Personel ödemelerindeki hak edişler silinir (silinenlerde görünür) ve paylaşım yeniden düzenlenebilir.',
    archive: 'Taslak paylaşım listeden kalkar.',
  } as const;
  return (
    <>
      <PageHeader
        title={s.name}
        subtitle={`${fmtDate(s.periodStart)} – ${fmtDate(s.periodEnd)} · ${s.branchName ?? 'Bütün şubeler'} · ${s.methodLabel} · ${s.hoursSourceLabel}`}
        action={
          <Stack direction="row" spacing={1}>
            {draft && (
              <Button color="error" onClick={() => setConfirm('archive')}>
                Kaldır
              </Button>
            )}
            {draft && <Button onClick={() => act.mutate('calculate')}>Yeniden hesapla</Button>}
            {draft ? (
              <Button variant="contained" onClick={() => setConfirm('finalize')} disabled={s.warnings.length > 0}>
                Personel ödemelerine aktar
              </Button>
            ) : (
              <Button onClick={() => setConfirm('reopen')}>Aktarımı geri al</Button>
            )}
          </Stack>
        }
      />
      <Stack spacing={2}>
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>
          <StatTile label="Havuz" value={tl(s.poolAmount)} note={s.sourcePlanName ? `Kaynak: ${s.sourcePlanName}` : undefined} />
          <StatTile label="Dağıtılan" value={tl(s.totals.distributed)} />
          <StatTile label="Pay alan" value={s.totals.people} note={`${s.lines.length} kişi listede`} />
          <StatTile label="Toplam süre" value={hoursOf(s.totals.minutes)} />
        </Box>
        {s.warnings.map((w) => (
          <Alert key={w} severity="warning">
            {w}
          </Alert>
        ))}
        {!draft && (
          <Alert severity="success">
            {s.finalizedAt ? `${fmtDate(s.finalizedAt.slice(0, 10))} tarihinde ` : ''}
            {s.finalizedByName ?? ''} tarafından personel ödemelerine aktarıldı.
          </Alert>
        )}
        <ErrorAlert error={act.error ?? lines.error ?? settings.error} />
        {draft && usesRoles && shareRoles.length > 0 && (
          <SectionCard title="Rol katsayıları" subtitle="Tanımsız rol 1 sayılır. 0 verilen rol paya girmez.">
            <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" data-tour="prim-paylasimi-katsayi">
              {shareRoles.map((r) => (
                <TextField key={r.id} size="small" label={r.name} value={weights[r.id] ?? '1'} onChange={(e) => setWeights({ ...weights, [r.id]: e.target.value })} inputMode="decimal" sx={{ width: 140 }} />
              ))}
              <Button
                variant="outlined"
                disabled={settings.isPending}
                onClick={() => settings.mutate({ roleWeights: Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, Number(v.replace(',', '.')) || 0])) })}
              >
                Uygula
              </Button>
            </Stack>
          </SectionCard>
        )}
        <ResponsiveTable
          label="Paylar"
          rows={s.lines}
          rowKey={(l) => l.membershipId}
          card={(l) => ({
            title: l.personName,
            subtitle: l.roleName,
            amount: tl(l.amount),
            amountLabel: `%${l.share.toLocaleString('tr-TR')}`,
            fields: [{ label: 'Süre', value: hoursOf(l.minutes) }, !!l.skippedReason && { label: 'Not', value: l.skippedReason }],
            select: draft ? { checked: !l.excluded, onChange: (v) => lines.mutate([{ membershipId: l.membershipId, excluded: !v }]), label: `${l.personName} paya girsin` } : undefined,
            actions:
              draft && s.method === 'MANUAL' ? <PercentField line={l} disabled={lines.isPending} onSave={(p) => lines.mutate([{ membershipId: l.membershipId, manualPercent: p }])} /> : undefined,
          })}
        >
          <TableContainer>
            <Table size="small" aria-label="Paylar" data-tour="prim-paylasimi-paylar">
              <TableHead>
                <TableRow>
                  {draft && <TableCell padding="checkbox">Paya girer</TableCell>}
                  <TableCell>Kişi</TableCell>
                  <TableCell>Rol</TableCell>
                  <TableCell align="right">Çalışılan süre</TableCell>
                  {s.method === 'MANUAL' && <TableCell align="right">Elle yüzde</TableCell>}
                  <TableCell align="right">Pay</TableCell>
                  <TableCell align="right">Tutar</TableCell>
                  <TableCell>Not</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {s.lines.map((l) => (
                  <TableRow key={l.membershipId}>
                    {draft && (
                      <TableCell padding="checkbox">
                        <Checkbox checked={!l.excluded} disabled={lines.isPending} onChange={(e) => lines.mutate([{ membershipId: l.membershipId, excluded: !e.target.checked }])} inputProps={{ 'aria-label': `${l.personName} paya girsin` }} />
                      </TableCell>
                    )}
                    <TableCell>{l.personName}</TableCell>
                    <TableCell>{l.roleName}</TableCell>
                    <TableCell align="right">{hoursOf(l.minutes)}</TableCell>
                    {s.method === 'MANUAL' && (
                      <TableCell align="right">
                        {draft ? <PercentField line={l} disabled={lines.isPending} onSave={(p) => lines.mutate([{ membershipId: l.membershipId, manualPercent: p }])} /> : l.manualPercent !== null ? `%${l.manualPercent}` : '–'}
                      </TableCell>
                    )}
                    <TableCell align="right">%{l.share.toLocaleString('tr-TR')}</TableCell>
                    <TableCell align="right">{tl(l.amount)}</TableCell>
                    <TableCell>
                      <Typography variant="caption" color="text.secondary">
                        {l.skippedReason ?? ''}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </ResponsiveTable>
        {s.method === 'MANUAL' && s.totals.percentTotal !== null && (
          <Typography variant="body2" color={s.totals.percentTotal === 100 ? 'text.secondary' : 'error'}>
            Elle yüzdelerin toplamı: %{s.totals.percentTotal.toLocaleString('tr-TR')}
          </Typography>
        )}
        <Typography variant="caption" color="text.secondary">
          Kuruş kalanları en büyük küsurattan başlayarak dağıtılır; paylar toplamı havuza tam eşittir. İşletme sahibi paya girmez.
        </Typography>
      </Stack>
      {confirm && (
        <ConfirmDialog
          open
          title={confirm === 'finalize' ? 'Paylar aktarılsın mı?' : confirm === 'reopen' ? 'Aktarım geri alınsın mı?' : 'Paylaşım kaldırılsın mı?'}
          text={confirmText[confirm]}
          confirmLabel={confirm === 'finalize' ? 'Aktar' : confirm === 'reopen' ? 'Geri al' : 'Kaldır'}
          danger={confirm !== 'finalize'}
          busy={act.isPending}
          error={act.error}
          onClose={() => setConfirm(null)}
          onConfirm={() =>
            act.mutate(confirm, {
              onSuccess: () => {
                setConfirm(null);
                if (confirm === 'archive') onBack();
              },
            })
          }
        />
      )}
    </>
  );
}

function PercentField({ line, disabled, onSave }: { line: { personName: string; manualPercent: number | null }; disabled: boolean; onSave(p: number | null): void }) {
  const [v, setV] = useState(line.manualPercent === null ? '' : String(line.manualPercent).replace('.', ','));
  const commit = () => {
    const t = v.trim();
    const n = t === '' ? null : Number(t.replace(',', '.'));
    if (n !== null && (!Number.isFinite(n) || n < 0 || n > 100)) return;
    if (n !== line.manualPercent) onSave(n);
  };
  return (
    <TextField
      size="small"
      value={v}
      disabled={disabled}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
      inputMode="decimal"
      inputProps={{ 'aria-label': `${line.personName} yüzdesi` }}
      sx={{ width: 90 }}
    />
  );
}
