/**
 * Prim ve hedef, yönetici sayfası (35. aşama): planlar, dönem sonuçları,
 * hakediş ödendi işareti, elle puan. Hesap sunucuda yapılır.
 */
import { useSafePost } from '../../lib/safePost';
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
import { fmtDate, fmtDateTime, fmtNumber } from '../../lib/format';
import { MODULES_PATH } from '../../lib/modules';
import { can } from '../../lib/permissions';
import { useAccountMutation, useBonusAdjustments, useBonusPlanList, useBonusResults, useBranches, useBusinesses, useMembers, useRoles } from '../../lib/queries';
import { DeletedPlanCard, PLAN_TAB_EMPTY, planRangeText, PlanStateTabs, type PlanTab, RangeFields, TargetFields } from './bonus/TargetKinds';
import { useAccess } from '../../lib/session';
import { arrangeMembers, BONUS_SORTS, type BonusSort, bonusShareOfSales, nearNextTier, nearReward, periodElapsed, projectMember, tierDistribution } from './bonusInsights';
import { BranchSelect } from './BranchFilter';
import { readDecimal } from '../../lib/numberInput';
import { currentLocale, t as translate } from '../../i18n';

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
        title={translate('Prim ve hedef')}
        subtitle={translate('Kademeli satış primi ya da puan-ödül planı kurun; personel kendi ilerlemesini telefonundan görür.')}
        action={
          !planId && (
            <>
              <Button variant="contained" startIcon={<AddIcon />} onClick={(e) => setMenu(e.currentTarget)}>
                {translate('Yeni plan')}
              </Button>
              <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)}>
                <MenuItem
                  onClick={() => {
                    setMenu(null);
                    setCreating('TARGET');
                  }}
                >
                  <Box>
                    <Typography fontWeight={600}>{translate('Kademeli hedef primi')}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {translate('Genel, ürün, kategori ya da ödeme tipi hedefine göre kademeli prim')}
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
                    <Typography fontWeight={600}>{translate('Puan ve ödül')}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {translate('Satılan ürün ve tamamlanan görevle puan, eşikte ödül')}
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
          title={translate('Henüz prim planı yok')}
          text={translate('Örneğin: ayda 50.000 TL ciroyu geçen personele cironun %1\'i, 100.000 TL\'yi geçene %2. Ya da her latte 2 puan, 100 puana ücretsiz tatlı.')}
          action={
            <Button variant="outlined" onClick={() => setCreating('TARGET')}>
              {translate('İlk planı kur')}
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
  return p.branchName ? `${p.businessName} · ${p.branchName}` : translate('{businessName} · bütün şubeler', { businessName: p.businessName });
}

function PlanCard({ plan, onOpen }: { plan: BonusPlan; onOpen(): void }) {
  const c = plan.current;
  return (
    <Card sx={{ height: '100%' }}>
      <CardActionArea onClick={onOpen} sx={{ height: '100%' }}>
        <CardContent>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
            <Chip size="small" label={translate(KIND_LABEL[plan.kind])} color={plan.kind === 'TARGET' ? 'primary' : 'secondary'} variant="outlined" />
            <Chip size="small" label={planRangeText(plan) ?? translate(PERIOD_LABEL[plan.period])} variant="outlined" />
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
                  {plan.kind === 'TARGET' ? fmtTl(c.totalAmount) : translate('{n} ödül', { n: c.rewardsEarned ?? 0 })}
                </Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  {translate('Kişi')}
                </Typography>
                <Typography fontWeight={700}>{c.people}</Typography>
              </Box>
            </Stack>
          )}
          {c && <PeriodMeter today={plan.businessToday} start={c.periodStart} end={c.periodEnd} ended={plan.state === 'PAST'} />}
          {c?.salesUnavailable && (
            <Typography variant="body2" color="warning.main" sx={{ mt: 1 }}>
              {c.salesUnavailable === 'LOYALTY_MODULE_OFF' ? translate('Sadakat modülü kapalı, yeni üye sayısı hesaplanmıyor.') : translate('Satış modülü kapalı, satışa bağlı değer hesaplanmıyor.')}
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
          {translate('Planlar')}
        </Button>
        <ErrorAlert error={q.error} />
      </>
    );
  const r = q.data;
  const p = r.plan;
  const elapsed = periodElapsed(r.period, r.plan.businessToday);

  return (
    <>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <Button startIcon={<ArrowBackIcon />} onClick={onBack} sx={{ alignSelf: 'flex-start' }}>
          {translate('Planlar')}
        </Button>
        <Stack direction="row" spacing={1}>
          {p.kind === 'POINTS' && (
            <Button variant="outlined" onClick={() => setAdjusting(true)}>
              {translate('Elle puan ver')}
            </Button>
          )}
          <Button variant="outlined" startIcon={<EditIcon />} onClick={() => setEditing(true)}>
            {translate('Düzenle')}
          </Button>
          <Tooltip title={translate('Planı kaldır')}>
            <IconButton aria-label={translate('Planı kaldır')} onClick={() => setArchiving(true)}>
              <DeleteIcon />
            </IconButton>
          </Tooltip>
        </Stack>
      </Stack>

      <Card sx={{ mb: 2 }}>
        <CardContent>
          <Typography variant="h6">{p.name}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {translate(KIND_LABEL[p.kind])} · {translate(PERIOD_LABEL[p.period])} · {scopeText(p)}
            {p.roleNames.length > 0 && ` · ${p.roleNames.join(', ')}`}
          </Typography>
          <PlanRules plan={p} />
        </CardContent>
      </Card>

      <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
        <IconButton aria-label={translate('Önceki dönem')} disabled={!r.previous} onClick={() => r.previous && setDay(r.previous)}>
          <ChevronLeftIcon />
        </IconButton>
        <Typography fontWeight={600} sx={{ minWidth: 180, textAlign: 'center' }}>
          {r.period.label}
        </Typography>
        <IconButton aria-label={translate('Sonraki dönem')} disabled={!r.next} onClick={() => r.next && setDay(r.period.current ? null : r.next)}>
          <ChevronRightIcon />
        </IconButton>
        {r.period.current ? (
          <Chip size="small" color="info" label={translate('Devam ediyor')} />
        ) : (
          <Chip size="small" label={translate('Dönem bitti')} />
        )}
        {!r.period.ended && (
          <Box sx={{ flex: '1 1 160px', maxWidth: 260 }}>
            <PeriodMeter today={r.plan.businessToday} start={r.period.start} end={r.period.end} ended={r.period.ended} />
          </Box>
        )}
      </Stack>

      {r.salesUnavailable && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {r.salesUnavailableText} <RouterLink to={MODULES_PATH}>{translate('Modüller')}</RouterLink>
        </Alert>
      )}
      {!r.period.ended && (
        <Alert severity="info" variant="outlined" sx={{ mb: 2 }}>
          {translate('Dönem sürüyor; değerler gelen satışla güncellenir. Hakediş dönem bitince ödendi işaretlenir.')}
        </Alert>
      )}

      <Totals r={r} elapsed={elapsed} />
      {r.members.length > 0 && <NearCard r={r} openPerson={openPerson} />}
      {r.members.length === 0 ? (
        <EmptyState title={translate('Bu planda kimse yok')} text={translate('Planın şubesinde çalışan ve seçili rollerdeki kişiler burada görünür.')} />
      ) : p.kind === 'TARGET' ? (
        <TargetTable r={r} elapsed={elapsed} openPerson={openPerson} />
      ) : (
        <PointsTable r={r} openPerson={openPerson} />
      )}
      {r.unattributed ? (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          {translate('Mesaide kimse yokken yapılan satışlar kimseye yazılmadı: {miktar}. Giriş-çıkış kayıtları eksik olabilir.', { miktar: p.kind === 'TARGET' ? fmtMetric(p.metric, r.unattributed) : translate('{n} puan', { n: fmtNum(r.unattributed) }) })}
        </Typography>
      ) : null}
      {p.kind === 'POINTS' && <Adjustments planId={id} day={day} />}

      {editing && <PlanDialog kind={p.kind} plan={p} onClose={() => setEditing(false)} />}
      {adjusting && <AdjustDialog r={r} onClose={() => setAdjusting(false)} />}
      <ConfirmDialog
        open={archiving}
        title={translate('Planı kaldır')}
        text={translate('"{name}" kaldırılsın mı? Personel artık bu planı görmez; ödendi kayıtları saklanır.', { name: p.name })}
        confirmLabel={translate('Kaldır')}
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
          <b>{translate('Ölçülen:')}</b> {targetText(p)}{p.metric === 'LOYALTY_MEMBERS' || p.metric === 'SUBSCRIPTIONS' ? '' : ` · ${translate(ATTRIBUTION_LABEL[p.attribution])}`}
        </Typography>
        {p.tiers.map((t, i) => (
          <Typography variant="body2" key={i}>
            <b>{translate('{n}. kademe:', { n: i + 1 })}</b> {tierRange(p.metric, t)} → {tierReward(p.metric, t)}
          </Typography>
        ))}
        <Typography variant="caption" color="text.secondary">
          {translate('Ulaşılan kademenin oranı dönemin tamamına uygulanır.')}
        </Typography>
      </Stack>
    );
  return (
    <Stack spacing={0.5}>
      {p.pointsPerTask > 0 && (
        <Typography variant="body2">
          <b>{translate('Görev:')}</b>{' '}{translate('tamamlanan her görev {n} puan', { n: p.pointsPerTask })}
        </Typography>
      )}
      {p.productPoints.map((r, i) => (
        <Typography variant="body2" key={i}>
          <b>{r.match.join(', ')}:</b>{' '}{translate('her biri {n} puan', { n: fmtNum(r.points) })}
        </Typography>
      ))}
      <Typography variant="body2">
        <b>{translate('Ödüller:')}</b> {p.rewards.map((r) => translate('{n} puan → {odul}', { n: r.points, odul: r.label })).join(' · ')}
      </Typography>
      {p.productPoints.length > 0 && (
        <Typography variant="caption" color="text.secondary">
          {translate('Ürün puanı: {kural}.', { kural: translate(ATTRIBUTION_LABEL[p.attribution]).toLocaleLowerCase(currentLocale()) })}
        </Typography>
      )}
    </Stack>
  );
}

/** "Dönemin %40'ı geçti" çubuğu. */
function PeriodMeter({ start, end, ended, today }: { today: string | undefined; start: string; end: string; ended: boolean }) {
  const e = periodElapsed({ start, end, ended }, today);
  const pct = Math.round(e * 100);
  return (
    <Box sx={{ mt: 1.5 }}>
      <Meter value={pct} max={100} label={translate('Dönemin %{pct}\'i geçti', { pct })} height={6} />
      <Typography variant="caption" color="text.secondary">
        {translate('Dönemin %{pct}\'i geçti', { pct })}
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
          <StatTile label={translate('Kişi')} value={String(r.totals.people)} note={translate('{inTier} kişi bir kademeye ulaştı', { inTier })} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile
            label={translate('Toplam prim')}
            value={fmtTl(r.totals.amount)}
            note={[share !== null ? translate('personele yazılan cironun %{oran}\'i', { oran: fmtNumber(share) }) : null, projected !== null ? translate('bu hızla dönem sonunda {tutar}', { tutar: fmtTl(projected) }) : null]
              .filter(Boolean)
              .join(' · ') || undefined}
          />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Ödendi')} value={fmtTl(r.totals.paid)} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile
            label={translate('Ödenecek')}
            value={fmtTl(r.totals.unpaid)}
            note={unpaid > 0 ? r.period.ended ? <StatusBadge status="behind" label={translate('Ödenmeyi bekliyor')} /> : translate('dönem bitince ödenir') : translate('bekleyen yok')}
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
        <StatTile label={translate('Kişi')} value={String(r.totals.people)} note={best && (best.value ?? 0) > 0 ? translate('en çok {kisi}, {n} puan', { kisi: best.name, n: fmtNum(best.value) }) : undefined} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label={translate('Kazanılan ödül')} value={String(earned)} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label={translate('Verilen ödül')} value={String(given)} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile
          label={translate('Verilecek ödül')}
          value={String(Math.max(0, earned - given))}
          note={earned > given ? r.period.ended ? <StatusBadge status="behind" label={translate('Verilmeyi bekliyor')} /> : translate('dönem bitince verilir') : translate('bekleyen yok')}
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
  const title = target ? translate('Üst kademeye yakın') : translate('Ödüle yakın');
  return (
    <Box sx={{ mb: 2 }}>
      <SectionCard
        title={title}
        subtitle={
          r.period.ended
            ? translate('Dönem bitti; bu kişiler eşiğin hemen altında kaldı.')
            : target
              ? translate('Kalan tutar bir sonraki kademenin %15’inden az; biraz destekle üst kademeye geçerler.')
              : translate('Kalan puan ödül eşiğinin %20’sinden az.')
        }
      >
        {target && (
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: near.length ? 2 : 0 }} aria-label={translate('Kademe dağılımı')} role="list">
            {dist.map((d) => (
              <Chip key={d.label} role="listitem" size="small" variant={d.count ? 'filled' : 'outlined'} label={translate('{label}: {count} kişi', { label: d.label, count: d.count })} />
            ))}
          </Stack>
        )}
        {near.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {translate('Eşiğe yakın kimse yok.')}
          </Typography>
        ) : (
          <Stack spacing={1} role="list" aria-label={title}>
            {near.slice(0, 6).map((m) => (
              <Stack key={m.membershipId} role="listitem" direction="row" spacing={2} alignItems="center" justifyContent="space-between">
                <PersonName id={m.membershipId} name={m.name} openPerson={openPerson} />
                <Typography variant="body2" color="text.secondary">
                  {target
                    ? translate('{sira}. kademeye {kalan}', { sira: m.next!.index + 1, kalan: fmtMetric(r.plan.metric, m.next!.remaining) })
                    : translate('{label} için {fmtNum} puan', { label: m.nextReward!.label, fmtNum: fmtNum(m.nextReward!.remaining) })}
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
      <TextField size="small" label={translate('Kişi ya da rol ara')} value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 220 }} />
      <TextField size="small" select label={translate('Sırala')} value={sort} onChange={(e) => setSort(e.target.value as BonusSort)} sx={{ minWidth: 200 }}>
        {BONUS_SORTS.map((o) => (
          <MenuItem key={o.value} value={o.value}>
            {translate(o.label)}
          </MenuItem>
        ))}
      </TextField>
      <Typography variant="body2" color="text.secondary">
        {shown === total ? translate('{total} kişi', { total }) : translate('{total} kişiden {shown} tanesi', { total, shown })}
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
          <Table size="small" aria-label={translate('Prim sonuçları')}>
            <TableHead>
              <TableRow>
                <TableCell sx={{ width: 40 }}>#</TableCell>
                <TableCell>{translate('Kişi')}</TableCell>
                <TableCell align="right">{translate(METRIC_LABEL[metric])}</TableCell>
                <TableCell sx={{ minWidth: 180 }}>{translate('Kademe')}</TableCell>
                <TableCell align="right">{translate('Prim')}</TableCell>
                {showProjection && <TableCell align="right">{translate('Bu hızla dönem sonunda')}</TableCell>}
                <TableCell>{translate('Durum')}</TableCell>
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
                      <Typography variant="body2">{m.tierIndex !== undefined && m.tierIndex >= 0 ? translate('{n}. kademe', { n: m.tierIndex + 1 }) : translate('Kademe yok')}</Typography>
                      {m.next && (
                        <>
                          <LinearProgress variant="determinate" value={progress(m, r)} sx={{ my: 0.5, borderRadius: 1 }} />
                          <Typography variant="caption" color="text.secondary">
                            {translate('{n}. kademeye {miktar} kaldı', { n: m.next.index + 1, miktar: fmtMetric(metric, m.next.remaining) })}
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
                          <Tooltip title={translate('Tahmini {olcu}: {fmtMetric}', { olcu: translate(METRIC_LABEL[metric]).toLocaleLowerCase(currentLocale()), fmtMetric: fmtMetric(metric, pr.value) })}>
                            <Box component="span">
                              <Typography variant="body2">{fmtTl(pr.amount)}</Typography>
                              <Typography variant="caption" color="text.secondary">
                                {pr.tierIndex >= 0 ? translate('{n}. kademe', { n: pr.tierIndex + 1 }) : translate('kademe yok')}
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
                            <Chip size="small" color="success" label={translate('Ödendi {fmtTl}', { fmtTl: fmtTl(paid.amount) })} />
                          </Tooltip>
                          <Button size="small" onClick={() => setUnpaying({ id: paid.id, name: m.name })}>
                            {translate('Geri al')}
                          </Button>
                        </Stack>
                      ) : (m.amount ?? 0) > 0 ? (
                        r.period.ended ? (
                          <Button size="small" variant="outlined" onClick={() => setPaying(m)}>
                            {translate('Ödendi işaretle')}
                          </Button>
                        ) : (
                          <Chip size="small" variant="outlined" label={translate('Dönem sürüyor')} />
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
        title={translate('Ödendi işaretini kaldır')}
        text={translate('{kisi} için ödendi kaydı silinsin mi? Hakediş yeniden ödenecek görünür.', { kisi: unpaying?.name ?? '' })}
        confirmLabel={translate('Kaldır')}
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
      {!!r.totals.pendingTaskPoints && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {translate('Onay bekleyen görev puanı: {n}', { n: fmtNum(r.totals.pendingTaskPoints) })}. {translate('Görevler onaylanınca toplama eklenir.')}
        </Alert>
      )}
      <MemberFilters q={q} setQ={setQ} sort={sort} setSort={setSort} total={r.members.length} shown={members.length} />
      <Card>
        <TableContainer>
          <Table size="small" aria-label={translate('Puan sonuçları')}>
            <TableHead>
              <TableRow>
                <TableCell sx={{ width: 40 }}>#</TableCell>
                <TableCell>{translate('Kişi')}</TableCell>
                <TableCell align="right">{translate('Ürün')}</TableCell>
                <TableCell align="right">{translate('Görev')}</TableCell>
                <TableCell align="right">{translate('Elle')}</TableCell>
                <TableCell align="right">{translate('Toplam')}</TableCell>
                <TableCell>{translate('Ödüller')}</TableCell>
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
                    <TableCell align="right">
                      {fmtNum(m.taskPoints)}
                      {!!m.pendingTaskPoints && (
                        <Typography variant="caption" color="text.secondary" display="block">
                          {translate('Onay bekleyen: {n}', { n: fmtNum(m.pendingTaskPoints) })}
                        </Typography>
                      )}
                    </TableCell>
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
                              label={translate('{label}: verildi', { label: rw.label })}
                              onDelete={() => setUnpaying({ id: g.id, name: m.name, label: rw.label })}
                            />
                          ) : r.period.ended ? (
                            <Chip
                              key={rw.points}
                              size="small"
                              color="secondary"
                              variant="outlined"
                              label={translate('{label}: verildi işaretle', { label: rw.label })}
                              disabled={give.isPending}
                              onClick={() => give.mutate({ membershipId: m.membershipId, rewardPoints: rw.points })}
                            />
                          ) : (
                            <Chip key={rw.points} size="small" color="secondary" variant="outlined" label={translate('{label} kazanıldı', { label: rw.label })} />
                          );
                        })}
                        {m.nextReward && (
                          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>
                            {translate('{odul}: {n} puan kaldı', { odul: m.nextReward.label, n: fmtNum(m.nextReward.remaining) })}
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
        title={translate('Verildi işaretini kaldır')}
        text={translate('{kisi} için "{odul}" verildi kaydı silinsin mi?', { kisi: unpaying?.name ?? '', odul: unpaying?.label ?? '' })}
        confirmLabel={translate('Kaldır')}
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
    <Dialog open onClose={pay.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{translate('Ödendi işaretle')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={pay.error} />
        <Typography sx={{ mb: 2 }}>
          {m.name} · {r.period.label}: <b>{fmtTl(m.amount)}</b>
        </Typography>
        <TextField label={translate('Not (isteğe bağlı)')} placeholder={translate('ör. maaşla birlikte ödendi')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth />
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          {translate('Bu yalnızca kayıttır; para gönderilmez. Tutar bu haliyle saklanır.')}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={pay.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={pay.isPending} onClick={() => pay.mutate(undefined, { onSuccess: onClose })}>
          {translate('Ödendi')}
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
  const safe = useSafePost();
  const save = useAccountMutation((api, body: object) => safe.post(api, `/bonus/plans/${r.plan.id}/points`, body), INVALIDATE);
  function submit(e: FormEvent) {
    e.preventDefault();
    const n = readDecimal(points.replace('−', '-'), 0);
    if (!n) return setError(translate('Puan sıfırdan farklı bir tam sayı olmalı (düşmek için eksi yazın).'));
    if (reason.trim().length < 3) return setError(translate('Nedenini kısaca yazın.'));
    setError(null);
    save.mutate({ membershipId, points: n, reason: reason.trim(), businessDate }, { onSuccess: onClose });
  }
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit}>
        <DialogTitle>{translate('Elle puan ver')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          {error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {error}
            </Alert>
          )}
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label={translate('Kişi')} value={membershipId} onChange={(e) => setMembershipId(e.target.value)} required>
              {r.members.map((m) => (
                <MenuItem key={m.membershipId} value={m.membershipId}>
                  {m.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField label={translate('Puan')} value={points} onChange={(e) => setPoints(e.target.value)} helperText={translate('Düşmek için eksi yazın (ör. -10).')} required />
            <TextField label={translate('Neden')} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={translate('ör. müşteri övgüsü')} required />
            <Typography variant="caption" color="text.secondary">
              {translate('{donem} dönemine yazılır.', { donem: r.period.label })}
            </Typography>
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

function Adjustments({ planId, day }: { planId: string; day?: string }) {
  const q = useBonusAdjustments(planId, day);
  if (!q.data || q.data.length === 0) return null;
  return (
    <Box sx={{ mt: 3 }}>
      <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>
        {translate('Elle verilen puanlar')}
      </Typography>
      <Card>
        {q.data.map((a, i) => (
          <Box key={a.id}>
            {i > 0 && <Divider />}
            <Stack direction="row" justifyContent="space-between" sx={{ px: 2, py: 1.25 }}>
              <Box>
                <Typography variant="body2" fontWeight={600}>
                  {translate('{kisi}: {n} puan', { kisi: a.name, n: a.points > 0 ? `+${a.points}` : a.points })}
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
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{plan ? translate('Planı düzenle') : translate('Yeni plan: {tur}', { tur: translate(KIND_LABEL[kind]) })}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          {error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {error}
            </Alert>
          )}
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label={translate('Plan adı')} value={f.name} onChange={(e) => set({ name: e.target.value })} required placeholder={kind === 'TARGET' ? translate('ör. Aylık ciro primi') : translate('ör. Kahve puanı')} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              {!plan && (businesses.data?.length ?? 0) > 1 && (
                <TextField select label={translate('İşletme')} value={businessId} onChange={(e) => set({ businessId: e.target.value, branchId: '' })} sx={{ minWidth: 200 }}>
                  {businesses.data!.map((b) => (
                    <MenuItem key={b.id} value={b.id}>
                      {b.name}
                    </MenuItem>
                  ))}
                </TextField>
              )}
              <BranchSelect branches={branchList} businesses={businesses.data ?? []} value={f.branchId} onChange={(v) => set({ branchId: v })} allLabel={translate('Bütün şubeler')} />
              <TextField select label={translate('Dönem')} value={f.period} onChange={(e) => set({ period: e.target.value as PlanForm['period'] })} sx={{ minWidth: 140 }}>
                {(kind === 'TARGET' ? (['WEEKLY', 'MONTHLY', 'CUSTOM'] as const) : (['WEEKLY', 'MONTHLY'] as const)).map((k) => (
                  <MenuItem key={k} value={k}>
                    {translate(PERIOD_LABEL[k])}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            <RangeFields f={f} set={set} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                select
                label={translate('Roller (pozisyon)')}
                value={f.roleIds}
                onChange={(e) => set({ roleIds: (typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value) as string[] })}
                slotProps={{ inputLabel: { shrink: true }, select: { multiple: true, displayEmpty: true, renderValue: (v) => ((v as string[]).length ? (v as string[]).map((id) => staffRoles.find((r) => r.id === id)?.name ?? '').join(', ') : translate('Hepsi')) } }}
                helperText={translate('Boş: şubedeki herkes')}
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
                label={translate('Yalnızca bu kişiler')}
                value={f.memberIds}
                onChange={(e) => set({ memberIds: (typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value) as string[] })}
                slotProps={{ inputLabel: { shrink: true }, select: { multiple: true, displayEmpty: true, renderValue: (v) => ((v as string[]).length ? translate('{length} kişi', { length: (v as string[]).length }) : translate('Hepsi')) } }}
                helperText={translate('Boş: rol ve şubeye uyan herkes')}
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
              label={membersTarget ? translate('Üye kime yazılır') : subsTarget ? translate('Abonelik satışı kime yazılır') : translate('Satış kime yazılır')}
              value={f.attribution}
              onChange={(e) => set({ attribution: e.target.value as PlanForm['attribution'] })}
              helperText={
                membersTarget
                  ? translate('Kaydedene: yeni üye kaydı açan kişiye yazılır. Şube toplamı: üyeliğin açıldığı şubedeki üyeler o şubedeki herkese sayılır; şubesi bilinmeyen eski üyeler sayılmaz.')
                  : subsTarget
                    ? translate('Kişiye: abonelik ürününü satana, yeni üyeyi kaydedene yazılır. Şube toplamı: şubenin abonelik satışı ve şubede açılan üyeler herkese sayılır.')
                    : translate('Kasa garson bilgisi göndermediği için satış, giriş-çıkış kayıtlarına göre dağıtılır.')
              }
            >
              {(['SHIFT', 'BRANCH'] as const).map((k) => (
                <MenuItem key={k} value={k}>
                  {membersTarget
                    ? k === 'SHIFT'
                      ? translate('Üyeyi kaydeden kişiye')
                      : translate('Üyeliğin açıldığı şubenin toplamı herkese (takım hedefi)')
                    : subsTarget
                      ? k === 'SHIFT'
                        ? translate('Satana ve üyeyi kaydedene')
                        : translate('Şubenin toplamı herkese (takım hedefi)')
                      : translate(ATTRIBUTION_LABEL[k])}
                </MenuItem>
              ))}
            </TextField>

            {kind === 'TARGET' ? (
              <>
                <Divider />
                <TargetFields f={f} set={set} />
                <Typography variant="subtitle2">{translate('Kademeler')}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: -1.5 }}>
                  {translate('Ulaşılan kademenin oranı dönemin tamamına uygulanır.')}{' '}{f.metric === 'REVENUE' ? translate('Oran yüzde olarak.') : translate('Oran {unit} başına TL olarak.', { unit })}
                </Typography>
                {f.tiers.map((t, i) => (
                  <Stack key={t.key} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                    <Typography sx={{ minWidth: 72 }} variant="body2" fontWeight={600}>
                      {translate('{n}. kademe', { n: i + 1 })}
                    </Typography>
                    <TextField size="small" label={translate('En az ({unit})', { unit })} value={t.min} onChange={(e) => setTier(i, { min: e.target.value })} inputProps={{ inputMode: 'decimal' }} />
                    <TextField size="small" label={translate('En çok ({unit})', { unit })} value={t.max} onChange={(e) => setTier(i, { max: e.target.value })} placeholder={translate('sınırsız')} inputProps={{ inputMode: 'decimal' }} />
                    <TextField size="small" label={f.metric === 'REVENUE' ? translate('Oran (%)') : translate('{unit} başına TL', { unit })} value={t.rate} onChange={(e) => setTier(i, { rate: e.target.value })} inputProps={{ inputMode: 'decimal' }} />
                    <TextField size="small" label={translate('Sabit prim (TL)')} value={t.fixed} onChange={(e) => setTier(i, { fixed: e.target.value })} inputProps={{ inputMode: 'decimal' }} />
                    <IconButton aria-label={translate('{n}. kademeyi sil', { n: i + 1 })} disabled={f.tiers.length === 1} onClick={() => set({ tiers: f.tiers.filter((_, j) => j !== i) })}>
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
                  {translate('Kademe ekle')}
                </Button>
              </>
            ) : (
              <>
                <Divider />
                <TextField
                  label={translate('Tamamlanan görev başına puan')}
                  value={f.pointsPerTask}
                  onChange={(e) => set({ pointsPerTask: e.target.value })}
                  inputProps={{ inputMode: 'numeric' }}
                  helperText={translate('0 ya da boş: görevden puan yok')}
                />
                <Typography variant="subtitle2">{translate('Ürün puanları')}</Typography>
                {f.rules.map((r, i) => (
                  <Stack key={r.key} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                    <TextField size="small" label={translate('Ürünler')} value={r.match} onChange={(e) => setRule(i, { match: e.target.value })} placeholder={translate('ör. latte, cappuccino')} sx={{ flex: 2 }} />
                    <TextField size="small" label={translate('Adet başına puan')} value={r.points} onChange={(e) => setRule(i, { points: e.target.value })} inputProps={{ inputMode: 'decimal' }} sx={{ flex: 1 }} />
                    <IconButton aria-label={translate('{n}. ürün kuralını sil', { n: i + 1 })} onClick={() => set({ rules: f.rules.filter((_, j) => j !== i) })}>
                      <DeleteIcon />
                    </IconButton>
                  </Stack>
                ))}
                <Button startIcon={<AddIcon />} sx={{ alignSelf: 'flex-start' }} disabled={f.rules.length >= 20} onClick={() => set({ rules: [...f.rules, newRule()] })}>
                  {translate('Ürün puanı ekle')}
                </Button>
                <Typography variant="subtitle2">{translate('Ödül eşikleri')}</Typography>
                {f.rewards.map((r, i) => (
                  <Stack key={r.key} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                    <TextField size="small" label={translate('Puan')} value={r.points} onChange={(e) => setReward(i, { points: e.target.value })} inputProps={{ inputMode: 'numeric' }} sx={{ flex: 1 }} />
                    <TextField size="small" label={translate('Ödül')} value={r.label} onChange={(e) => setReward(i, { label: e.target.value })} placeholder={translate('ör. ücretsiz kahve')} sx={{ flex: 2 }} />
                    <IconButton aria-label={translate('{n}. ödülü sil', { n: i + 1 })} disabled={f.rewards.length === 1} onClick={() => set({ rewards: f.rewards.filter((_, j) => j !== i) })}>
                      <DeleteIcon />
                    </IconButton>
                  </Stack>
                ))}
                <Button startIcon={<AddIcon />} sx={{ alignSelf: 'flex-start' }} disabled={f.rewards.length >= 10} onClick={() => set({ rewards: [...f.rewards, newReward()] })}>
                  {translate('Ödül ekle')}
                </Button>
              </>
            )}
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
