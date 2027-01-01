/**
 * Genel bakış: "Günün ekibi" ve "Günün görevleri".
 *
 * Vardiya planı ile giriş-çıkış kayıtları yan yana: kim geldi, kim geç
 * kaldı, kim hâlâ gelmedi, kim molada, kim vardiyası olmadan giriş yaptı.
 * Kardo'nun panosundaki "Günlük mesailer" yalnızca planı gösterir; burada
 * plan, gerçekleşen ve sapma tek listede.
 *
 * Her bölüm kendi izniyle gelir (sunucu süzer); izni olmayan bölüm çizilmez.
 */
import { Box, Button, Chip, Grid, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { TeamBreak, TeamDay, TeamShift, TeamShiftState, TeamTasks, TeamUnplanned } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { useNarrowScreen } from '../../components/ResponsiveTable';
import { Meter, SectionCard, type Status, StatusBadge } from '../../components/ui';
import { useDs } from '../../design/ds';
import { fmtDuration, minutesBetween, timeOf } from '../../lib/format';
import { can, canTeam } from '../../lib/permissions';
import { useAccess, useSession } from '../../lib/session';
import { t as translate, tx } from '../../i18n';

export function useTeam(day: string, branchId: string) {
  const { api, accountId } = useSession();
  const p = new URLSearchParams();
  if (day) p.set('day', day);
  if (branchId) p.set('branchId', branchId);
  const path = `/overview/team${p.size ? `?${p}` : ''}`;
  return useQuery({
    queryKey: ['overview-team', accountId, path],
    queryFn: () => api.get<TeamDay>(path),
    enabled: !!accountId,
    refetchInterval: day ? false : 2 * 60_000,
  });
}

/** Sınırı aşan mola hem renkle hem yazıyla ayrılır. */
const breakBadge = (b: TeamBreak | null | undefined): { status: Status; label: string } | null =>
  b?.over ? { status: 'critical', label: translate('Molada, {dakika} dakika aştı', { dakika: b.overMinutes }) } : null;

/** Vardiya durumunun rozeti: renk yalnızca sapma için. */
export function shiftBadge(s: Pick<TeamShift, 'state' | 'startsAt' | 'lateMinutes' | 'lastClockOut' | 'break'>, now = new Date()): { status: Status; label: string } {
  switch (s.state) {
    case 'WORKING':
      return { status: 'ahead', label: translate('Çalışıyor') };
    case 'ON_BREAK':
      return breakBadge(s.break) ?? { status: 'info', label: translate('Molada') };
    case 'DONE':
      return { status: 'ontrack', label: s.lastClockOut ? translate('Çıktı {timeOf}', { timeOf: timeOf(s.lastClockOut) }) : translate('Çıktı') };
    case 'UPCOMING':
      return { status: 'ontrack', label: translate('{timeOf}\'da başlıyor', { timeOf: timeOf(s.startsAt) }) };
    case 'NOT_ARRIVED': {
      const m = minutesBetween(s.startsAt, now);
      return { status: m >= 30 ? 'critical' : 'behind', label: m > 0 ? translate('Gelmedi · {fmtDuration}', { fmtDuration: fmtDuration(m) }) : translate('Gelmedi') };
    }
    case 'ABSENT':
      return { status: 'critical', label: translate('Gelmedi') };
    case 'ON_LEAVE':
      return { status: 'info', label: translate('İzinli') };
    default:
      return { status: 'ontrack', label: translate('Planlı') };
  }
}

type FilterKey = 'all' | 'inside' | 'missing' | 'late' | 'done';

const FILTERS: { key: FilterKey; label: string; match: (s: TeamShift) => boolean }[] = [
  { key: 'all', label: tx('Hepsi'), match: () => true },
  { key: 'inside', label: tx('İçeride'), match: (s) => s.state === 'WORKING' || s.state === 'ON_BREAK' },
  { key: 'missing', label: tx('Gelmedi'), match: (s) => s.state === 'NOT_ARRIVED' || s.state === 'ABSENT' },
  { key: 'late', label: tx('Geç kaldı'), match: (s) => s.lateMinutes > 0 },
  { key: 'done', label: tx('Çıktı'), match: (s) => s.state === 'DONE' },
];

/** Sorunlu olanlar üstte: gelmeyen, sonra geç kalan, sonra saat sırası. */
const ORDER: Record<TeamShiftState, number> = { NOT_ARRIVED: 0, ABSENT: 0, ON_BREAK: 2, WORKING: 2, UPCOMING: 3, PLANNED: 3, DONE: 4, ON_LEAVE: 5 };

export function sortShifts(list: TeamShift[]): TeamShift[] {
  const rank = (s: TeamShift) => (s.state === 'ON_BREAK' && s.break?.over ? 1 : ORDER[s.state]);
  return [...list].sort((a, b) => rank(a) - rank(b) || (b.lateMinutes > 0 ? 1 : 0) - (a.lateMinutes > 0 ? 1 : 0) || a.startsAt.localeCompare(b.startsAt));
}

function Initials({ name }: { name: string }) {
  const ds = useDs();
  const parts = name.trim().split(/\s+/);
  const text = ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '')).toLocaleUpperCase('tr-TR');
  return (
    <Box
      aria-hidden
      sx={{ width: 32, height: 32, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 600, bgcolor: ds.surface2, color: ds.ink2, border: `1px solid ${ds.line}` }}
    >
      {text}
    </Box>
  );
}

function PersonRow({ name, sub, right, badge }: { name: string; sub: string; right: React.ReactNode; badge: { status: Status; label: string } }) {
  return (
    <Stack component="li" direction="row" spacing={1.5} alignItems="center" sx={{ py: 1.1, borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0 } }}>
      <Initials name={name} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 14, fontWeight: 500 }} noWrap>
          {name}
        </Typography>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', whiteSpace: { sm: 'nowrap' }, overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {sub}
        </Typography>
      </Box>
      <Box sx={{ textAlign: 'right', display: { xs: 'none', sm: 'block' }, fontSize: 12.5, color: 'text.secondary', minWidth: 92 }}>{right}</Box>
      <StatusBadge status={badge.status} label={badge.label} />
    </Stack>
  );
}

function ShiftRow({ s, showBranch, statusKnown }: { s: TeamShift; showBranch: boolean; statusKnown: boolean }) {
  const ds = useDs();
  const sub = [s.roleName, showBranch ? s.branchName : null, `${timeOf(s.startsAt)}–${timeOf(s.endsAt)}`].filter(Boolean).join(' · ');
  const right = statusKnown && s.firstClockIn ? (
    <>
      <Box>{translate('Giriş {saat}', { saat: timeOf(s.firstClockIn) })}</Box>
      {s.lateMinutes > 0 && (
        <Box component="span" sx={{ color: ds.warn, fontWeight: 600 }}>
          {translate('{sure} geç', { sure: fmtDuration(s.lateMinutes) })}
        </Box>
      )}
      {s.earlyLeaveMinutes > 0 && (
        <Box component="span" sx={{ color: ds.warn, fontWeight: 600 }}>
          {translate('{sure} erken çıktı', { sure: fmtDuration(s.earlyLeaveMinutes) })}
        </Box>
      )}
    </>
  ) : null;
  return <PersonRow name={s.personName} sub={sub} right={right} badge={shiftBadge(s)} />;
}

function UnplannedRow({ u, showBranch }: { u: TeamUnplanned; showBranch: boolean }) {
  const open = u.lastClockOut === null;
  const sub = [u.roleName, showBranch ? u.branchName : null, translate('vardiyası yok')].filter(Boolean).join(' · ');
  return (
    <PersonRow
      name={u.personName}
      sub={sub}
      right={<Box>{translate('Giriş {saat}', { saat: timeOf(u.firstClockIn) })}</Box>}
      badge={open ? (u.onBreak ? breakBadge(u.break) ?? { status: 'info', label: translate('Molada') } : { status: 'behind', label: translate('Plansız çalışıyor') }) : { status: 'ontrack', label: translate('Çıktı {saat}', { saat: timeOf(u.lastClockOut!) }) }}
    />
  );
}

/** Başlığın altındaki sayılar: yalnızca sıfır olmayanlar. */
export function teamSummary(t: TeamDay): string {
  const c = t.counts;
  if (!c) return '';
  if (c.planned === 0 && c.unplanned === 0) return t.isToday ? translate('Bugün için vardiya yazılmamış') : translate('Bu gün için vardiya yazılmamış');
  const parts = [translate('{n} vardiya', { n: c.planned })];
  if (t.statusKnown) {
    if (c.working) parts.push(translate('{working} kişi içeride', { working: c.working }));
    if (c.onBreak) parts.push(translate('{n} molada', { n: c.onBreak }));
    if (c.notArrived + c.absent) parts.push(translate('{n} gelmedi', { n: c.notArrived + c.absent }));
    if (c.late) parts.push(translate('{late} geç', { late: c.late }));
    if (c.onLeave) parts.push(translate('{n} izinli', { n: c.onLeave }));
    if (c.unplanned) parts.push(translate('{unplanned} plansız giriş', { unplanned: c.unplanned }));
  }
  return parts.join(' · ');
}

const ROW_LIMIT = 8;
const PHONE_ROW_LIMIT = 5;

export function TeamCard({ team, multiBranch }: { team: TeamDay; multiBranch: boolean }) {
  const { data: access } = useAccess();
  const [filter, setFilter] = useState<FilterKey>('all');
  const [all, setAll] = useState(false);
  const shifts = team.shifts ?? [];
  const sorted = useMemo(() => sortShifts(shifts), [shifts]);
  const f = FILTERS.find((x) => x.key === filter)!;
  const visible = sorted.filter(f.match);
  const limit = useNarrowScreen() ? PHONE_ROW_LIMIT : ROW_LIMIT;
  const rows = all ? visible : visible.slice(0, limit);
  const unplanned = team.unplanned ?? [];
  const counts = FILTERS.map((x) => ({ ...x, n: shifts.filter(x.match).length }));
  return (
    <SectionCard
      title={team.isToday ? translate('Günün ekibi') : translate('O günün ekibi')}
      subtitle={teamSummary(team)}
      action={
        <Stack direction="row" spacing={1}>
          {canTeam(access, 'ATTENDANCE_VIEW') && (
            <Button component={RouterLink} to="/panel/giris-cikis" size="small">
              {translate('Giriş-çıkış')}
            </Button>
          )}
          {canTeam(access, 'SHIFT_VIEW') && (
            <Button component={RouterLink} to="/panel/vardiya" size="small" variant="outlined">
              {translate('Vardiya planı')}
            </Button>
          )}
        </Stack>
      }
    >
      {team.statusKnown && shifts.length > 0 && (
        <Stack direction="row" spacing={0.75} sx={{ mb: 1, flexWrap: 'wrap', rowGap: 0.75 }} role="group" aria-label={translate('Duruma göre süz')}>
          {counts
            .filter((x) => x.key === 'all' || x.n > 0)
            .map((x) => (
              <Chip
                key={x.key}
                size="small"
                label={`${translate(x.label)} ${x.n}`}
                variant={filter === x.key ? 'filled' : 'outlined'}
                color={filter === x.key ? 'primary' : 'default'}
                onClick={() => {
                  setFilter(x.key);
                  setAll(false);
                }}
                aria-pressed={filter === x.key}
              />
            ))}
        </Stack>
      )}
      {shifts.length === 0 && unplanned.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {can(access, 'SHIFT_MANAGE') ? translate('Vardiya planından haftanın vardiyalarını yazın; kimin geldiği, geç kaldığı burada görünür.') : translate('Bu gün için vardiya yok.')}
        </Typography>
      ) : (
        <>
          <Box component="ul" aria-label={translate('Vardiyalar')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {rows.map((s) => (
              <ShiftRow key={s.id} s={s} showBranch={multiBranch} statusKnown={team.statusKnown} />
            ))}
          </Box>
          {visible.length > limit && (
            <Button size="small" onClick={() => setAll((v) => !v)} sx={{ mt: 0.5 }}>
              {all ? translate('Daha az göster') : translate('{n} kişi daha', { n: visible.length - limit })}
            </Button>
          )}
          {unplanned.length > 0 && filter === 'all' && (
            <Box sx={{ mt: 2 }}>
              <Typography component="h3" sx={{ fontSize: 13, fontWeight: 600, mb: 0.5 }}>
                {translate('Vardiyası olmadan giriş yapanlar')}
              </Typography>
              <Box component="ul" aria-label={translate('Vardiyasız girişler')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
                {unplanned.map((u) => (
                  <UnplannedRow key={u.membershipId} u={u} showBranch={multiBranch} />
                ))}
              </Box>
            </Box>
          )}
          {!team.statusKnown && (
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
              {translate('Giriş-çıkış görme yetkiniz olmadığı için yalnızca plan gösteriliyor.')}
            </Typography>
          )}
        </>
      )}
    </SectionCard>
  );
}

export function TasksCard({ tasks, isToday, multiBranch }: { tasks: TeamTasks; isToday: boolean; multiBranch: boolean }) {
  const ds = useDs();
  const { data: access } = useAccess();
  const pct = tasks.total ? Math.round((tasks.done / tasks.total) * 100) : 0;
  return (
    <SectionCard
      title={isToday ? translate('Günün görevleri') : translate('O günün görevleri')}
      action={
        can(access, 'TASK_MANAGE') && (
          <Button component={RouterLink} to={isToday ? '/panel/gorevler/bugun' : '/panel/gorevler'} size="small">
            {isToday ? translate('Günün görevlerini aç') : translate('Görevler')}
          </Button>
        )
      }
    >
      {tasks.total === 0 && tasks.overdue === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {can(access, 'TASK_MANAGE') ? translate('Bu güne tarihlenmiş görev yok. Açılış, kapanış gibi tekrarlı kontrol listeleri Görevler sayfasından kurulur.') : translate('Bu güne tarihlenmiş görev yok.')}
        </Typography>
      ) : (
        <>
          <Stack direction="row" alignItems="baseline" spacing={1}>
            <Typography sx={(t) => ({ fontFamily: t.typography.h1.fontFamily, fontSize: 28, fontWeight: 600, letterSpacing: '-0.02em' })}>
              {tasks.done}/{tasks.total}
            </Typography>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{translate('tamamlandı')}</Typography>
          </Stack>
          <Box sx={{ mt: 1 }}>
            <Meter value={tasks.done} max={Math.max(1, tasks.total)} label={translate('Görevlerin yüzde {pct}\'i tamamlandı', { pct })} />
          </Box>
          <Stack spacing={0.25} sx={{ mt: 1.25, fontSize: 12.5 }}>
            {tasks.overdue > 0 && (
              <Box sx={{ color: ds.warn, fontWeight: 600 }}>{isToday ? translate('{overdue} görevin saati geçti, hâlâ açık', { overdue: tasks.overdue }) : translate('{overdue} görev o gün açık kaldı', { overdue: tasks.overdue })}</Box>
            )}
            {tasks.photoPending > 0 && <Box sx={{ color: 'text.secondary' }}>{translate('{n} açık görev fotoğraf bekliyor', { n: tasks.photoPending })}</Box>}
          </Stack>
          {multiBranch && tasks.branches.length > 1 && (
            <Box component="ul" aria-label={translate('Şubelere göre görevler')} sx={{ listStyle: 'none', m: 0, p: 0, mt: 1.5 }}>
              {tasks.branches.map((b) => (
                <Stack key={b.branchId} component="li" direction="row" justifyContent="space-between" sx={{ fontSize: 13, py: 0.4 }}>
                  <span>{b.branchName}</span>
                  <Box component="span" sx={{ color: b.overdue ? ds.warn : 'text.secondary' }}>
                    {b.done}/{b.total}
                    {b.overdue ? translate(' · {overdue} gecikmiş', { overdue: b.overdue }) : ''}
                  </Box>
                </Stack>
              ))}
            </Box>
          )}
          {tasks.next.length > 0 && (
            <Box sx={{ mt: 2 }}>
              <Typography component="h3" sx={{ fontSize: 13, fontWeight: 600, mb: 0.5 }}>
                {translate('Sıradaki açık görevler')}
              </Typography>
              <Box component="ul" aria-label={translate('Açık görevler')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
                {tasks.next.map((t) => {
                  const late = isToday && t.dueAt && new Date(t.dueAt).getTime() < Date.now();
                  return (
                    <Stack key={t.id} component="li" direction="row" spacing={1.5} sx={{ py: 0.75, borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0 } }}>
                      <Box sx={{ width: 44, flexShrink: 0, fontSize: 12.5, fontVariantNumeric: 'tabular-nums', color: late ? ds.warn : 'text.secondary', fontWeight: late ? 600 : 400 }}>
                        {t.dueAt ? timeOf(t.dueAt) : '–'}
                      </Box>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography sx={{ fontSize: 13.5 }} noWrap>
                          {t.title}
                        </Typography>
                        <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap>
                          {[t.assigneeName ?? translate('Atanmamış'), multiBranch ? t.branchName : null].filter(Boolean).join(' · ')}
                        </Typography>
                      </Box>
                    </Stack>
                  );
                })}
              </Box>
            </Box>
          )}
          {!!tasks.completed?.length && <CompletedTasks list={tasks.completed} done={tasks.done} multiBranch={multiBranch} />}
        </>
      )}
    </SectionCard>
  );
}

/** Günün biten görevleri, en son biten önce. */
function CompletedTasks({ list, done, multiBranch }: { list: NonNullable<TeamTasks['completed']>; done: number; multiBranch: boolean }) {
  const [all, setAll] = useState(false);
  const rows = all ? list : list.slice(0, 3);
  return (
    <Box sx={{ mt: 2 }}>
      <Typography component="h3" sx={{ fontSize: 13, fontWeight: 600, mb: 0.5 }}>
        {translate('Biten görevler')}
      </Typography>
      <Box component="ul" aria-label={translate('Biten görevler')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {rows.map((t) => (
          <Stack key={t.id} component="li" direction="row" spacing={1.5} sx={{ py: 0.75, borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0 } }}>
            <Box sx={{ width: 44, flexShrink: 0, fontSize: 12.5, fontVariantNumeric: 'tabular-nums', color: 'text.secondary' }}>{timeOf(t.completedAt)}</Box>
            <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <Typography sx={{ fontSize: 13.5 }}>{t.title}</Typography>
              <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{[t.completedByName ?? translate('Hesaptan ayrılan kişi'), multiBranch ? t.branchName : null].filter(Boolean).join(' · ')}</Typography>
              {t.note && <Typography sx={{ fontSize: 12.5, whiteSpace: 'pre-line' }}>{t.note}</Typography>}
            </Box>
          </Stack>
        ))}
      </Box>
      {list.length > 3 && (
        <Button size="small" onClick={() => setAll((v) => !v)} sx={{ mt: 0.5 }}>
          {all ? translate('Daha az göster') : translate('{n} görev daha', { n: list.length - 3 })}
        </Button>
      )}
      {all && done > list.length && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
          {translate('Son {n} görev gösteriliyor.', { n: list.length })}
        </Typography>
      )}
    </Box>
  );
}

/** İki kart yan yana; hangisinin yetkisi varsa o çizilir. */
export function TeamSection({ day, branchId, multiBranch }: { day: string; branchId: string; multiBranch: boolean }) {
  const q = useTeam(day, branchId);
  const t = q.data;
  if (q.isPending) return <Loading label={translate('Günün ekibi yükleniyor')} />;
  if (q.error) return <ErrorAlert error={q.error} />;
  if (!t || (!t.shifts && !t.tasks)) return null;
  return (
    <Grid container spacing={2} sx={{ mt: 1 }}>
      {t.shifts && (
        <Grid size={{ xs: 12, lg: t.tasks ? 8 : 12 }}>
          <TeamCard team={t} multiBranch={multiBranch} />
        </Grid>
      )}
      {t.tasks && (
        <Grid size={{ xs: 12, lg: t.shifts ? 4 : 12 }}>
          <TasksCard tasks={t.tasks} isToday={t.isToday} multiBranch={multiBranch} />
        </Grid>
      )}
    </Grid>
  );
}
