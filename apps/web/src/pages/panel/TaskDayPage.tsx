/**
 * Günün görevleri (43. aşama): seçilen günün bütün görevleri tek ekranda.
 * Gün, şube, hedef türü ve rol süzgeçleri adreste tutulur. Yönetici buradan
 * tamamlananı değerlendirir, bir görevin geçmişine iner.
 */
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import {
  Box,
  Button,
  Card,
  Chip,
  IconButton,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { StackedTable } from '../../components/table/StackedTable';
import Grid from '@mui/material/Grid';
import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { Task, TaskTargetKind } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { FilterRow, Meter, StatTile, StatusBadge } from '../../components/ui';
import { fmtLongDay, timeOf } from '../../lib/format';
import { useBranches, useBusinesses, useTaskDay } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { Stars } from '../staff/MyTasksPage';
import { BranchSelect } from './BranchFilter';
import { ReviewDialog } from './TaskReview';
import { rateText, TaskSubNav, useUrlFilters, validDay, validId } from './taskPages';
import { t as translate, tx } from '../../i18n';

const KINDS: { value: TaskTargetKind; label: string }[] = [
  { value: 'TEAM', label: tx('Ekip') },
  { value: 'PERSON', label: tx('Bireysel') },
  { value: 'ROLE', label: tx('Rol tabanlı') },
];
const validKind = (v: string | null): TaskTargetKind | '' => (KINDS.some((k) => k.value === v) ? (v as TaskTargetKind) : '');

type DayTask = Task & { carried: boolean };

function statusOf(task: DayTask, now: number): { status: 'ahead' | 'critical' | 'behind' | 'info'; label: string } {
  if (task.status === 'DONE') return task.onTime === false ? { status: 'behind', label: translate('Geç tamamlandı') } : { status: 'ahead', label: translate('Tamamlandı') };
  if (task.awaitingApproval) return { status: 'info', label: translate('Merkez onayında') };
  if (task.dueAt && Date.parse(task.dueAt) < now) return { status: 'critical', label: translate('Gecikti') };
  return { status: 'info', label: translate('Açık') };
}

function DayTable({ tasks, onReview }: { tasks: DayTask[]; onReview(task: Task): void }) {
  const now = Date.now();
  return (
    <StackedTable component={Card}>
      <Table size="small" aria-label={translate('Günün görevleri')}>
        <TableHead>
          <TableRow>
            <TableCell>{translate('Görev')}</TableCell>
            <TableCell>{translate('Hedef')}</TableCell>
            <TableCell>{translate('Son zaman')}</TableCell>
            <TableCell>{translate('Durum')}</TableCell>
            <TableCell>{translate('Tamamlayan')}</TableCell>
            <TableCell>{translate('Puan|skor')}</TableCell>
            <TableCell align="right">{translate('İşlem|eylem')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {tasks.map((t) => {
            const st = statusOf(t, now);
            const items = t.checklist.length;
            const itemsDone = t.checklist.filter((c) => c.done).length;
            return (
              <TableRow key={t.id} data-testid={`gun-gorev-${t.id}`}>
                <TableCell>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {t.title}
                  </Typography>
                  <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                    {t.urgent && <Chip size="small" color="error" label={translate('Acil')} />}
                    {t.carried && <Chip size="small" variant="outlined" color="warning" label={translate('Önceki günden devretti')} />}
                    {t.recurrenceLabel && <Chip size="small" variant="outlined" label={t.recurrenceLabel} />}
                    {t.photoRequired && <Chip size="small" variant="outlined" label={translate('Fotoğraf ister')} />}
                    {t.noteRequired && <Chip size="small" variant="outlined" label={translate('Açıklama ister')} />}
                    {items > 0 && <Chip size="small" variant="outlined" label={translate('{itemsDone}/{items} madde', { itemsDone, items })} />}
                    {t.photos.length > 0 && <Chip size="small" variant="outlined" label={translate('{n} fotoğraf', { n: t.photos.length })} />}
                    {!!t.files?.length && <Chip size="small" variant="outlined" label={translate('{n} dosya', { n: t.files.length })} />}
                  </Stack>
                  {t.completionNote && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                      {translate('Açıklama:')} {t.completionNote}
                    </Typography>
                  )}
                </TableCell>
                <TableCell sx={{ minWidth: 140 }}>
                  <Typography variant="body2">{t.targetLabel ?? t.assigneeName ?? translate('Şubedeki herkes')}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {[t.targetKindLabel, t.branchName].filter(Boolean).join(' · ')}
                  </Typography>
                </TableCell>
                <TableCell>{t.dueAt ? timeOf(t.dueAt) : '–'}</TableCell>
                <TableCell>
                  <StatusBadge status={st.status} label={st.label} />
                </TableCell>
                <TableCell>
                  {t.completedByName ?? '–'}
                  {t.completedAt && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                      {timeOf(t.completedAt)}
                    </Typography>
                  )}
                </TableCell>
                <TableCell>
                  {t.review ? (
                    <Stars rating={t.review.rating} />
                  ) : t.reviewPending ? (
                    <Typography variant="caption" color="warning.main" sx={{ fontWeight: 600 }}>
                      {translate('bekliyor')}
                    </Typography>
                  ) : (
                    '–'
                  )}
                </TableCell>
                <TableCell align="right">
                  <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                    {t.status === 'DONE' && t.canReview && (
                      <Button size="small" onClick={() => onReview(t)} aria-label={`${t.title} ${t.review ? translate('puanı düzenle') : translate('değerlendir')}`}>
                        {t.review ? translate('Puanı düzenle') : translate('Değerlendir')}
                      </Button>
                    )}
                    {t.reportKey && (
                      <Button
                        size="small"
                        component={RouterLink}
                        to={`/panel/gorevler/rapor/gorev?key=${encodeURIComponent(t.reportKey)}`}
                        aria-label={translate('{title} geçmişi', { title: t.title })}
                      >
                        {translate('Geçmiş')}
                      </Button>
                    )}
                  </Stack>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </StackedTable>
  );
}

export function TaskDayPage() {
  const branches = useBranches();
  const businesses = useBusinesses();
  const [params, patch] = useUrlFilters();
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const day = validDay(params.get('gun'));
  const kind = validKind(params.get('tur'));
  const roleId = validId(params.get('rol'));
  const [reviewing, setReviewing] = useState<Task | null>(null);

  const q = useTaskDay({ day: day || undefined, branchId: branchId || undefined, targetKind: kind || undefined, roleId: roleId || undefined });
  const d = q.data;

  // Değerlendirme penceresi açıkken liste yenilenirse pencere güncel görevi göstersin.
  useEffect(() => {
    if (!reviewing || !d) return;
    const fresh = d.tasks.find((t) => t.id === reviewing.id);
    if (fresh && fresh !== reviewing) setReviewing(fresh);
  }, [d, reviewing]);

  const filtering = !!kind || !!roleId || !!branchId;
  const s = d?.summary;

  return (
    <>
      <PageHeader
        title={translate('Günün görevleri')}
        subtitle={d ? `${fmtLongDay(`${d.day}T12:00:00`)}${d.isToday ? translate(' · bugün') : ''}` : translate('Seçilen günün bütün görevleri, tek ekranda.')}
      />
      <TaskSubNav current="day" />

      <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
        <Stack direction="row" spacing={0.5} alignItems="center">
          <IconButton aria-label={translate('Önceki gün')} disabled={!d} onClick={() => d && patch({ gun: d.previousDay === d.today ? null : d.previousDay })}>
            <ChevronLeftIcon />
          </IconButton>
          <TextField
            label={translate('Gün')}
            type="date"
            size="small"
            value={d?.day ?? day}
            onChange={(e) => patch({ gun: validDay(e.target.value) && e.target.value !== d?.today ? e.target.value : null })}
            slotProps={{ inputLabel: { shrink: true } }}
          />
          <IconButton aria-label={translate('Sonraki gün')} disabled={!d} onClick={() => d && patch({ gun: d.nextDay === d.today ? null : d.nextDay })}>
            <ChevronRightIcon />
          </IconButton>
          {d && !d.isToday && (
            <Button size="small" onClick={() => patch({ gun: null })}>
              {translate('Bugüne dön')}
            </Button>
          )}
        </Stack>
        <BranchSelect
          branches={branches.data ?? []}
          businesses={businesses.data ?? []}
          value={branchId}
          onChange={(id) => {
            setBranchId(id);
            patch({ sube: id || null });
          }}
          allLabel={translate('Bütün şubeler')}
        />
        <ToggleButtonGroup
          exclusive
          size="small"
          value={kind || 'ALL'}
          onChange={(_e, v: string | null) => v && patch({ tur: v === 'ALL' ? null : v })}
          aria-label={translate('Görev türü')}
        >
          <ToggleButton value="ALL">{translate('Hepsi')}</ToggleButton>
          {KINDS.map((k) => (
            <ToggleButton key={k.value} value={k.value}>
              {translate(k.label)}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        {(d?.roles.length ?? 0) > 0 && (
          <TextField select size="small" label={translate('Rol')} value={roleId} onChange={(e) => patch({ rol: e.target.value || null })} sx={{ minWidth: 180 }}>
            <MenuItem value="">{translate('Bütün roller')}</MenuItem>
            {d!.roles.map((r) => (
              <MenuItem key={r.id} value={r.id}>
                {r.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        {(kind || roleId) && (
          <Button size="small" onClick={() => patch({ tur: null, rol: null })}>
            {translate('Süzgeçleri temizle')}
          </Button>
        )}
      </FilterRow>

      <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      {q.isPending && <Loading />}

      {d && s && (
        <>
          <Grid container spacing={1.5} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile label={translate('Toplam görev')} value={String(s.total)} note={translate('{ekip} ekip · {bireysel} bireysel · {rol} rol', { ekip: s.byKind.TEAM, bireysel: s.byKind.PERSON, rol: s.byKind.ROLE })} />
            </Grid>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile label={translate('Tamamlanan')} value={String(s.done)} note={s.total ? translate('{rateText} tamamlandı', { rateText: rateText(s.completionRate) }) : translate('görev yok')} />
            </Grid>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile
                label={translate('Açık')}
                value={String(s.open)}
                change={s.overdue ? translate('{n} gecikti', { n: s.overdue }) : undefined}
                trend="bad"
                note={s.overdue ? undefined : translate('geciken yok')}
              />
            </Grid>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile label={translate('Acil')} value={String(s.urgent)} note={s.carried ? translate('{n} görev önceki günden devretti', { n: s.carried }) : translate('devreden yok')} />
            </Grid>
            <Grid size={{ xs: 12, md: 2.4 }}>
              <StatTile label={translate('Değerlendirme bekleyen')} value={String(s.reviewPending)} note={translate('tamamlanıp puanlanmayan')} />
            </Grid>
          </Grid>
          {s.total > 0 && (
            <Box sx={{ mb: 2 }}>
              <Meter value={s.done} max={s.total} label={translate('Günün tamamlanma oranı')} />
            </Box>
          )}
          {d.tasks.length === 0 ? (
            <EmptyState
              title={filtering ? translate('Bu süzgeçlere uyan görev yok') : translate('Bu gün için görev yok')}
              text={
                filtering
                  ? translate('Şube, tür ya da rol seçimini değiştirerek tekrar bakabilirsiniz.')
                  : translate('Görevler sayfasından tek seferlik ya da tekrarlı görev tanımlayabilirsiniz.')
              }
              action={
                <Button component={RouterLink} to="/panel/gorevler" variant="outlined">
                  {translate('Görevlere git')}
                </Button>
              }
            />
          ) : (
            <DayTable tasks={d.tasks} onReview={setReviewing} />
          )}
        </>
      )}
      {reviewing && <ReviewDialog task={reviewing} onClose={() => setReviewing(null)} />}
    </>
  );
}
