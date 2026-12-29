/** Görev takvimi: haftanın görevleri gün gün, planlı ve gerçek süreleriyle. */
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { Alert, Box, ButtonBase, Dialog, DialogActions, DialogContent, Button, Grid, IconButton, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { filterRowSx, StatTile, StatusBadge } from '../../components/ui';
import { addDays, dayKey, fmtDate, fmtDay, fmtDuration, startOfWeek, timeOf } from '../../lib/format';
import { useBranches, useBranchStaff, useBusinesses } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { type TaskCalendar, useTaskCalendar } from '../../lib/taskFlow';
import { TaskCard, targetText } from '../staff/MyTasksPage';
import { BranchSelect } from './BranchFilter';
import { isLateDone, isOverdue } from './taskInsights';
import { TaskSubNav, useUrlFilters, validDay, validId } from './taskPages';
import { t } from '../../i18n';

type Item = TaskCalendar['items'][number];
const noon = (day: string) => new Date(`${day}T12:00:00`);

function stateOf(i: Item): { status: 'ahead' | 'behind' | 'critical' | 'info' | null; label: string } {
  if (i.status === 'DONE') return isLateDone(i) ? { status: 'behind', label: t('Geç tamamlandı') } : { status: 'ahead', label: t('Tamamlandı') };
  if (i.awaitingApproval) return { status: 'info', label: t('Merkez onayında') };
  if (isOverdue(i)) return { status: 'critical', label: t('Gecikti') };
  if (i.startedAt) return { status: 'info', label: t('Sürüyor') };
  return { status: null, label: t('Açık') };
}

/** Sağdan sola dillerde oklar da yön değiştirir. */
const flip = { '[dir=rtl] &': { transform: 'scaleX(-1)' } };

/** Gün içindeki saat: planlı aralık, yalnız son zaman ya da boş. */
function hoursOf(i: Item): string {
  const same = (iso: string) => dayKey(new Date(iso)) === i.day;
  if (i.plannedStartAt && same(i.plannedStartAt)) return i.dueAt && same(i.dueAt) ? `${timeOf(i.plannedStartAt)}–${timeOf(i.dueAt)}` : timeOf(i.plannedStartAt);
  return i.dueAt && same(i.dueAt) ? t('son: {zaman}', { zaman: timeOf(i.dueAt) }) : '';
}

function TaskCell({ item, onOpen }: { item: Item; onOpen(): void }) {
  const st = stateOf(item);
  const time = [
    typeof item.plannedMinutes === 'number' && t('planlı {sure}', { sure: fmtDuration(item.plannedMinutes) }),
    typeof item.actualMinutes === 'number' && t('gerçek {sure}', { sure: fmtDuration(item.actualMinutes) }),
  ].filter(Boolean);
  return (
    <ButtonBase
      onClick={onOpen}
      aria-label={`${item.title}, ${st.label}`}
      sx={{ display: 'block', width: '100%', textAlign: 'start', border: 1, borderColor: 'divider', borderRadius: 1, p: 1, minHeight: 44, bgcolor: 'background.paper', '&:hover': { bgcolor: 'action.hover' } }}
    >
      <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
        {item.title}
      </Typography>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ overflowWrap: 'anywhere' }}>
        {[hoursOf(item), targetText(item), ...time].filter(Boolean).join(' · ')}
      </Typography>
      {st.status ? (
        <StatusBadge status={st.status} label={st.label} />
      ) : (
        <Typography variant="caption" component="p">
          {st.label}
        </Typography>
      )}
    </ButtonBase>
  );
}

export function TaskCalendarPage() {
  const branches = useBranches();
  const businesses = useBusinesses();
  const [params, patch] = useUrlFilters();
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const staff = useBranchStaff(branchId || undefined);
  const wanted = validId(params.get('kisi'));
  const person = staff.data?.some((s) => s.membershipId === wanted) ? wanted : '';
  return (
    <>
      <PageHeader title={t('Görev takvimi')} subtitle={t('Haftanın görevleri gün gün. Planlanan süreyle gerçek süreyi yan yana görün.')} />
      <TaskSubNav current="calendar" />
      <TaskWeek branchId={branchId || undefined} membershipId={person || undefined}>
        <BranchSelect
          branches={branches.data ?? []}
          businesses={businesses.data ?? []}
          value={branchId}
          onChange={(id) => {
            setBranchId(id);
            patch({ sube: id || null, kisi: null });
          }}
          allLabel={t('Bütün şubeler')}
        />
        {branchId && (staff.data?.length ?? 0) > 0 && (
          <TextField select size="small" label={t('Kişi')} value={person} onChange={(e) => patch({ kisi: e.target.value || null })} sx={{ minWidth: 180 }}>
            <MenuItem value="">{t('Herkes')}</MenuItem>
            {staff.data!.map((x) => (
              <MenuItem key={x.membershipId} value={x.membershipId}>
                {x.fullName}
              </MenuItem>
            ))}
          </TextField>
        )}
      </TaskWeek>
    </>
  );
}

export function TaskWeek({ branchId, membershipId, children }: { branchId?: string; membershipId?: string; children?: React.ReactNode }) {
  const [params, patch] = useUrlFilters();
  const thisWeek = dayKey(startOfWeek(new Date()));
  const from = dayKey(startOfWeek(validDay(params.get('hafta')) ? noon(params.get('hafta')!) : new Date()));
  const to = dayKey(addDays(noon(from), 6));
  const q = useTaskCalendar({ from, to, branchId, membershipId });
  const [openId, setOpenId] = useState<string | null>(null);
  const week = (shift: number) => {
    const next = dayKey(addDays(noon(from), shift * 7));
    patch({ hafta: next === thisWeek ? null : next });
  };
  // Önceki hafta veya başka bir kişinin özeti yeni seçimin altında kalmasın.
  const data = q.isPlaceholderData || q.error ? undefined : q.data;
  const mismatch = data && (data.from !== from || data.to !== to ||
    data.items.some(item => (membershipId && item.assigneeId !== membershipId) || (branchId && item.branchId !== branchId)));
  const items = mismatch ? [] : data?.items ?? [];
  const opened = items.find((i) => i.id === openId);
  const today = dayKey(new Date());
  const s = mismatch ? undefined : data?.summary;

  return (
    <>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2, ...filterRowSx }} flexWrap="wrap" useFlexGap>
        <Stack direction="row" spacing={0.5} alignItems="center">
          <IconButton aria-label={t('Önceki hafta')} onClick={() => week(-1)}>
            <ChevronLeftIcon sx={flip} />
          </IconButton>
          <Typography component="h2" sx={{ fontWeight: 600, textAlign: 'center', minWidth: 190 }}>
            {fmtDate(from)} – {fmtDate(to)}
          </Typography>
          <IconButton aria-label={t('Sonraki hafta')} onClick={() => week(1)}>
            <ChevronRightIcon sx={flip} />
          </IconButton>
          {from !== thisWeek && (
            <Button size="small" onClick={() => patch({ hafta: null })}>
              {t('Bu haftaya dön')}
            </Button>
          )}
        </Stack>
        {children}
      </Stack>
      <ErrorAlert error={q.error ?? (mismatch ? new Error(t('yüklenemedi')) : null)} onRetry={() => q.refetch()} />
      {(q.isPending || q.isPlaceholderData) && <Loading />}
      {s && (
        <>
          <Grid container spacing={1.5} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Toplam görev')} value={String(s.total)} note={s.done ? t('{n} tanesi tamamlandı', { n: s.done }) : t('tamamlanan yok')} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Açık')} value={String(s.open)} note={s.inProgress ? t('{n} tanesi sürüyor', { n: s.inProgress }) : t('başlanan yok')} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Planlı süre')} value={fmtDuration(s.plannedMinutes)} note={t('başlama ve son zamanı yazılı görevler')} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Gerçek süre')} value={fmtDuration(s.actualMinutes)} note={t('başlandı işaretlenip bitenler')} />
            </Grid>
          </Grid>
          {data?.truncated && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {t('Bu haftada gösterilenden fazla görev var. Şube ya da kişi seçerek daraltın.')}
            </Alert>
          )}
          {items.length === 0 ? (
            <EmptyState title={t('Bu hafta görev yok')} text={t('Görev eklerken başlama ve son zaman yazarsanız burada saatiyle görünür.')} />
          ) : (
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(7, minmax(0, 1fr))' }, alignItems: 'start' }}>
              {Array.from({ length: 7 }, (_, n) => dayKey(addDays(noon(from), n))).map((day) => {
                const list = items.filter((i) => i.day === day);
                return (
                  <Box key={day} component="section" aria-label={fmtDay(noon(day))}>
                    <Stack direction="row" justifyContent="space-between" sx={{ borderBottom: 2, borderColor: day === today ? 'primary.main' : 'divider', pb: 0.5, mb: 1 }}>
                      <Typography variant="body2" component="h3" sx={{ fontWeight: day === today ? 700 : 600 }}>
                        {day === today ? t('Bugün') : fmtDay(noon(day))}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {list.length}
                      </Typography>
                    </Stack>
                    <Stack spacing={1}>
                      {list.map((i) => (
                        <TaskCell key={i.id} item={i} onOpen={() => setOpenId(i.id)} />
                      ))}
                      {!list.length && (
                        <Typography variant="body2" color="text.secondary">
                          {t('Görev yok')}
                        </Typography>
                      )}
                    </Stack>
                  </Box>
                );
              })}
            </Box>
          )}
        </>
      )}
      {opened && (
        <Dialog open onClose={() => setOpenId(null)} maxWidth="sm" fullWidth slotProps={{ paper: { 'aria-label': opened.title } }}>
          <DialogContent>
            <TaskCard key={opened.id} task={opened} />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpenId(null)}>{t('Kapat')}</Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
