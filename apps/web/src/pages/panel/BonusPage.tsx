/**
 * Prim ve hedef, yönetici sayfası (35. aşama): planlar, dönem sonuçları,
 * hakediş ödendi işareti, elle puan. Hesap sunucuda yapılır.
 */
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Grid,
  IconButton,
  LinearProgress,
  Link,
  Menu,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { FormEvent, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';

import type { BonusMemberResult, BonusPlan, BonusPlanKind, BonusResults } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { Meter, SectionCard, StatTile, StatusBadge } from '../../components/ui';
import {
  ATTRIBUTION_LABEL,
  emptyForm,
  fmtMetric,
  fmtNum,
  fmtTl,
  formFromPlan,
  formToBody,
  KIND_LABEL,
  METRIC_LABEL,
  metricUnit,
  targetText,
  newReward,
  newRule,
  newTier,
  parseAmount,
  PERIOD_LABEL,
  PlanForm,
  tierRange,
  tierReward,
} from '../../lib/bonus';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { MODULES_PATH } from '../../lib/modules';
import { can } from '../../lib/permissions';
import { useAccountMutation, useBonusAdjustments, useBonusPlanList, useBonusResults, useBranches, useBusinesses, useMembers, useRoles } from '../../lib/queries';
import { DeletedPlanCard, PLAN_TAB_EMPTY, planRangeText, PlanStateTabs, type PlanTab, RangeFields, TargetFields } from './bonus/TargetKinds';
import { useAccess } from '../../lib/session';
import { arrangeMembers, BONUS_SORTS, type BonusSort, bonusShareOfSales, nearNextTier, nearReward, periodElapsed, projectMember, tierDistribution } from './bonusInsights';
import { BranchSelect } from './BranchFilter';
import { t as translate } from '../../i18n';

const INVALIDATE = ['bonus-plans', 'bonus-results', 'bonus-adjustments'];

export function BonusPage() {
  const [search, setSearch] = useSearchParams();
  const planId = search.get('plan');
  // Durum sekmesi adreste durur: aktif (varsayılan), gecmis, silinen (38. aşama).
  const tab: PlanTab = search.get('durum') === 'gecmis' ? 'past' : search.get('durum') === 'silinen' ? 'deleted' : 'active';
  const plans = useBonusPlanList(tab);
  const setTab = (v: PlanTab) => {
    const next = new URLSearchParams(search);
    if (v === 'active') next.delete('durum');
    else next.set('durum', v === 'past' ? 'gecmis' : 'silinen');
    setSearch(next, { replace: true });
  };
  const [creating, setCreating] = useState<BonusPlanKind | null>(null);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const open = (id: string | null) => {
    const next = new URLSearchParams(search);
    if (id) next.set('plan', id);
    else {
      next.delete('plan');
      next.delete('gun');
    }
    setSearch(next, { replace: !id });
  };

  return (
    <>
      <PageHeader
        title="Prim ve hedef"
        subtitle="Kademeli satış primi ya da puan-ödül planı kurun; personel kendi ilerlemesini telefonundan görür."
        action={
          !planId && (
            <>
              <Button variant="contained" startIcon={<AddIcon />} onClick={(e) => setMenu(e.currentTarget)}>
                Yeni plan
              </Button>
              <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
                <MenuItem
                  onClick={() => {
                    setMenu(null);
                    setCreating('TARGET');
                  }}
                >
                  <Box>
                    <Typography fontWeight={600}>Kademeli hedef primi</Typography>
                    <Typography variant="body2" color="text.secondary">
                      Genel, ürün, kategori ya da ödeme tipi hedefine göre kademeli prim
                    </Typography>
                  </Box>
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    setMenu(null);
                    setCreating('POINTS');
                  }}
                >
                  <Box>
                    <Typography fontWeight={600}>Puan ve ödül</Typography>
                    <Typography variant="body2" color="text.secondary">
                      Satılan ürün ve tamamlanan görevle puan, eşikte ödül
                    </Typography>
                  </Box>
                </MenuItem>
              </Menu>
            </>
          )
        }
      />
      <ErrorAlert error={plans.error} />
      {!planId && <PlanStateTabs value={tab} onChange={setTab} />}
      {planId ? (
        <PlanDetail id={planId} onBack={() => open(null)} />
      ) : plans.isPending ? (
        <Loading />
      ) : tab !== 'active' && (!plans.data || plans.data.length === 0) ? (
        <EmptyState title={PLAN_TAB_EMPTY[tab].title} text={PLAN_TAB_EMPTY[tab].text} />
      ) : !plans.data || plans.data.length === 0 ? (
        <EmptyState
          title="Henüz prim planı yok"
          text="Örneğin: ayda 50.000 TL ciroyu geçen personele cironun %1'i, 100.000 TL'yi geçene %2. Ya da her latte 2 puan, 100 puana ücretsiz tatlı."
          action={
            <Button variant="outlined" onClick={() => setCreating('TARGET')}>
              İlk planı kur
            </Button>
          }
        />
      ) : (
        <Grid container spacing={2} data-tour="c-prim-planlar">
          {plans.data.map((p) => (
            <Grid key={p.id} size={{ xs: 12, md: 6 }}>
              {tab === 'deleted' ? <DeletedPlanCard plan={p} invalidate={INVALIDATE} /> : <PlanCard plan={p} onOpen={() => open(p.id)} />}
            </Grid>
          ))}
        </Grid>
      )}
      {creating && <PlanDialog kind={creating} onClose={() => setCreating(null)} onSaved={(id) => open(id)} />}
    </>
  );
}

function scopeText(p: Pick<BonusPlan, 'businessName' | 'branchName'>) {
  return p.branchName ? `${p.businessName} · ${p.branchName}` : `${p.businessName} · bütün şubeler`;
}

function PlanCard({ plan, onOpen }: { plan: BonusPlan; onOpen(): void }) {
  const c = plan.current;
  return (
    <Card sx={{ height: '100%' }}>
      <CardActionArea onClick={onOpen} sx={{ height: '100%' }}>
        <CardContent>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
            <Chip size="small" label={plan.kindLabel} color={plan.kind === 'TARGET' ? 'primary' : 'secondary'} variant="outlined" />
            <Chip size="small" label={planRangeText(plan) ?? plan.periodLabel} variant="outlined" />
            {plan.kind === 'TARGET' && plan.targetScope && plan.targetScope !== 'ALL' && <Chip size="small" label={plan.targetScopeLabel} variant="outlined" />}
          </Stack>
          <Typography variant="h6">{plan.name}</Typography>
          <Typography variant="body2" color="text.secondary">
            {scopeText(plan)}
            {plan.roleNames.length > 0 && ` · ${plan.roleNames.join(', ')}`}
          </Typography>
          {c && (
            <Stack direction="row" spacing={3} sx={{ mt: 2 }}>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  {c.label}
                </Typography>
                <Typography fontWeight={700}>
                  {plan.kind === 'TARGET' ? fmtTl(c.totalAmount) : `${c.rewardsEarned ?? 0} ödül`}
                </Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  Kişi
                </Typography>
                <Typography fontWeight={700}>{c.people}</Typography>
              </Box>
            </Stack>
          )}
          {c && <PeriodMeter start={c.periodStart} end={c.periodEnd} ended={plan.state === 'PAST'} />}
          {c?.salesUnavailable && (
            <Typography variant="body2" color="warning.main" sx={{ mt: 1 }}>
              {c.salesUnavailable === 'LOYALTY_MODULE_OFF' ? 'Sadakat modülü kapalı, yeni üye sayısı hesaplanmıyor.' : 'Satış modülü kapalı, satışa bağlı değer hesaplanmıyor.'}
            </Typography>
          )}
        </CardContent>
      </CardActionArea>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Plan ayrıntısı ve dönem sonuçları
// ---------------------------------------------------------------------------

function PlanDetail({ id, onBack }: { id: string; onBack(): void }) {
  const [search, setSearch] = useSearchParams();
  const day = search.get('gun') ?? undefined;
  const q = useBonusResults(id, day);
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const archive = useAccountMutation((api, _: void) => api.delete(`/bonus/plans/${id}`), INVALIDATE);
  const { data: access } = useAccess();
  const navigate = useNavigate();
  const openPerson = can(access, 'MEMBER_VIEW') ? (mid: string) => navigate(`/panel/kisiler/${mid}`) : undefined;
  const setDay = (d: string | null) => {
    const next = new URLSearchParams(search);
    if (d) next.set('gun', d);
    else next.delete('gun');
    setSearch(next, { replace: true });
  };

  if (q.isPending) return <Loading />;
  if (!q.data)
    return (
      <>
        <Button startIcon={<ArrowBackIcon />} onClick={onBack} sx={{ mb: 2 }}>
          Planlar
        </Button>
        <ErrorAlert error={q.error} />
      </>
    );
  const r = q.data;
  const p = r.plan;
  const elapsed = periodElapsed(r.period);

  return (
    <>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <Button startIcon={<ArrowBackIcon />} onClick={onBack} sx={{ alignSelf: 'flex-start' }}>
          Planlar
        </Button>
        <Stack direction="row" spacing={1}>
          {p.kind === 'POINTS' && (
            <Button variant="outlined" onClick={() => setAdjusting(true)}>
              Elle puan ver
            </Button>
          )}
          <Button variant="outlined" startIcon={<EditIcon />} onClick={() => setEditing(true)}>
            Düzenle
          </Button>
          <Tooltip title="Planı kaldır">
            <IconButton aria-label="Planı kaldır" onClick={() => setArchiving(true)}>
              <DeleteIcon />
            </IconButton>
          </Tooltip>
        </Stack>
      </Stack>

      <Card sx={{ mb: 2 }}>
        <CardContent>
          <Typography variant="h6">{p.name}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {p.kindLabel} · {p.periodLabel} · {scopeText(p)}
            {p.roleNames.length > 0 && ` · ${p.roleNames.join(', ')}`}
          </Typography>
          <PlanRules plan={p} />
        </CardContent>
      </Card>

      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }}>
        <IconButton aria-label="Önceki dönem" disabled={!r.previous} onClick={() => r.previous && setDay(r.previous)}>
          <ChevronLeftIcon />
        </IconButton>
        <Typography fontWeight={600} sx={{ minWidth: 180, textAlign: 'center' }}>
          {r.period.label}
        </Typography>
        <IconButton aria-label="Sonraki dönem" disabled={!r.next} onClick={() => r.next && setDay(r.period.current ? null : r.next)}>
          <ChevronRightIcon />
        </IconButton>
        {r.period.current ? (
          <Chip size="small" color="info" label="Devam ediyor" />
        ) : (
          <Chip size="small" label="Dönem bitti" />
        )}
        {!r.period.ended && (
          <Box sx={{ flex: 1, maxWidth: 260, ml: 1 }}>
            <PeriodMeter start={r.period.start} end={r.period.end} ended={r.period.ended} />
          </Box>
        )}
      </Stack>

      {r.salesUnavailable && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {r.salesUnavailableText} <RouterLink to={MODULES_PATH}>Modüller</RouterLink>
        </Alert>
      )}
      {!r.period.ended && (
        <Alert severity="info" variant="outlined" sx={{ mb: 2 }}>
          Dönem sürüyor; değerler gelen satışla güncellenir. Hakediş dönem bitince ödendi işaretlenir.
        </Alert>
      )}

      <Totals r={r} elapsed={elapsed} />
      {r.members.length > 0 && <NearCard r={r} openPerson={openPerson} />}
      {r.members.length === 0 ? (
        <EmptyState title="Bu planda kimse yok" text="Planın şubesinde çalışan ve seçili rollerdeki kişiler burada görünür." />
      ) : p.kind === 'TARGET' ? (
        <TargetTable r={r} elapsed={elapsed} openPerson={openPerson} />
      ) : (
        <PointsTable r={r} openPerson={openPerson} />
      )}
      {r.unattributed ? (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          Mesaide kimse yokken yapılan satışlar kimseye yazılmadı: {p.kind === 'TARGET' ? fmtMetric(p.metric, r.unattributed) : `${fmtNum(r.unattributed)} puan`}.
          Giriş-çıkış kayıtları eksik olabilir.
        </Typography>
      ) : null}
      {p.kind === 'POINTS' && <Adjustments planId={id} day={day} />}

      {editing && <PlanDialog kind={p.kind} plan={p} onClose={() => setEditing(false)} />}
      {adjusting && <AdjustDialog r={r} onClose={() => setAdjusting(false)} />}
      <ConfirmDialog
        open={archiving}
        title="Planı kaldır"
        text={`"${p.name}" kaldırılsın mı? Personel artık bu planı görmez; ödendi kayıtları saklanır.`}
        confirmLabel="Kaldır"
        danger
        busy={archive.isPending}
        error={archive.error}
        onClose={() => setArchiving(false)}
        onConfirm={() => archive.mutate(undefined, { onSuccess: onBack })}
      />
    </>
  );
}

function PlanRules({ plan: p }: { plan: BonusPlan }) {
  if (p.kind === 'TARGET')
    return (
      <Stack spacing={0.5}>
        <Typography variant="body2">
          <b>Ölçülen:</b> {targetText(p)}{p.metric === 'LOYALTY_MEMBERS' || p.metric === 'SUBSCRIPTIONS' ? '' : ` · ${ATTRIBUTION_LABEL[p.attribution]}`}
        </Typography>
        {p.tiers.map((t, i) => (
          <Typography variant="body2" key={i}>
            <b>{i + 1}. kademe:</b> {tierRange(p.metric, t)} → {tierReward(p.metric, t)}
          </Typography>
        ))}
        <Typography variant="caption" color="text.secondary">
          Ulaşılan kademenin oranı dönemin tamamına uygulanır.
        </Typography>
      </Stack>
    );
  return (
    <Stack spacing={0.5}>
      {p.pointsPerTask > 0 && (
        <Typography variant="body2">
          <b>Görev:</b> tamamlanan her görev {p.pointsPerTask} puan
        </Typography>
      )}
      {p.productPoints.map((r, i) => (
        <Typography variant="body2" key={i}>
          <b>{r.match.join(', ')}:</b> her biri {fmtNum(r.points)} puan
        </Typography>
      ))}
      <Typography variant="body2">
        <b>Ödüller:</b> {p.rewards.map((r) => `${r.points} puan → ${r.label}`).join(' · ')}
      </Typography>
      {p.productPoints.length > 0 && (
        <Typography variant="caption" color="text.secondary">
          Ürün puanı: {ATTRIBUTION_LABEL[p.attribution].toLocaleLowerCase('tr')}.
        </Typography>
      )}
    </Stack>
  );
}

/** "Dönemin %40'ı geçti" çubuğu. */
function PeriodMeter({ start, end, ended }: { start: string; end: string; ended: boolean }) {
  const e = periodElapsed({ start, end, ended });
  const pct = Math.round(e * 100);
  return (
    <Box sx={{ mt: 1.5 }}>
      <Meter value={pct} max={100} label={`Dönemin %${pct}'i geçti`} height={6} />
      <Typography variant="caption" color="text.secondary">
        Dönemin %{pct}'i geçti
      </Typography>
    </Box>
  );
}

function Totals({ r, elapsed }: { r: BonusResults; elapsed: number }) {
  const m = r.members;
  if (r.plan.kind === 'TARGET') {
    const inTier = m.filter((x) => (x.tierIndex ?? -1) >= 0).length;
    const share = bonusShareOfSales(r);
    const projected = r.period.ended
      ? null
      : m.reduce<number | null>((a, x) => {
          const pr = projectMember(x, r.plan.metric, r.plan.tiers, elapsed);
          return pr ? (a ?? 0) + pr.amount : a;
        }, null);
    const unpaid = r.totals.unpaid ?? 0;
    return (
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Kişi" value={String(r.totals.people)} note={`${inTier} kişi bir kademeye ulaştı`} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile
            label="Toplam prim"
            value={fmtTl(r.totals.amount)}
            note={[share !== null ? `personele yazılan cironun %${share.toLocaleString('tr-TR')}'i` : null, projected !== null ? `bu hızla dönem sonunda ${fmtTl(projected)}` : null]
              .filter(Boolean)
              .join(' · ') || undefined}
          />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Ödendi" value={fmtTl(r.totals.paid)} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile
            label="Ödenecek"
            value={fmtTl(r.totals.unpaid)}
            note={unpaid > 0 ? r.period.ended ? <StatusBadge status="behind" label="Ödenmeyi bekliyor" /> : 'dönem bitince ödenir' : 'bekleyen yok'}
          />
        </Grid>
      </Grid>
    );
  }
  const earned = r.totals.rewardsEarned ?? 0;
  const given = r.totals.rewardsGiven ?? 0;
  const best = m.reduce<BonusMemberResult | null>((a, x) => ((x.value ?? 0) > (a?.value ?? 0) ? x : a), null);
  return (
    <Grid container spacing={2} sx={{ mb: 2 }}>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label="Kişi" value={String(r.totals.people)} note={best && (best.value ?? 0) > 0 ? `en çok ${best.name}, ${fmtNum(best.value)} puan` : undefined} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label="Kazanılan ödül" value={String(earned)} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label="Verilen ödül" value={String(given)} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile
          label="Verilecek ödül"
          value={String(Math.max(0, earned - given))}
          note={earned > given ? r.period.ended ? <StatusBadge status="behind" label="Verilmeyi bekliyor" /> : 'dönem bitince verilir' : 'bekleyen yok'}
        />
      </Grid>
    </Grid>
  );
}

function PersonName({ id, name, openPerson }: { id: string; name: string; openPerson?: (id: string) => void }) {
  if (!openPerson) return <Typography fontWeight={600}>{name}</Typography>;
  return (
    <Link component="button" type="button" underline="hover" onClick={() => openPerson(id)} sx={{ color: 'text.primary', fontWeight: 600, textAlign: 'left', display: 'block' }}>
      {name}
    </Link>
  );
}

/** Biraz daha satışla üst kademeye / ödüle geçecek kişiler, kademe dağılımı. */
function NearCard({ r, openPerson }: { r: BonusResults; openPerson?: (id: string) => void }) {
  const target = r.plan.kind === 'TARGET';
  const near = useMemo(() => (target ? nearNextTier(r.members) : nearReward(r.members)), [r.members, target]);
  const dist = useMemo(() => (target ? tierDistribution(r.members, r.plan.tiers) : []), [r.members, r.plan.tiers, target]);
  if (near.length === 0 && dist.every((d) => d.label === 'Kademe yok' || d.count === 0)) return null;
  const title = target ? 'Üst kademeye yakın' : 'Ödüle yakın';
  return (
    <Box sx={{ mb: 2 }}>
      <SectionCard
        title={title}
        subtitle={
          r.period.ended
            ? 'Dönem bitti; bu kişiler eşiğin hemen altında kaldı.'
            : target
              ? 'Kalan tutar bir sonraki kademenin %15’inden az; biraz destekle üst kademeye geçerler.'
              : 'Kalan puan ödül eşiğinin %20’sinden az.'
        }
      >
        {target && (
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: near.length ? 2 : 0 }} aria-label="Kademe dağılımı" role="list">
            {dist.map((d) => (
              <Chip key={d.label} role="listitem" size="small" variant={d.count ? 'filled' : 'outlined'} label={`${d.label}: ${d.count} kişi`} />
            ))}
          </Stack>
        )}
        {near.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            Eşiğe yakın kimse yok.
          </Typography>
        ) : (
          <Stack spacing={1} role="list" aria-label={title}>
            {near.slice(0, 6).map((m) => (
              <Stack key={m.membershipId} role="listitem" direction="row" spacing={2} alignItems="center" justifyContent="space-between">
                <PersonName id={m.membershipId} name={m.name} openPerson={openPerson} />
                <Typography variant="body2" color="text.secondary">
                  {target
                    ? `${m.next!.index + 1}. kademeye ${fmtMetric(r.plan.metric, m.next!.remaining)}`
                    : `${m.nextReward!.label} için ${fmtNum(m.nextReward!.remaining)} puan`}
                </Typography>
              </Stack>
            ))}
          </Stack>
        )}
      </SectionCard>
    </Box>
  );
}

function MemberFilters({ q, setQ, sort, setSort, total, shown }: { q: string; setQ(v: string): void; sort: BonusSort; setSort(v: BonusSort): void; total: number; shown: number }) {
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 1.5 }}>
      <TextField size="small" label="Kişi ya da rol ara" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 220 }} />
      <TextField size="small" select label="Sırala" value={sort} onChange={(e) => setSort(e.target.value as BonusSort)} sx={{ minWidth: 200 }}>
        {BONUS_SORTS.map((o) => (
          <MenuItem key={o.value} value={o.value}>
            {o.label}
          </MenuItem>
        ))}
      </TextField>
      <Typography variant="body2" color="text.secondary">
        {shown === total ? `${total} kişi` : `${total} kişiden ${shown} tanesi`}
      </Typography>
    </Stack>
  );
}

/** Bir sonraki kademeye ilerleme çubuğu (0–100). */
function progress(m: BonusMemberResult, r: BonusResults) {
  if (m.value === null || !m.next) return m.tierIndex !== undefined && m.tierIndex >= 0 ? 100 : 0;
  const tiers = r.plan.tiers;
  const from = m.tierIndex !== undefined && m.tierIndex >= 0 ? tiers[m.tierIndex]!.min : 0;
  const span = m.next.min - from;
  return span > 0 ? Math.max(0, Math.min(100, ((m.value - from) / span) * 100)) : 0;
}

function TargetTable({ r, elapsed, openPerson }: { r: BonusResults; elapsed: number; openPerson?: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<BonusSort>('amount');
  const members = useMemo(() => arrangeMembers(r.members, q, sort, 'TARGET'), [r.members, q, sort]);
  const showProjection = !r.period.ended && r.members.some((m) => projectMember(m, r.plan.metric, r.plan.tiers, elapsed));
  const [paying, setPaying] = useState<BonusMemberResult | null>(null);
  const [unpaying, setUnpaying] = useState<{ id: string; name: string } | null>(null);
  const unpay = useAccountMutation((api, id: string) => api.delete(`/bonus/payouts/${id}`), INVALIDATE);
  const metric = r.plan.metric;
  return (
    <>
      <MemberFilters q={q} setQ={setQ} sort={sort} setSort={setSort} total={r.members.length} shown={members.length} />
      <Card>
        <TableContainer>
          <Table size="small" aria-label="Prim sonuçları">
            <TableHead>
              <TableRow>
                <TableCell sx={{ width: 40 }}>#</TableCell>
                <TableCell>Kişi</TableCell>
                <TableCell align="right">{METRIC_LABEL[metric]}</TableCell>
                <TableCell sx={{ minWidth: 180 }}>Kademe</TableCell>
                <TableCell align="right">Prim</TableCell>
                {showProjection && <TableCell align="right">Bu hızla dönem sonunda</TableCell>}
                <TableCell>Durum</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {members.map((m, i) => {
                const paid = m.payouts[0];
                const pr = showProjection ? projectMember(m, metric, r.plan.tiers, elapsed) : null;
                return (
                  <TableRow key={m.membershipId}>
                    <TableCell sx={{ color: 'text.secondary' }}>{i + 1}</TableCell>
                    <TableCell>
                      <PersonName id={m.membershipId} name={m.name} openPerson={openPerson} />
                      <Typography variant="caption" color="text.secondary">
                        {m.roleName}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">{fmtMetric(metric, m.value)}</TableCell>
                    <TableCell>
                      <Typography variant="body2">{m.tierIndex !== undefined && m.tierIndex >= 0 ? `${m.tierIndex + 1}. kademe` : 'Kademe yok'}</Typography>
                      {m.next && (
                        <>
                          <LinearProgress variant="determinate" value={progress(m, r)} sx={{ my: 0.5, borderRadius: 1 }} />
                          <Typography variant="caption" color="text.secondary">
                            {m.next.index + 1}. kademeye {fmtMetric(metric, m.next.remaining)} kaldı
                          </Typography>
                        </>
                      )}
                    </TableCell>
                    <TableCell align="right">
                      <Typography fontWeight={700}>{fmtTl(m.amount)}</Typography>
                    </TableCell>
                    {showProjection && (
                      <TableCell align="right">
                        {pr ? (
                          <Tooltip title={`Tahmini ${METRIC_LABEL[metric].toLocaleLowerCase('tr')}: ${fmtMetric(metric, pr.value)}`}>
                            <Box component="span">
                              <Typography variant="body2">{fmtTl(pr.amount)}</Typography>
                              <Typography variant="caption" color="text.secondary">
                                {pr.tierIndex >= 0 ? `${pr.tierIndex + 1}. kademe` : 'kademe yok'}
                              </Typography>
                            </Box>
                          </Tooltip>
                        ) : (
                          '–'
                        )}
                      </TableCell>
                    )}
                    <TableCell>
                      {paid ? (
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Tooltip title={`${fmtDateTime(paid.paidAt)} · ${paid.paidByName}${paid.note ? ` · ${paid.note}` : ''}`}>
                            <Chip size="small" color="success" label={`Ödendi ${fmtTl(paid.amount)}`} />
                          </Tooltip>
                          <Button size="small" onClick={() => setUnpaying({ id: paid.id, name: m.name })}>
                            Geri al
                          </Button>
                        </Stack>
                      ) : (m.amount ?? 0) > 0 ? (
                        r.period.ended ? (
                          <Button size="small" variant="outlined" onClick={() => setPaying(m)}>
                            Ödendi işaretle
                          </Button>
                        ) : (
                          <Chip size="small" variant="outlined" label="Dönem sürüyor" />
                        )
                      ) : (
                        <Typography variant="body2" color="text.secondary">
                          –
                        </Typography>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </Card>
      {paying && <PayDialog r={r} m={paying} onClose={() => setPaying(null)} />}
      <ConfirmDialog
        open={!!unpaying}
        title="Ödendi işaretini kaldır"
        text={`${unpaying?.name ?? ''} için ödendi kaydı silinsin mi? Hakediş yeniden ödenecek görünür.`}
        confirmLabel="Kaldır"
        busy={unpay.isPending}
        error={unpay.error}
        onClose={() => setUnpaying(null)}
        onConfirm={() => unpaying && unpay.mutate(unpaying.id, { onSuccess: () => setUnpaying(null) })}
      />
    </>
  );
}

function PointsTable({ r, openPerson }: { r: BonusResults; openPerson?: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<BonusSort>('amount');
  const members = useMemo(() => arrangeMembers(r.members, q, sort, 'POINTS'), [r.members, q, sort]);
  const [unpaying, setUnpaying] = useState<{ id: string; name: string; label: string } | null>(null);
  const give = useAccountMutation(
    (api, v: { membershipId: string; rewardPoints: number }) => api.post('/bonus/payouts', { planId: r.plan.id, periodStart: r.period.start, ...v }),
    INVALIDATE,
  );
  const unpay = useAccountMutation((api, id: string) => api.delete(`/bonus/payouts/${id}`), INVALIDATE);
  return (
    <>
      <ErrorAlert error={give.error} />
      <MemberFilters q={q} setQ={setQ} sort={sort} setSort={setSort} total={r.members.length} shown={members.length} />
      <Card>
        <TableContainer>
          <Table size="small" aria-label="Puan sonuçları">
            <TableHead>
              <TableRow>
                <TableCell sx={{ width: 40 }}>#</TableCell>
                <TableCell>Kişi</TableCell>
                <TableCell align="right">Ürün</TableCell>
                <TableCell align="right">Görev</TableCell>
                <TableCell align="right">Elle</TableCell>
                <TableCell align="right">Toplam</TableCell>
                <TableCell>Ödüller</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {members.map((m, i) => {
                const given = new Map(m.payouts.map((x) => [x.rewardPoints, x]));
                return (
                  <TableRow key={m.membershipId}>
                    <TableCell sx={{ color: 'text.secondary' }}>{i + 1}</TableCell>
                    <TableCell>
                      <PersonName id={m.membershipId} name={m.name} openPerson={openPerson} />
                      <Typography variant="caption" color="text.secondary">
                        {m.roleName}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">{fmtNum(m.salesPoints)}</TableCell>
                    <TableCell align="right">{fmtNum(m.taskPoints)}</TableCell>
                    <TableCell align="right">{fmtNum(m.manualPoints)}</TableCell>
                    <TableCell align="right">
                      <Typography fontWeight={700}>{fmtNum(m.value)}</Typography>
                    </TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                        {(m.rewardsEarned ?? []).map((rw) => {
                          const g = given.get(rw.points);
                          return g ? (
                            <Chip
                              key={rw.points}
                              size="small"
                              color="success"
                              label={`${rw.label}: verildi`}
                              onDelete={() => setUnpaying({ id: g.id, name: m.name, label: rw.label })}
                            />
                          ) : r.period.ended ? (
                            <Chip
                              key={rw.points}
                              size="small"
                              color="secondary"
                              variant="outlined"
                              label={`${rw.label}: verildi işaretle`}
                              disabled={give.isPending}
                              onClick={() => give.mutate({ membershipId: m.membershipId, rewardPoints: rw.points })}
                            />
                          ) : (
                            <Chip key={rw.points} size="small" color="secondary" variant="outlined" label={`${rw.label} kazanıldı`} />
                          );
                        })}
                        {m.nextReward && (
                          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>
                            {m.nextReward.label}: {fmtNum(m.nextReward.remaining)} puan kaldı
                          </Typography>
                        )}
                      </Stack>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </Card>
      <ConfirmDialog
        open={!!unpaying}
        title="Verildi işaretini kaldır"
        text={`${unpaying?.name ?? ''} için "${unpaying?.label ?? ''}" verildi kaydı silinsin mi?`}
        confirmLabel="Kaldır"
        busy={unpay.isPending}
        error={unpay.error}
        onClose={() => setUnpaying(null)}
        onConfirm={() => unpaying && unpay.mutate(unpaying.id, { onSuccess: () => setUnpaying(null) })}
      />
    </>
  );
}

function PayDialog({ r, m, onClose }: { r: BonusResults; m: BonusMemberResult; onClose(): void }) {
  const [note, setNote] = useState('');
  const pay = useAccountMutation(
    (api, _: void) => api.post('/bonus/payouts', { planId: r.plan.id, membershipId: m.membershipId, periodStart: r.period.start, note: note.trim() || undefined }),
    INVALIDATE,
  );
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Ödendi işaretle</DialogTitle>
      <DialogContent>
        <ErrorAlert error={pay.error} />
        <Typography sx={{ mb: 2 }}>
          {m.name} · {r.period.label}: <b>{fmtTl(m.amount)}</b>
        </Typography>
        <TextField label="Not (isteğe bağlı)" placeholder="ör. maaşla birlikte ödendi" value={note} onChange={(e) => setNote(e.target.value)} fullWidth />
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          Bu yalnızca kayıttır; para gönderilmez. Tutar bu haliyle saklanır.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={pay.isPending} onClick={() => pay.mutate(undefined, { onSuccess: onClose })}>
          Ödendi
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function AdjustDialog({ r, onClose }: { r: BonusResults; onClose(): void }) {
  const [membershipId, setMembershipId] = useState(r.members[0]?.membershipId ?? '');
  const [points, setPoints] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Geçmiş dönemde puan dönemin son gününe yazılır.
  const businessDate = r.period.current ? undefined : r.period.end;
  const save = useAccountMutation((api, body: object) => api.post(`/bonus/plans/${r.plan.id}/points`, body), INVALIDATE);
  function submit(e: FormEvent) {
    e.preventDefault();
    const raw = points.trim().replace(/\s/g, '');
    const n = /^[-−]?\d+$/.test(raw) ? Number(raw.replace('−', '-')) : Number.NaN;
    if (!Number.isInteger(n) || n === 0) return setError('Puan sıfırdan farklı bir tam sayı olmalı (düşmek için eksi yazın).');
    if (reason.trim().length < 3) return setError('Nedenini kısaca yazın.');
    setError(null);
    save.mutate({ membershipId, points: n, reason: reason.trim(), businessDate }, { onSuccess: onClose });
  }
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit}>
        <DialogTitle>Elle puan ver</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          {error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {error}
            </Alert>
          )}
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="Kişi" value={membershipId} onChange={(e) => setMembershipId(e.target.value)} required>
              {r.members.map((m) => (
                <MenuItem key={m.membershipId} value={m.membershipId}>
                  {m.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField label="Puan" value={points} onChange={(e) => setPoints(e.target.value)} helperText="Düşmek için eksi yazın (ör. -10)." required />
            <TextField label="Neden" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="ör. müşteri övgüsü" required />
            <Typography variant="caption" color="text.secondary">
              {r.period.label} dönemine yazılır.
            </Typography>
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

function Adjustments({ planId, day }: { planId: string; day?: string }) {
  const q = useBonusAdjustments(planId, day);
  if (!q.data || q.data.length === 0) return null;
  return (
    <Box sx={{ mt: 3 }}>
      <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>
        Elle verilen puanlar
      </Typography>
      <Card>
        {q.data.map((a, i) => (
          <Box key={a.id}>
            {i > 0 && <Divider />}
            <Stack direction="row" justifyContent="space-between" sx={{ px: 2, py: 1.25 }}>
              <Box>
                <Typography variant="body2" fontWeight={600}>
                  {a.name}: {a.points > 0 ? `+${a.points}` : a.points} puan
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {a.reason} · {fmtDate(a.businessDate)} · {a.createdByName}
                </Typography>
              </Box>
            </Stack>
          </Box>
        ))}
      </Card>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Plan formu
// ---------------------------------------------------------------------------

function PlanDialog({ kind, plan, onClose, onSaved }: { kind: BonusPlanKind; plan?: BonusPlan; onClose(): void; onSaved?(id: string): void }) {
  const businesses = useBusinesses();
  const branches = useBranches();
  const roles = useRoles();
  const members = useMembers();
  const [f, setF] = useState<PlanForm>(() => (plan ? formFromPlan(plan) : emptyForm(kind, '')));
  const [error, setError] = useState<string | null>(null);
  const businessId = f.businessId || businesses.data?.[0]?.id || '';
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (plan ? api.put<BonusPlan>(`/bonus/plans/${plan.id}`, body) : api.post<BonusPlan>('/bonus/plans', body)),
    INVALIDATE,
  );
  const set = (patch: Partial<PlanForm>) => setF((x) => ({ ...x, ...patch }));
  const branchList = (branches.data ?? []).filter((b) => b.businessId === businessId);
  const staffRoles = (roles.data ?? []).filter((r) => !r.isOwner);
  const people = (members.data ?? []).filter((m) => m.status === 'ACTIVE');

  function submit(e: FormEvent) {
    e.preventDefault();
    const r = formToBody({ ...f, businessId }, plan ? 'update' : 'create');
    if (r.error) return setError(r.error);
    setError(null);
    save.mutate(r.body!, {
      onSuccess: (saved) => {
        onClose();
        if (!plan && saved) onSaved?.(saved.id);
      },
    });
  }

  const setTier = (i: number, patch: Partial<PlanForm['tiers'][number]>) => set({ tiers: f.tiers.map((t, j) => (j === i ? { ...t, ...patch } : t)) });
  const setRule = (i: number, patch: Partial<PlanForm['rules'][number]>) => set({ rules: f.rules.map((t, j) => (j === i ? { ...t, ...patch } : t)) });
  const setReward = (i: number, patch: Partial<PlanForm['rewards'][number]>) => set({ rewards: f.rewards.map((t, j) => (j === i ? { ...t, ...patch } : t)) });
  const unit = metricUnit(f.metric);
  const membersTarget = kind === 'TARGET' && f.metric === 'LOYALTY_MEMBERS';
  const subsTarget = kind === 'TARGET' && f.metric === 'SUBSCRIPTIONS';

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{plan ? 'Planı düzenle' : `Yeni plan: ${KIND_LABEL[kind]}`}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          {error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {error}
            </Alert>
          )}
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Plan adı" value={f.name} onChange={(e) => set({ name: e.target.value })} required placeholder={kind === 'TARGET' ? 'ör. Aylık ciro primi' : 'ör. Kahve puanı'} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              {!plan && (businesses.data?.length ?? 0) > 1 && (
                <TextField select label="İşletme" value={businessId} onChange={(e) => set({ businessId: e.target.value, branchId: '' })} sx={{ minWidth: 200 }}>
                  {businesses.data!.map((b) => (
                    <MenuItem key={b.id} value={b.id}>
                      {b.name}
                    </MenuItem>
                  ))}
                </TextField>
              )}
              <BranchSelect branches={branchList} businesses={businesses.data ?? []} value={f.branchId} onChange={(v) => set({ branchId: v })} allLabel="Bütün şubeler" />
              <TextField select label="Dönem" value={f.period} onChange={(e) => set({ period: e.target.value as PlanForm['period'] })} sx={{ minWidth: 140 }}>
                {(kind === 'TARGET' ? (['WEEKLY', 'MONTHLY', 'CUSTOM'] as const) : (['WEEKLY', 'MONTHLY'] as const)).map((k) => (
                  <MenuItem key={k} value={k}>
                    {PERIOD_LABEL[k]}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            <RangeFields f={f} set={set} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                select
                label="Roller (pozisyon)"
                value={f.roleIds}
                onChange={(e) => set({ roleIds: (typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value) as string[] })}
                slotProps={{ select: { multiple: true, renderValue: (v) => ((v as string[]).length ? (v as string[]).map((id) => staffRoles.find((r) => r.id === id)?.name ?? '').join(', ') : 'Hepsi') } }}
                helperText="Boş: şubedeki herkes"
                fullWidth
              >
                {staffRoles.map((r) => (
                  <MenuItem key={r.id} value={r.id}>
                    {r.name}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                label="Yalnızca bu kişiler"
                value={f.memberIds}
                onChange={(e) => set({ memberIds: (typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value) as string[] })}
                slotProps={{ select: { multiple: true, renderValue: (v) => ((v as string[]).length ? `${(v as string[]).length} kişi` : 'Hepsi') } }}
                helperText="Boş: rol ve şubeye uyan herkes"
                fullWidth
              >
                {people.map((m) => (
                  <MenuItem key={m.id} value={m.id}>
                    {m.user.fullName} · {m.role.name}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>

            <TextField
              select
              label={membersTarget ? 'Üye kime yazılır' : subsTarget ? translate('Abonelik satışı kime yazılır') : 'Satış kime yazılır'}
              value={f.attribution}
              onChange={(e) => set({ attribution: e.target.value as PlanForm['attribution'] })}
              helperText={
                membersTarget
                  ? 'Kaydedene: yeni üye kaydı açan kişiye yazılır. Şube toplamı: üyeliğin açıldığı şubedeki üyeler o şubedeki herkese sayılır; şubesi bilinmeyen eski üyeler sayılmaz.'
                  : subsTarget
                    ? translate('Kişiye: abonelik ürünü satışı satışı yapana, yeni üye kaydedene yazılır. Şube toplamı: şubenin abonelik satışı ve şubede açılan üyeler herkese sayılır.')
                    : 'Kasa garson bilgisi göndermediği için satış, giriş-çıkış kayıtlarına göre dağıtılır.'
              }
            >
              {(['SHIFT', 'BRANCH'] as const).map((k) => (
                <MenuItem key={k} value={k}>
                  {membersTarget
                    ? k === 'SHIFT'
                      ? 'Üyeyi kaydeden kişiye'
                      : 'Üyeliğin açıldığı şubenin toplamı herkese (takım hedefi)'
                    : subsTarget
                      ? k === 'SHIFT'
                        ? translate('Satana ve üyeyi kaydedene')
                        : translate('Şubenin toplamı herkese (takım hedefi)')
                      : ATTRIBUTION_LABEL[k]}
                </MenuItem>
              ))}
            </TextField>

            {kind === 'TARGET' ? (
              <>
                <Divider />
                <TargetFields f={f} set={set} />
                <Typography variant="subtitle2">Kademeler</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: -1.5 }}>
                  Ulaşılan kademenin oranı dönemin tamamına uygulanır. {f.metric === 'REVENUE' ? 'Oran yüzde olarak.' : `Oran ${unit} başına TL olarak.`}
                </Typography>
                {f.tiers.map((t, i) => (
                  <Stack key={t.key} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                    <Typography sx={{ minWidth: 72 }} variant="body2" fontWeight={600}>
                      {i + 1}. kademe
                    </Typography>
                    <TextField size="small" label={`En az (${unit})`} value={t.min} onChange={(e) => setTier(i, { min: e.target.value })} inputProps={{ inputMode: 'decimal' }} />
                    <TextField size="small" label={`En çok (${unit})`} value={t.max} onChange={(e) => setTier(i, { max: e.target.value })} placeholder="sınırsız" inputProps={{ inputMode: 'decimal' }} />
                    <TextField size="small" label={f.metric === 'REVENUE' ? 'Oran (%)' : `${unit} başına TL`} value={t.rate} onChange={(e) => setTier(i, { rate: e.target.value })} inputProps={{ inputMode: 'decimal' }} />
                    <TextField size="small" label="Sabit prim (TL)" value={t.fixed} onChange={(e) => setTier(i, { fixed: e.target.value })} inputProps={{ inputMode: 'decimal' }} />
                    <IconButton aria-label={`${i + 1}. kademeyi sil`} disabled={f.tiers.length === 1} onClick={() => set({ tiers: f.tiers.filter((_, j) => j !== i) })}>
                      <DeleteIcon />
                    </IconButton>
                  </Stack>
                ))}
                <Button
                  startIcon={<AddIcon />}
                  sx={{ alignSelf: 'flex-start' }}
                  disabled={f.tiers.length >= 10}
                  onClick={() => {
                    const last = f.tiers[f.tiers.length - 1];
                    const lastMax = last ? parseAmount(last.max) : null;
                    set({ tiers: [...f.tiers, newTier({ min: lastMax && !Number.isNaN(lastMax) ? last!.max : '' })] });
                  }}
                >
                  Kademe ekle
                </Button>
              </>
            ) : (
              <>
                <Divider />
                <TextField
                  label="Tamamlanan görev başına puan"
                  value={f.pointsPerTask}
                  onChange={(e) => set({ pointsPerTask: e.target.value })}
                  inputProps={{ inputMode: 'numeric' }}
                  helperText="0 ya da boş: görevden puan yok"
                />
                <Typography variant="subtitle2">Ürün puanları</Typography>
                {f.rules.map((r, i) => (
                  <Stack key={r.key} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                    <TextField size="small" label="Ürünler" value={r.match} onChange={(e) => setRule(i, { match: e.target.value })} placeholder="ör. latte, cappuccino" sx={{ flex: 2 }} />
                    <TextField size="small" label="Adet başına puan" value={r.points} onChange={(e) => setRule(i, { points: e.target.value })} inputProps={{ inputMode: 'decimal' }} sx={{ flex: 1 }} />
                    <IconButton aria-label={`${i + 1}. ürün kuralını sil`} onClick={() => set({ rules: f.rules.filter((_, j) => j !== i) })}>
                      <DeleteIcon />
                    </IconButton>
                  </Stack>
                ))}
                <Button startIcon={<AddIcon />} sx={{ alignSelf: 'flex-start' }} disabled={f.rules.length >= 20} onClick={() => set({ rules: [...f.rules, newRule()] })}>
                  Ürün puanı ekle
                </Button>
                <Typography variant="subtitle2">Ödül eşikleri</Typography>
                {f.rewards.map((r, i) => (
                  <Stack key={r.key} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                    <TextField size="small" label="Puan" value={r.points} onChange={(e) => setReward(i, { points: e.target.value })} inputProps={{ inputMode: 'numeric' }} sx={{ flex: 1 }} />
                    <TextField size="small" label="Ödül" value={r.label} onChange={(e) => setReward(i, { label: e.target.value })} placeholder="ör. ücretsiz kahve" sx={{ flex: 2 }} />
                    <IconButton aria-label={`${i + 1}. ödülü sil`} disabled={f.rewards.length === 1} onClick={() => set({ rewards: f.rewards.filter((_, j) => j !== i) })}>
                      <DeleteIcon />
                    </IconButton>
                  </Stack>
                ))}
                <Button startIcon={<AddIcon />} sx={{ alignSelf: 'flex-start' }} disabled={f.rewards.length >= 10} onClick={() => set({ rewards: [...f.rewards, newReward()] })}>
                  Ödül ekle
                </Button>
              </>
            )}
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
