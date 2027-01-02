import AddIcon from '@mui/icons-material/Add';
import BoltIcon from '@mui/icons-material/Bolt';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import SearchIcon from '@mui/icons-material/Search';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  InputAdornment,
  MenuItem,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { FormEvent, memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';

import type { ChecklistItem, StaffPerson, Task, TaskRecurrence, TaskRoleOption, TaskTemplate } from '../../api/types';
import { Gradual, useNarrowScreen } from '../../components/ResponsiveTable';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { Meter, SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { useDs } from '../../design/ds';
import { can } from '../../lib/permissions';
import { useAccountMutation, useBranches, useBranchStaff, useBusinesses, useTaskDay, useTaskReviewQueue, useTaskRoles, useTasks, useTaskTemplates } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { useAccess } from '../../lib/session';
import { useSafePost } from '../../lib/safePost';
import { isTaskHq, useTaskApprovalQueue } from '../../lib/taskFlow';
import { Stars, TaskCard } from '../staff/MyTasksPage';
import { BranchSelect, initialRecordBranch } from './BranchFilter';
import { Row, SimpleTable } from './SalesInsights';
import { TaskSubNav, useUrlFilters, validId } from './taskPages';
import {
  assigneesOf,
  checklistProgress,
  doneLine,
  filterTasks,
  groupDone,
  groupOpen,
  isLateDone,
  isOverdue,
  spanText,
  type TaskFilter,
  taskStats,
  workload,
  type WorkloadRow,
} from './taskInsights';
import {
  ChecklistFields,
  checklistBody,
  checklistFrom,
  checklistLines,
  emptyTarget,
  flagBody,
  FlagFields,
  targetBody,
  TargetFields,
  targetInvalid,
  type TemplateFill,
  TextInput,
} from './taskForm';
import { TaskRecurrencesSection } from './TaskRecurrences';
import { ReviewDialog } from './TaskReview';
import { StrandedTasks } from './StrandedTasks';
import { t as translate, currentLocale, dateFormat } from '../../i18n';

const pad = (n: number) => String(n).padStart(2, '0');
/** ISO → datetime-local alanının yerel değeri. */
function toLocalInput(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Satır satır yazılan kontrol listesi; eski maddelerin işaretleri ve kimlikleri
 * korunur (kimlik korununca maddenin fotoğrafları da maddede kalır).
 * `photo`: fotoğraf istenen maddelerin metinleri.
 */
export function parseChecklist(text: string, previous: ChecklistItem[] = [], photo?: string[]): ChecklistItem[] {
  return checklistLines(text).map((t) => {
    const prev = previous.find((p) => p.text === t);
    return { ...(prev?.id ? { id: prev.id } : {}), text: t, done: prev?.done ?? false, ...(photo ? { photoRequired: photo.includes(t) } : {}) };
  });
}

export function TasksPanelPage() {
  const { data: access } = useAccess();
  const navigate = useNavigate();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const [status, setStatus] = useState<'OPEN' | 'DONE' | 'APPROVAL' | 'REVIEW' | 'RECURRING'>('OPEN');
  const [editingRule, setEditingRule] = useState<TaskRecurrence | 'new' | null>(null);
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const [editing, setEditing] = useState<Task | 'new' | 'urgent' | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [reviewing, setReviewing] = useState<Task | null>(null);
  const [filter, setFilter] = useState<TaskFilter>({ q: '', assignee: '' });
  const recurring = status === 'RECURRING';
  const branch = branchId || undefined;
  // Açıklar + son 7 günde biten: kutucuklar ve açık sekmesi bundan beslenir.
  const live = useTasks({ branchId: branch });
  // Tamamlanan sekmesi daha eski kayıtları da gösterir.
  const doneAll = useTasks({ status: 'DONE', branchId: branch }, status === 'DONE');
  const remove = useAccountMutation((api, id: string) => api.delete(`/tasks/${id}`), ['tasks']);
  const remind = useAccountMutation((api, id: string) => api.post(`/tasks/${id}/remind`, {}), ['tasks']);
  const canCreate = can(access, 'TASK_MANAGE');
  // Şablon kitaplığından gelen "?sablon=" bağlantısı görev formunu şablonla açar.
  const [urlParams, patchUrl] = useUrlFilters();
  const templateParam = validId(urlParams.get('sablon'));
  const templateList = useTaskTemplates(false, !!templateParam && canCreate);
  const fromTemplate = templateParam ? (templateList.data?.find((x) => x.id === templateParam) ?? null) : null;
  useEffect(() => {
    if (fromTemplate) setEditing((cur) => cur ?? 'new');
  }, [fromTemplate]);
  // Merkezin "Onayları aç" bağlantısı doğrudan onay kuyruğunu açar.
  const wantsApprovals = urlParams.get('durum') === 'onay';
  useEffect(() => {
    if (wantsApprovals) setStatus('APPROVAL');
  }, [wantsApprovals]);
  // Değerlendirme bekleyenler: sekme başlığındaki sayı için her zaman okunur.
  const queue = useTaskReviewQueue({ branchId: branch }, canCreate);
  // Onay bekleyenler yalnız merkeze gelir; sekme iş varken görünür.
  const approvals = useTaskApprovalQueue(branch, canCreate && isTaskHq(access));
  const now = new Date();

  const liveList = live.data ?? [];
  const stats = useMemo(() => taskStats(liveList), [liveList]);
  const people = useMemo(() => assigneesOf([...liveList, ...(doneAll.data ?? [])]), [liveList, doneAll.data]);
  const phone = useNarrowScreen();
  const openGroups = useMemo(() => groupOpen(filterTasks(liveList, filter)), [liveList, filter]);
  const load = useMemo(() => workload(liveList), [liveList]);
  const doneList = filterTasks(doneAll.data ?? [], filter);
  const openPerson = can(access, 'MEMBER_VIEW') ? (id: string) => navigate(`/panel/kisiler/${id}`) : undefined;

  const actions = (t: Task) =>
    t.canManage && (
      <>
        {t.status === 'DONE' && t.canReview && (
          <Button size="small" variant={t.review ? 'text' : 'outlined'} onClick={() => setReviewing(t)} aria-label={`${t.title} ${t.review ? translate('değerlendirmesini düzenle') : translate('değerlendir')}`}>
            {t.review ? translate('Puanı düzenle') : translate('Değerlendir')}
          </Button>
        )}
        <IconButton size="small" aria-label={translate('{title} düzenle', { title: t.title })} onClick={() => setEditing(t)}>
          <EditIcon fontSize="small" />
        </IconButton>
        <IconButton size="small" aria-label={translate('{title} sil', { title: t.title })} onClick={() => setDeleting(t)}>
          <DeleteIcon fontSize="small" />
        </IconButton>
      </>
    );
  const filtered = !!(filter.q.trim() || filter.assignee);

  return (
    <>
      <PageHeader
        title={translate('Görevler')}
        subtitle={translate('Şubeye ya da bir kişiye iş verin. Personel telefonundan işaretler, fotoğrafla kanıtlar.')}
        action={
          canCreate && (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap justifyContent="flex-end">
              <Button variant="outlined" color="error" startIcon={<BoltIcon />} onClick={() => setEditing('urgent')}>
                {translate('Yeni acil görev')}
              </Button>
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => (recurring ? setEditingRule('new') : setEditing('new'))}>
                {recurring ? translate('Tekrarlı görev ekle') : translate('Görev ekle')}
              </Button>
            </Stack>
          )
        }
      />
      {canCreate && <TaskSubNav current="list" />}
      {!recurring && status !== 'REVIEW' && status !== 'APPROVAL' && !live.isPending && !live.error && (
        <Grid container spacing={1.5} sx={{ mb: 2 }}>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Açık görev')} value={String(stats.open)} note={stats.noDue ? translate('{noDue} tanesinin son zamanı yok', { noDue: stats.noDue }) : translate('hepsinin son zamanı var')} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile
              label={translate('Süresi geçen|gecikme')}
              value={String(stats.overdue)}
              trend={stats.overdue ? 'bad' : 'neutral'}
              change={stats.oldestOverdueHours !== null ? translate('en eskisi {sure} gecikti', { sure: spanText(stats.oldestOverdueHours) }) : undefined}
              note={stats.overdue ? undefined : translate('geciken görev yok')}
            />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Bugün bitmesi gereken')} value={String(stats.dueToday)} note={translate('bugün {doneToday} görev tamamlandı', { doneToday: stats.doneToday })} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile
              label={translate('Son 7 günde biten')}
              value={String(stats.done7)}
              trend={stats.onTimeRate7 === null ? 'neutral' : stats.onTimeRate7 >= 90 ? 'good' : stats.onTimeRate7 < 70 ? 'bad' : 'neutral'}
              change={stats.onTimeRate7 !== null ? translate('%{oran} zamanında', { oran: stats.onTimeRate7 }) : undefined}
              note={stats.lateDone7 ? translate('{n} tanesi geç bitti', { n: stats.lateDone7 }) : stats.onTimeRate7 === null ? translate('son zamanlı görev bitmedi') : translate('hepsi zamanında')}
            />
          </Grid>
        </Grid>
      )}
      {canCreate && status === 'OPEN' && (
        <StrandedTasks
          branchId={branch}
          showBranch={!branch && (branches.data?.length ?? 0) > 1}
          onEdit={(id) => {
            const found = liveList.find((x) => x.id === id);
            if (found) setEditing(found);
          }}
        />
      )}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 2, '& > .MuiFormControl-root': { width: { xs: '100%', md: 'auto' }, minWidth: { md: 180 } } }} alignItems={{ md: 'center' }} useFlexGap flexWrap="wrap">
        <ToggleButtonGroup exclusive size="small" value={status} onChange={(_, v) => v && setStatus(v)} aria-label={translate('Durum')}>
          <ToggleButton value="OPEN">{live.data ? translate('Açık ({n})', { n: stats.open }) : translate('Açık')}</ToggleButton>
          <ToggleButton value="DONE">{translate('Tamamlanan')}</ToggleButton>
          {!!(approvals.data?.count || status === 'APPROVAL') && <ToggleButton value="APPROVAL">{translate('Onay bekleyen ({n})', { n: approvals.data?.count ?? 0 })}</ToggleButton>}
          {canCreate && <ToggleButton value="REVIEW">{queue.data ? translate('Değerlendirme bekleyen ({n})', { n: queue.data.summary.pending }) : translate('Değerlendirme bekleyen')}</ToggleButton>}
          {canCreate && <ToggleButton value="RECURRING">{translate('Tekrarlı')}</ToggleButton>}
        </ToggleButtonGroup>
        {(branches.data?.length ?? 0) > 1 && (
          <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel={translate('Bütün şubeler')} />
        )}
        {!recurring && status !== 'REVIEW' && status !== 'APPROVAL' && (
          <>
            <TextField select size="small" label={translate('Kime')} value={filter.assignee} onChange={(e) => setFilter({ ...filter, assignee: e.target.value })} sx={{ minWidth: 180 }}>
              <MenuItem value="">{translate('Herkes')}</MenuItem>
              <MenuItem value="TEAM">{translate('Şubedeki herkese verilen')}</MenuItem>
              {people.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {p.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              placeholder={translate('Görev ara')}
              value={filter.q}
              onChange={(e) => setFilter({ ...filter, q: e.target.value })}
              slotProps={{
                htmlInput: { 'aria-label': translate('Görev ara') },
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon fontSize="small" />
                    </InputAdornment>
                  ),
                },
              }}
            />
          </>
        )}
      </Stack>
      {recurring ? (
        <TaskRecurrencesSection
          branchId={branchId}
          branches={branches.data ?? []}
          businesses={businesses.data ?? []}
          editing={editingRule}
          setEditing={setEditingRule}
        />
      ) : status === 'APPROVAL' ? (
        approvals.isPending ? (
          <Loading />
        ) : approvals.error ? (
          <ErrorAlert error={approvals.error} onRetry={() => approvals.refetch()} />
        ) : !approvals.data?.tasks.length ? (
          <EmptyState title={translate('Onay bekleyen görev yok')} text={translate('Şubelerin onaya gönderdiği görevler burada sıraya girer.')} />
        ) : (
          <Grid container spacing={1.5}>
            {approvals.data.tasks.map((t) => (
              <Grid key={t.id} size={{ xs: 12, md: 6 }}>
                <TaskCard task={t} />
              </Grid>
            ))}
          </Grid>
        )
      ) : status === 'REVIEW' ? (
        <ReviewQueue queue={queue} onReview={setReviewing} />
      ) : status === 'OPEN' ? (
        <>
          <ErrorAlert error={live.error ?? remove.error ?? remind.error} />
          {live.isPending ? (
            <Loading />
          ) : stats.open === 0 && !filtered ? (
            <EmptyState
              title={translate('Açık görev yok')}
              text={canCreate ? translate('Örneğin açılış ve kapanış kontrol listeleri ekleyebilirsiniz. Her gün yinelenenler için Tekrarlı sekmesini kullanın.') : undefined}
            />
          ) : (
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, md: 8 }}>
                {openGroups.length === 0 ? (
                  <EmptyState title={translate('Bu süzgece uyan açık görev yok')} />
                ) : (
                  <Stack spacing={3}>
                    {openGroups.map((g) => (
                      <Box component="section" aria-label={`${g.label} (${g.tasks.length})`} key={g.key}>
                        <GroupHeader label={g.label} count={g.tasks.length} status={g.key === 'overdue' ? 'critical' : g.key === 'today' ? 'behind' : undefined} />
                        <Gradual rows={g.tasks} step={10}>
                          {(tasks) => (
                            <Grid container spacing={1.5}>
                              {tasks.map((t) => (
                                <Grid key={t.id} size={{ xs: 12, lg: 6 }}>
                                  <TaskCard task={t} actions={actions(t)} compact={phone} />
                                  <TaskMeta task={t} now={now} onRemind={t.canManage && g.key === 'overdue' ? () => remind.mutate(t.id) : undefined} reminding={remind.isPending} />
                                </Grid>
                              ))}
                            </Grid>
                          )}
                        </Gradual>
                      </Box>
                    ))}
                  </Stack>
                )}
              </Grid>
              <Grid size={{ xs: 12, md: 4 }}>
                <WorkloadCard rows={load} onOpen={openPerson} />
              </Grid>
            </Grid>
          )}
        </>
      ) : (
        <>
          <ErrorAlert error={doneAll.error ?? remove.error} />
          {doneAll.isPending ? (
            <Loading />
          ) : doneList.length === 0 ? (
            <EmptyState title={filtered ? translate('Bu süzgece uyan tamamlanan görev yok') : translate('Tamamlanan görev yok')} />
          ) : (
            <Stack spacing={3}>
              {groupDone(doneList).map((g) => (
                <Box component="section" aria-label={translate('{gun} tamamlanan ({n})', { gun: g.label, n: g.tasks.length })} key={g.day}>
                  <GroupHeader label={g.label} count={g.tasks.length} note={lateNote(g.tasks)} />
                  <Gradual rows={g.tasks} step={10}>
                    {(tasks) => (
                      <Grid container spacing={1.5}>
                        {tasks.map((t) => (
                          <Grid key={t.id} size={{ xs: 12, md: 6 }}>
                            <TaskCard task={t} actions={actions(t)} compact={phone} />
                            <TaskMeta task={t} now={now} />
                          </Grid>
                        ))}
                      </Grid>
                    )}
                  </Gradual>
                </Box>
              ))}
            </Stack>
          )}
        </>
      )}
      {reviewing && <ReviewDialog task={reviewing} onClose={() => setReviewing(null)} />}
      {editing && (
        <TaskDialog
          task={editing === 'new' || editing === 'urgent' ? null : editing}
          urgent={editing === 'urgent'}
          template={editing === 'new' ? fromTemplate : null}
          defaultBranchId={initialRecordBranch(branches.data, branchId)}
          branches={branches.data ?? []}
          businesses={businesses.data ?? []}
          onClose={() => {
            setEditing(null);
            if (templateParam) patchUrl({ sablon: null });
          }}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        title={translate('Görevi sil')}
        text={
          deleting
            ? translate('"{title}" silinsin mi? Görevin fotoğrafları, notları ve değerlendirmesi de silinir; bu işlem geri alınamaz.', { title: deleting.title }) + (deleting.recurrenceId ? translate(' Tekrar kuralı etkilenmez.') : '')
            : ''
        }
        confirmLabel={translate('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      />
    </>
  );
}

function lateNote(tasks: Task[]): string | undefined {
  const late = tasks.filter(isLateDone).length;
  return late ? translate('{late} tanesi geç bitti', { late }) : undefined;
}

function GroupHeader({ label, count, status, note }: { label: string; count: number; status?: 'critical' | 'behind'; note?: string }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
      <Typography variant="subtitle1" fontWeight={700} component="h2">
        {label}
      </Typography>
      {status ? <StatusBadge status={status} label={String(count)} /> : <Typography color="text.secondary">{count}</Typography>}
      {note && (
        <Typography variant="body2" color="text.secondary">
          · {note}
        </Typography>
      )}
    </Stack>
  );
}

/** Kartın altındaki ince satır: kontrol listesi ilerlemesi, gecikme, kimin tamamladığı, puan, rapor bağlantısı. */
function TaskMeta({ task, now, onRemind, reminding }: { task: Task; now: Date; onRemind?: () => void; reminding?: boolean }) {
  const ds = useDs();
  const progress = checklistProgress(task);
  const overdueHours = isOverdue(task, now) ? Math.floor((now.getTime() - Date.parse(task.dueAt!)) / 3_600_000) : null;
  const done = task.status === 'DONE' ? doneLine(task) : '';
  const reminded = task.lastRemindedAt ? Math.floor((now.getTime() - Date.parse(task.lastRemindedAt)) / 60_000) : null;
  if (!progress && overdueHours === null && !done && !task.reportKey) return null;
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ px: 1, pt: 0.75 }} flexWrap="wrap" useFlexGap data-testid={`gorev-ozet-${task.id}`}>
      {progress && task.status === 'OPEN' && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ flex: 1, maxWidth: 140 }}>
            <Meter value={progress.done} max={progress.total} label={translate('{title} kontrol listesi', { title: task.title })} height={6} />
          </Box>
          <Typography variant="caption" color="text.secondary">
            {translate('{bitti}/{toplam} madde', { bitti: progress.done, toplam: progress.total })}
          </Typography>
        </Stack>
      )}
      {overdueHours !== null && (
        <Typography variant="caption" sx={{ color: ds.crit, fontWeight: 600 }}>
          {translate('{sure} gecikti', { sure: spanText(overdueHours) })}
        </Typography>
      )}
      {onRemind && overdueHours !== null && (
        <Button size="small" onClick={onRemind} disabled={reminding || (reminded !== null && reminded < 60)} aria-label={translate('{title} hatırlat', { title: task.title })}>
          {reminded !== null && reminded < 60 ? translate('{dk} dk önce hatırlatıldı', { dk: Math.max(1, reminded) }) : translate('Hatırlat')}
        </Button>
      )}
      {done && (
        <Typography variant="caption" sx={{ color: isLateDone(task) ? ds.warn : 'text.secondary' }}>
          {done}
        </Typography>
      )}
      {task.status === 'DONE' && task.review && (
        <Typography variant="caption" color="text.secondary">
          <Stars rating={task.review.rating} /> {task.review.rating} / 5
        </Typography>
      )}
      {task.status === 'DONE' && !task.review && task.reviewPending && (
        <Typography variant="caption" sx={{ color: ds.warn, fontWeight: 600 }}>
          {translate('değerlendirme bekliyor')}
        </Typography>
      )}
      {task.reportKey && task.canManage && (
        <Button component={RouterLink} to={`/panel/gorevler/rapor/gorev?key=${encodeURIComponent(task.reportKey)}`} size="small" sx={{ ml: 'auto' }} aria-label={translate('{title} geçmişi', { title: task.title })}>
          {translate('Geçmiş')}
        </Button>
      )}
    </Stack>
  );
}

/** "Değerlendirme bekleyen" sekmesi: özet kutucukları ve en çok bekleyen üstte liste. */
function ReviewQueue({ queue, onReview }: { queue: ReturnType<typeof useTaskReviewQueue>; onReview(t: Task): void }) {
  const ds = useDs();
  if (queue.isPending) return <Loading />;
  if (queue.error) return <ErrorAlert error={queue.error} onRetry={() => queue.refetch()} />;
  const { summary, tasks } = queue.data!;
  return (
    <>
      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Değerlendirme bekleyen')} value={String(summary.pending)} note={translate('son 30 günde tamamlanan')} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile
            label={translate('Geciken değerlendirme')}
            value={String(summary.late)}
            trend={summary.late ? 'bad' : 'neutral'}
            note={translate('{saat} saatten uzun bekleyen', { saat: summary.lateAfterHours })}
          />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Son 7 günde değerlendirilen')} value={String(summary.reviewed7)} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile
            label={translate('Ortalama puan')}
            value={summary.averageRating30 === null ? '-' : summary.averageRating30.toLocaleString(currentLocale(), { maximumFractionDigits: 1 })}
            note={summary.averageRating30 === null ? translate('son 30 günde puan yok') : translate('5 üzerinden, son 30 gün')}
          />
        </Grid>
      </Grid>
      {tasks.length === 0 ? (
        <EmptyState title={translate('Değerlendirme bekleyen görev yok')} text={translate('Tamamlanan görevler burada sıraya girer. Kendi tamamladığınız görevler listeye düşmez.')} />
      ) : (
        <SimpleTable label={translate('Değerlendirme bekleyen görevler')} head={[translate('Görev'), translate('Tamamlayan'), translate('Tamamlanma'), translate('Kanıt'), translate('Bekleme'), '']} empty={false} emptyText="">
          {tasks.map((t) => (
            <Row
              key={t.id}
              cells={[
                <span key="t">
                  {t.title}
                  <Typography component="span" variant="caption" color="text.secondary">
                    {` · ${t.branchName}`}
                  </Typography>
                </span>,
                t.completedByName ?? '-',
                <span key="c" style={{ color: t.onTime === false ? ds.warn : undefined }}>
                  {t.completedAt ? dateFormat({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(t.completedAt)) : '-'}
                  {t.onTime === false && translate(' (geç)')}
                </span>,
                [t.photos.length ? translate('{n} fotoğraf', { n: t.photos.length }) : null, t.completionNote ? translate('açıklama') : null, t.checklist.length ? translate('{bitti}/{toplam} madde', { bitti: t.checklist.filter((i) => i.done).length, toplam: t.checklist.length }) : null]
                  .filter(Boolean)
                  .join(' · ') || '-',
                (t.waitingHours ?? 0) >= summary.lateAfterHours ? (
                  <StatusBadge key="w" status="critical" label={spanText(t.waitingHours ?? 0)} />
                ) : (
                  spanText(t.waitingHours ?? 0)
                ),
                <Button key="b" size="small" variant="outlined" onClick={() => onReview(t)} aria-label={translate('{title} değerlendir', { title: t.title })}>
                  {translate('Değerlendir')}
                </Button>,
              ]}
            />
          ))}
        </SimpleTable>
      )}
    </>
  );
}

function WorkloadCard({ rows, onOpen }: { rows: WorkloadRow[]; onOpen?: (id: string) => void }) {
  return (
    <SectionCard title={translate('Kimde ne var')} subtitle={translate('Açık görevler ve son 7 günde bitenler')}>
      {rows.length === 0 ? (
        <Typography color="text.secondary">{translate('Görev yok.')}</Typography>
      ) : (
        <SimpleTable label={translate('Kişiye göre görevler')} head={[translate('Kişi'), translate('Açık'), translate('Geciken'), translate('7 günde biten')]} empty={false} emptyText="">
          {rows.map((r) => (
            <Row
              key={r.id ?? 'TEAM'}
              onClick={r.id && onOpen ? () => onOpen(r.id!) : undefined}
              cells={[
                r.name,
                r.open,
                r.overdue ? <StatusBadge key="o" status="critical" label={String(r.overdue)} /> : '0',
                r.lateDone7 ? translate('{biten} ({gec} geç)', { biten: r.done7, gec: r.lateDone7 }) : r.done7,
              ]}
            />
          ))}
        </SimpleTable>
      )}
    </SectionCard>
  );
}

const NO_STAFF: StaffPerson[] = [];
const NO_ROLES: TaskRoleOption[] = [];
/** Şube seçimi: yalnızca seçim değişince yeniden çizilir. */
const BranchField = memo(BranchSelect);

function TaskDialog(props: {
  task: Task | null;
  /** "Yeni acil görev" kısayolu: tek seferlik, ekip görevi, acil; hemen bildirilir. */
  urgent?: boolean;
  /** Şablon kitaplığından "Bu şablonla görev aç": form şablonla dolu açılır. */
  template?: TaskTemplate | null;
  defaultBranchId: string;
  branches: Parameters<typeof BranchSelect>[0]['branches'];
  businesses: Parameters<typeof BranchSelect>[0]['businesses'];
  onClose(): void;
}) {
  const t = props.task;
  const [branchId, setBranchId] = useState(t?.branchId ?? props.defaultBranchId);
  const [title, setTitle] = useState(t?.title ?? '');
  const tpl0 = t ? null : (props.template ?? null);
  const [description, setDescription] = useState(t?.description ?? tpl0?.description ?? '');
  const [assigneeId, setAssignee] = useState(t?.assigneeId ?? '');
  const [roleIds, setRoleIds] = useState<string[]>(t?.roleIds ?? []);
  const [target, setTarget] = useState(emptyTarget);
  const [dueAt, setDueAt] = useState(toLocalInput(t?.dueAt ?? null));
  const [plannedAt, setPlannedAt] = useState(toLocalInput(t?.plannedStartAt ?? null));
  const [approval, setApproval] = useState(t?.approvalRequired ?? false);
  const { data: access } = useAccess();
  // Sunucu merkez onayını ve planlı başlamayı aynı sürümde getirdi.
  const hq = isTaskHq(access);
  const features = useTaskDay({ branchId: branchId || undefined }, !t && !!branchId);
  const supported = t ? t.approvalRequired !== undefined : !!features.data?.acceptsApproval;
  const canApproval = supported && (t ? !!t.canSetApproval : hq);
  // Merkez onaylı görevin tanımını yalnız merkez değiştirir; şube kişi ve aciliyet seçer.
  const locked = !!t?.approvalRequired && !t.canSetApproval;
  const plannedLate = supported && !!plannedAt && !!dueAt && plannedAt >= dueAt;
  const [checklist, setChecklist] = useState(checklistFrom(t?.checklist ?? tpl0?.items ?? []));
  const [flags, setFlags] = useState({
    photoRequired: t?.photoRequired ?? tpl0?.photoRequired ?? false,
    noteRequired: t?.noteRequired ?? tpl0?.noteRequired ?? false,
    urgent: t?.urgent ?? !!props.urgent,
  });
  const [templateName, setTemplateName] = useState<string | null>(tpl0?.name ?? null);
  const [templateId, setTemplateId] = useState<string | null>(tpl0?.id ?? null);
  const staff = useBranchStaff(branchId || undefined);
  const roles = useTaskRoles();
  const safe = useSafePost();
  const save = useAccountMutation(
    (api, body: object) => (t ? api.patch(`/tasks/${t.id}`, body) : safe.post(api, props.urgent ? '/tasks/urgent' : '/tasks', body)),
    ['tasks'],
  );
  const onBranch = useCallback((v: string) => {
    setBranchId(v);
    setTarget((cur) => ({ ...cur, people: {} }));
  }, []);
  const onTemplate = useCallback((tpl: TemplateFill) => {
    setTemplateName(tpl.name);
    setTemplateId(tpl.id);
    setDescription((d) => (!d.trim() && tpl.description ? tpl.description : d));
    setFlags((f) => ({ ...f, photoRequired: f.photoRequired || tpl.photoRequired, noteRequired: f.noteRequired || tpl.noteRequired }));
  }, []);
  const isRole = t?.targetKind === 'ROLE';
  const invalid = title.trim().length < 2 || !branchId || (!t && targetInvalid(target)) || (isRole && roleIds.length === 0) || plannedLate;

  function submit(e: FormEvent) {
    e.preventDefault();
    const due = dueAt ? new Date(dueAt).toISOString() : null;
    if (t) {
      if (locked) {
        save.mutate({ ...(isRole ? { roleIds } : { assigneeId: assigneeId || null }), urgent: flags.urgent }, { onSuccess: props.onClose });
        return;
      }
      save.mutate(
        {
          title: title.trim(),
          description: description.trim() || null,
          ...(isRole ? { roleIds } : { assigneeId: assigneeId || null }),
          dueAt: due,
          checklist: parseChecklist(checklist.text, t.checklist, t.checklist.some((i) => i.id) || checklist.photo.length ? checklist.photo : undefined),
          ...flagBody(flags, t.noteRequired !== undefined),
          ...(supported ? { plannedStartAt: plannedAt ? new Date(plannedAt).toISOString() : null } : {}),
          ...(canApproval && approval !== !!t.approvalRequired ? { approvalRequired: approval } : {}),
        },
        { onSuccess: props.onClose },
      );
    } else {
      save.mutate(
        {
          branchId,
          title: title.trim(),
          description: description.trim() || undefined,
          ...targetBody(target),
          dueAt: due ?? undefined,
          checklist: checklistBody(checklist),
          ...flagBody(flags, false),
          ...(templateId ? { templateId } : {}),
          ...(supported && plannedAt ? { plannedStartAt: new Date(plannedAt).toISOString() } : {}),
          ...(canApproval && approval ? { approvalRequired: true } : {}),
        },
        { onSuccess: props.onClose },
      );
    }
  }

  return (
    <Dialog open onClose={save.isPending ? undefined : props.onClose} maxWidth="sm" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t ? translate('Görevi düzenle') : props.urgent ? translate('Yeni acil görev') : translate('Görev ekle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            {props.urgent && (
              <Typography variant="body2" color="text.secondary">
                {translate('Acil görev kaydedildiği anda hedefteki herkese bildirilir ve görev listelerinin en üstünde durur. Son zaman yazmazsanız "şimdi" sayılır.')}
              </Typography>
            )}
            {!t && (
              <BranchField branches={props.branches} businesses={props.businesses} value={branchId} onChange={onBranch} fullWidth required />
            )}
            {locked && <Alert severity="info">{translate('Bu görev merkez onaylı. Şubede yalnız kişiyi ve aciliyeti değiştirebilirsiniz.')}</Alert>}
            {!locked && (
              <>
                <TextInput label={translate('Başlık')} value={title} onValue={setTitle} required autoFocus />
                <TextInput label={translate('Açıklama')} value={description} onValue={setDescription} multiline minRows={2} />
              </>
            )}
            {!t ? (
              <TargetFields value={target} onChange={setTarget} staff={staff.data ?? NO_STAFF} roles={roles.data ?? NO_ROLES} urgent={flags.urgent} />
            ) : isRole ? (
              <TextField
                select
                label={translate('Roller')}
                value={roleIds}
                onChange={(e) => setRoleIds(typeof e.target.value === 'string' ? e.target.value.split(',') : (e.target.value as unknown as string[]))}
                slotProps={{ select: { multiple: true } }}
                helperText={translate('Bu rolleri taşıyan, şubede çalışan herkes görür.')}
              >
                {(roles.data ?? (t.roleIds ?? []).map((id, i) => ({ id, name: t.roleNames?.[i] ?? translate('Rol') }))).map((r) => (
                  <MenuItem key={r.id} value={r.id}>
                    {r.name}
                  </MenuItem>
                ))}
              </TextField>
            ) : (
              <TextField select label={translate('Görev kimde')} value={assigneeId} onChange={(e) => setAssignee(e.target.value)}>
                <MenuItem value="">{translate('Şubedeki herkes')}</MenuItem>
                {(staff.data ?? []).map((p) => (
                  <MenuItem key={p.membershipId} value={p.membershipId}>
                    {p.fullName}
                  </MenuItem>
                ))}
              </TextField>
            )}
            {locked ? (
              <FormControlLabel
                control={<Switch color="error" checked={flags.urgent} onChange={(e) => setFlags({ ...flags, urgent: e.target.checked })} />}
                label={translate('Acil görev: hedefteki herkese hemen bildir')}
              />
            ) : (
              <>
                {supported && (
                  <TextInput
                    type="datetime-local"
                    label={translate('Planlanan başlama')}
                    value={plannedAt}
                    onValue={setPlannedAt}
                    error={plannedLate}
                    helperText={plannedLate ? translate('Başlama, son zamandan önce olmalı.') : translate('Yazarsanız görev takviminde saatiyle görünür.')}
                  />
                )}
                <TextInput type="datetime-local" label={translate('Son zaman')} value={dueAt} onValue={setDueAt} />
                <ChecklistFields value={checklist} onChange={setChecklist} library onTemplate={onTemplate} />
              </>
            )}
            {templateName && (
              <Typography variant="caption" color="text.secondary">
                "{templateName}{translate('" şablonu uygulandı; maddeleri bu görev için değiştirebilirsiniz.')}
              </Typography>
            )}
            {!locked && <FlagFields value={flags} onChange={setFlags} />}
            {canApproval && (
              <Box>
                <FormControlLabel control={<Switch checked={approval} onChange={(e) => setApproval(e.target.checked)} />} label={translate('Bitince merkez onaylasın')} />
                <Typography variant="caption" color="text.secondary" component="p">
                  {translate('Şube bitirince görev size gelir. Onaylarsınız ya da nedenini yazıp geri gönderirsiniz.')}
                </Typography>
              </Box>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={props.onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" color={flags.urgent && !t ? 'error' : 'primary'} disabled={save.isPending || invalid}>
            {props.urgent ? translate('Kaydet ve bildir') : translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
