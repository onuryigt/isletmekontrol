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
  amountInput,
  kurusFromInput,
  type PlanPool,
  type TipPool,
  SHARE_METHOD_HELP,
  SHARE_METHOD_LABEL,
  type ShareMethod,
  tl,
  useBonusShare,
  useBonusShareMutation,
  useBonusShares,
  useTipPool,
} from '../../lib/bonusShare';
import { fmtDate, fmtNumber, fmtPct } from '../../lib/format';
import { useBonusPlanList, useBranches, useBusinesses, useRoles } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { useUrlParam } from './stock/common';
import { t as translate } from '../../i18n';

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
        title={translate('Prim paylaşımı')}
        subtitle={translate('Bahşiş, takım primi ya da kampanya ödülünü ekibe çalışılan saate, role ya da elle yüzdeye göre paylaştırın; payları personel ödemelerine aktarın.')}
        action={
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
            {translate('Yeni paylaşım')}
          </Button>
        }
      />
      {q.isPending ? (
        <Loading label={translate('Paylaşımlar yükleniyor')} />
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      ) : !rows.length ? (
        <EmptyState title={translate('Henüz paylaşım yok')} text={translate('Yeni paylaşım ile dönemi, havuz tutarını ve dağıtım kuralını seçin; sistem şubede çalışanları ve sürelerini kendisi bulur.')} />
      ) : (
        <ResponsiveTable
          label={translate('Paylaşımlar')}
          rows={rows}
          rowKey={(r) => r.id}
          card={(r) => ({
            title: r.name,
            subtitle: `${fmtDate(r.periodStart)} – ${fmtDate(r.periodEnd)}${r.branchName ? ` · ${r.branchName}` : ''}`,
            amount: tl(r.poolAmount),
            badge: <StatusBadge status={r.status === 'FINAL' ? 'ahead' : 'info'} label={r.status === 'FINAL' ? translate('Aktarıldı|prim') : translate('Taslak')} />,
            fields: [
              !!r.tipPool && { label: translate('Havuz'), value: translate('Tahsil edilen bahşiş') },
              { label: translate('Kural'), value: r.methodLabel },
              { label: translate('Pay alan'), value: r.people },
            ],
            onOpen: () => onOpen(r.id),
          })}
        >
          <TableContainer>
            <Table size="small" aria-label={translate('Paylaşımlar')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Ad')}</TableCell>
                  <TableCell>{translate('Dönem')}</TableCell>
                  <TableCell>{translate('Şube')}</TableCell>
                  <TableCell>{translate('Kural')}</TableCell>
                  <TableCell align="right">{translate('Havuz')}</TableCell>
                  <TableCell align="right">{translate('Pay alan')}</TableCell>
                  <TableCell>{translate('Durum')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} hover onClick={() => onOpen(r.id)} sx={{ cursor: 'pointer' }}>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>
                        {r.name}
                      </Typography>
                      {r.tipPool && (
                        <Typography variant="caption" color="text.secondary">
                          {translate('Tahsil edilen bahşiş')}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      {fmtDate(r.periodStart)} – {fmtDate(r.periodEnd)}
                    </TableCell>
                    <TableCell>{r.branchName ?? translate('Bütün şubeler')}</TableCell>
                    <TableCell>{r.methodLabel}</TableCell>
                    <TableCell align="right">{tl(r.poolAmount)}</TableCell>
                    <TableCell align="right">{r.people}</TableCell>
                    <TableCell>
                      <StatusBadge status={r.status === 'FINAL' ? 'ahead' : 'info'} label={r.status === 'FINAL' ? translate('Aktarıldı|prim') : translate('Taslak')} />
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
          tipsKnown={rows.some((r) => 'tipPool' in r)}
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

/** Tahsil edilen bahşişin özeti: tutar, dolu günler, iki kez dağıtım ve bitmemiş gün uyarısı. */
function TipPoolSummary({ tips }: { tips: TipPool }) {
  return (
    <Stack spacing={1}>
      <Box role="status">
        <Typography variant="body2" color="text.secondary">
          {translate('Bu dönemde tahsil edilen bahşiş')}
        </Typography>
        <Typography variant="h6" component="p" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {tl(tips.amount)}
        </Typography>
        {tips.cashPayout > 0 && (
          <Typography variant="body2" color="text.secondary">
            {translate('Bunun {tutar} kadarı nakit dışı alındı; ekibe kasadan nakit verilir.', { tutar: tl(tips.cashPayout) })}
          </Typography>
        )}
      </Box>
      {tips.taken.length > 0 && (
        <Alert severity="error">
          {translate('Dönemin bazı günleri başka havuzda. Dönemi değiştirin:')}
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {tips.taken.map((x) => (
              <li key={`${x.branchId}-${x.from}`}>
                {x.branchName} · {x.from === x.to ? fmtDate(x.from) : `${fmtDate(x.from)} – ${fmtDate(x.to)}`}
                {x.shareName ? ` · ${x.shareName}` : ''}
              </li>
            ))}
          </Box>
        </Alert>
      )}
      {tips.amount <= 0 && !tips.taken.length && <Alert severity="info">{translate('Bu dönemde tahsil edilmiş bahşiş yok.')}</Alert>}
      {tips.rule !== 'POOL' && (
        <Alert severity="warning">{translate('İşletmenin bahşiş kuralı "{kural}": bahşiş raporu tutarı zaten kişilere yazıyor. Aynı bahşişi iki kez dağıtmamaya dikkat edin.', { kural: tips.ruleLabel })}</Alert>
      )}
      {!tips.ended && <Alert severity="info">{translate('Son gün henüz bitmedi. Paylaşım taslak olarak açılır, gün bitince aktarabilirsiniz.')}</Alert>}
    </Stack>
  );
}

function CreateDialog({ onClose, onCreated, tipsKnown }: { onClose(): void; onCreated(id: string): void; tipsKnown: boolean }) {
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
  const [source, setSource] = useState<'MANUAL' | 'TIPS'>('MANUAL');
  const fromTips = source === 'TIPS';
  // Eski sunucu bu ucu tanımaz: yanıt gelmeden seçenek gösterilmez.
  const tips = useTipPool({ businessId: biz, branchId, from, to }, fromTips || !tipsKnown);
  const [tipsSeen, setTipsSeen] = useState(tipsKnown);
  if (tips.isSuccess && !tipsSeen) setTipsSeen(true);
  const targetPlans = [...(plans.data ?? []), ...(pastPlans.data ?? [])].filter((p) => p.businessId === biz && p.kind === 'TARGET');
  const create = useBonusShareMutation<void, { id: string }>((api) =>
    api.post<{ id: string }>('/bonus/shares', {
      businessId: biz,
      branchId: branchId || null,
      name: name.trim(),
      periodStart: from,
      periodEnd: to,
      // Bahşişte ekranda görünen tutar gider; bu arada değiştiyse sunucu kaydetmez.
      ...(fromTips ? { tipPool: true, poolAmount: tips.data?.amount } : { poolAmount: kurusFromInput(pool) }),
      method,
      hoursSource,
      minMinutes: Math.round(Number(minHours.replace(',', '.') || 0) * 60),
      sourcePlanId: fromTips ? null : planId || null,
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
      setPool(amountInput(r.amount));
      setFrom(r.periodStart);
      setTo(r.periodEnd);
      if (!name.trim()) setName(`${r.planName} · ${r.label}`);
    } catch (e) {
      setPlanError(e);
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate(undefined, { onSuccess: (r) => onCreated(r.id), onError: () => fromTips && void tips.refetch() });
  }
  const poolOk = fromTips ? tips.isSuccess && !tips.isFetching && tips.data.amount > 0 && !tips.data.taken.length : (kurusFromInput(pool) ?? 0) > 0;
  return (
    <Dialog open onClose={create.isPending ? undefined : onClose} maxWidth="sm" fullWidth component="form" onSubmit={submit}>
      <DialogTitle>{translate('Yeni prim paylaşımı')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {(businesses.data?.length ?? 0) > 1 && (
            <TextField select label={translate('İşletme')} value={biz} onChange={(e) => setBusinessId(e.target.value)}>
              {businesses.data!.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField select label={translate('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <MenuItem value="">{translate('Bütün şubeler')}</MenuItem>
            {(branches.data ?? [])
              .filter((b) => b.businessId === biz)
              .map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
          </TextField>
          {tipsSeen && (
            <TextField select label={translate('Havuzun kaynağı')} value={source} onChange={(e) => setSource(e.target.value as typeof source)} helperText={fromTips ? translate('Tutarı satış ekranında alınan bahşişten sistem hesaplar; seçilen günler başka havuza giremez.') : undefined}>
              <MenuItem value="MANUAL">{translate('Tutarı ben yazacağım')}</MenuItem>
              <MenuItem value="TIPS">{translate('Tahsil edilen bahşiş')}</MenuItem>
            </TextField>
          )}
          {!fromTips && targetPlans.length > 0 && (
            <TextField select label={translate('Havuzu prim planından al (isteğe bağlı)')} value={planId} onChange={(e) => pickPlan(e.target.value)} helperText={translate('Planın dönem sonucundaki toplam prim havuz olur; dönem de plandan gelir.')}>
              <MenuItem value="">{translate('Elle gireceğim')}</MenuItem>
              {targetPlans.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {p.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <ErrorAlert error={planError} />
          {!fromTips && planPool && !planPool.ended && <Alert severity="info">{translate('Planın dönemi henüz bitmedi; tutar şu ana kadarki sonuçtur.')}</Alert>}
          <TextField label={translate('Ad')} value={name} onChange={(e) => setName(e.target.value)} required placeholder={translate('Aralık bahşiş havuzu')} inputProps={{ maxLength: 120, minLength: 2 }} />
          <Stack direction="row" spacing={2}>
            <TextField label={translate('Başlangıç')} type="date" value={from} onChange={(e) => setFrom(e.target.value)} required InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
            <TextField label={translate('Bitiş')} type="date" value={to} onChange={(e) => setTo(e.target.value)} required InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
          </Stack>
          {fromTips && (tips.isFetching ? <Loading rows={1} /> : tips.isError ? <ErrorAlert error={tips.error} onRetry={() => void tips.refetch()} /> : from > to ? <Alert severity="warning">{translate('Bitiş, başlangıçtan önce olamaz.')}</Alert> : tips.data && <TipPoolSummary tips={tips.data} />)}
          {!fromTips && <TextField label={translate('Havuz (₺)')} value={pool} onChange={(e) => setPool(e.target.value)} required inputMode="decimal" placeholder={amountInput(1_250_000)} error={!!pool && !poolOk} />}
          <TextField select label={translate('Dağıtım kuralı')} value={method} onChange={(e) => setMethod(e.target.value as ShareMethod)} helperText={translate(SHARE_METHOD_HELP[method])}>
            {METHODS.map((m) => (
              <MenuItem key={m} value={m}>
                {translate(SHARE_METHOD_LABEL[m])}
              </MenuItem>
            ))}
          </TextField>
          <Stack direction="row" spacing={2}>
            <TextField select label={translate('Süre kaynağı')} value={hoursSource} onChange={(e) => setHoursSource(e.target.value as HoursSource)} sx={{ flex: 1 }}>
              {(['ATTENDANCE', 'SHIFTS'] as const).map((h) => (
                <MenuItem key={h} value={h}>
                  {translate(HOURS_SOURCE_LABEL[h])}
                </MenuItem>
              ))}
            </TextField>
            <TextField label={translate('En az çalışma (saat)')} value={minHours} onChange={(e) => setMinHours(e.target.value)} inputMode="decimal" sx={{ flex: 1 }} helperText={translate('Altındakiler paya girmez')} />
          </Stack>
          <ErrorAlert error={create.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending}>{translate('Vazgeç')}</Button>
        <Button type="submit" variant="contained" disabled={create.isPending || !poolOk || name.trim().length < 2 || !biz}>
          {translate('Hesapla')}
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
        {translate('Prim paylaşımı')}
      </Button>
      {q.isPending ? <Loading label={translate('Paylaşım yükleniyor')} /> : q.isError || !q.data ? <ErrorAlert error={q.error} onRetry={() => q.refetch()} /> : <DetailBody share={q.data} onBack={onBack} />}
    </>
  );
}

function DetailBody({ share: s, onBack }: { share: BonusShareDetail; onBack(): void }) {
  const roles = useRoles();
  const branches = useBranches(!!s.tips);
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
    finalize: translate('Her kişinin payı personel ödemelerine "Prim paylaşımı: {name}" açıklamasıyla hak ediş olarak yazılır.', { name: s.name }),
    reopen: translate('Personel ödemelerindeki hak edişler silinir (silinenlerde görünür) ve paylaşım yeniden düzenlenebilir.'),
    archive: translate('Taslak paylaşım listeden kalkar.'),
  } as const;
  return (
    <>
      <PageHeader
        title={s.name}
        subtitle={`${fmtDate(s.periodStart)} – ${fmtDate(s.periodEnd)} · ${s.branchName ?? translate('Bütün şubeler')} · ${s.methodLabel} · ${s.hoursSourceLabel}`}
        action={
          <Stack direction="row" spacing={1}>
            {draft && (
              <Button color="error" onClick={() => setConfirm('archive')}>
                {translate('Kaldır')}
              </Button>
            )}
            {draft && <Button onClick={() => act.mutate('calculate')}>{translate('Yeniden hesapla')}</Button>}
            {draft ? (
              <Button variant="contained" onClick={() => setConfirm('finalize')} disabled={s.warnings.length > 0 || s.tips?.ended === false}>
                {translate('Personel ödemelerine aktar')}
              </Button>
            ) : (
              <Button onClick={() => setConfirm('reopen')}>{translate('Aktarımı geri al')}</Button>
            )}
          </Stack>
        }
      />
      <Stack spacing={2}>
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>
          <StatTile label={translate('Havuz')} value={tl(s.poolAmount)} note={s.tipPool ? translate('Tahsil edilen bahşiş') : s.sourcePlanName ? translate('Kaynak: {plan}', { plan: s.sourcePlanName }) : undefined} />
          <StatTile label={translate('Dağıtılan')} value={tl(s.totals.distributed)} />
          <StatTile label={translate('Pay alan')} value={s.totals.people} note={translate('{length} kişi listede', { length: s.lines.length })} />
          <StatTile label={translate('Toplam süre')} value={hoursOf(s.totals.minutes)} />
        </Box>
        {s.warnings.map((w) => (
          <Alert key={w} severity="warning">
            {w}
          </Alert>
        ))}
        {draft && s.tips?.ended === false && <Alert severity="info">{translate('Son gün henüz bitmedi; gün bitince yeniden hesaplayıp aktarabilirsiniz.')}</Alert>}
        {s.tips && s.tips.cashPayout > 0 && (
          <Typography variant="body2" color="text.secondary">
            {translate('Bunun {tutar} kadarı nakit dışı alındı; ekibe kasadan nakit verilir.', { tutar: tl(s.tips.cashPayout) })}
          </Typography>
        )}
        {!draft && (
          <Alert severity="success">
            {s.finalizedAt
              ? translate('{tarih} tarihinde {kisi} tarafından personel ödemelerine aktarıldı.', { tarih: fmtDate(s.finalizedAt.slice(0, 10)), kisi: s.finalizedByName ?? '' })
              : translate('{kisi} tarafından personel ödemelerine aktarıldı.', { kisi: s.finalizedByName ?? '' })}
          </Alert>
        )}
        <ErrorAlert error={act.error ?? lines.error ?? settings.error} />
        {draft && usesRoles && shareRoles.length > 0 && (
          <SectionCard title={translate('Rol katsayıları')} subtitle={translate('Tanımsız rol 1 sayılır. 0 verilen rol paya girmez.')}>
            <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" data-tour="prim-paylasimi-katsayi">
              {shareRoles.map((r) => (
                <TextField key={r.id} size="small" label={r.name} value={weights[r.id] ?? '1'} onChange={(e) => setWeights({ ...weights, [r.id]: e.target.value })} inputMode="decimal" sx={{ width: 140 }} />
              ))}
              <Button
                variant="outlined"
                disabled={settings.isPending}
                onClick={() => settings.mutate({ roleWeights: Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, Number(v.replace(',', '.')) || 0])) })}
              >
                {translate('Uygula')}
              </Button>
            </Stack>
          </SectionCard>
        )}
        <ResponsiveTable
          label={translate('Paylar')}
          rows={s.lines}
          rowKey={(l) => l.membershipId}
          card={(l) => ({
            title: l.personName,
            subtitle: l.roleName,
            amount: tl(l.amount),
            amountLabel: fmtPct(l.share, 2),
            fields: [{ label: translate('Süre'), value: hoursOf(l.minutes) }, !!l.skippedReason && { label: translate('Not'), value: l.skippedReason }],
            select: draft ? { checked: !l.excluded, onChange: (v) => lines.mutate([{ membershipId: l.membershipId, excluded: !v }]), label: translate('{personName} paya girsin', { personName: l.personName }) } : undefined,
            actions:
              draft && s.method === 'MANUAL' ? <PercentField line={l} disabled={lines.isPending} onSave={(p) => lines.mutate([{ membershipId: l.membershipId, manualPercent: p }])} /> : undefined,
          })}
        >
          <TableContainer>
            <Table size="small" aria-label={translate('Paylar')} data-tour="prim-paylasimi-paylar">
              <TableHead>
                <TableRow>
                  {draft && <TableCell padding="checkbox">{translate('Paya girer')}</TableCell>}
                  <TableCell>{translate('Kişi')}</TableCell>
                  <TableCell>{translate('Rol')}</TableCell>
                  <TableCell align="right">{translate('Çalışılan süre')}</TableCell>
                  {s.method === 'MANUAL' && <TableCell align="right">{translate('Elle yüzde')}</TableCell>}
                  <TableCell align="right">{translate('Pay')}</TableCell>
                  <TableCell align="right">{translate('Tutar')}</TableCell>
                  <TableCell>{translate('Not')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {s.lines.map((l) => (
                  <TableRow key={l.membershipId}>
                    {draft && (
                      <TableCell padding="checkbox">
                        <Checkbox checked={!l.excluded} disabled={lines.isPending} onChange={(e) => lines.mutate([{ membershipId: l.membershipId, excluded: !e.target.checked }])} inputProps={{ 'aria-label': translate('{personName} paya girsin', { personName: l.personName }) }} />
                      </TableCell>
                    )}
                    <TableCell>{l.personName}</TableCell>
                    <TableCell>{l.roleName}</TableCell>
                    <TableCell align="right">{hoursOf(l.minutes)}</TableCell>
                    {s.method === 'MANUAL' && (
                      <TableCell align="right">
                        {draft ? <PercentField line={l} disabled={lines.isPending} onSave={(p) => lines.mutate([{ membershipId: l.membershipId, manualPercent: p }])} /> : l.manualPercent !== null ? fmtPct(l.manualPercent, 3) : '–'}
                      </TableCell>
                    )}
                    <TableCell align="right">{fmtPct(l.share, 2)}</TableCell>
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
            {translate('Elle yüzdelerin toplamı: %{oran}', { oran: fmtNumber(s.totals.percentTotal) })}
          </Typography>
        )}
        {!!s.tips?.days.length && (
          <SectionCard title={translate('Günlere göre bahşiş')}>
            {s.tips.days.map((d) => (
              <Stack key={`${d.branchId}-${d.businessDate}`} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.25 }}>
                <Typography variant="body2">
                  {fmtDate(d.businessDate)}
                  {s.branchId ? '' : ` · ${branches.data?.find((b) => b.id === d.branchId)?.name ?? ''}`}
                </Typography>
                <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {tl(d.amount)}
                </Typography>
              </Stack>
            ))}
          </SectionCard>
        )}
        <Typography variant="caption" color="text.secondary">
          {translate('Kuruş kalanları en büyük küsurattan başlayarak dağıtılır; paylar toplamı havuza tam eşittir. İşletme sahibi paya girmez.')}
        </Typography>
      </Stack>
      {confirm && (
        <ConfirmDialog
          open
          title={confirm === 'finalize' ? translate('Paylar aktarılsın mı?') : confirm === 'reopen' ? translate('Aktarım geri alınsın mı?') : translate('Paylaşım kaldırılsın mı?')}
          text={confirmText[confirm]}
          confirmLabel={confirm === 'finalize' ? translate('Aktar') : confirm === 'reopen' ? translate('Geri al') : translate('Kaldır')}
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
      inputProps={{ 'aria-label': translate('{personName} yüzdesi', { personName: line.personName }) }}
      sx={{ width: 90 }}
    />
  );
}
