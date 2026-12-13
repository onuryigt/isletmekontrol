import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { ManagedBranch, Task } from '../../api/types';
import { fmtDateTime } from '../../lib/format';
import { useAccountMutation, useMyBranches, useReviewQueue, useTeamTasks } from '../../lib/queries';
import { Banner, Button, Card, Chip, Empty, ErrorBanner, Field, Loading } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';
import { ManagerOnly } from './ManagerOnly';

type Status = 'OPEN' | 'DONE' | 'REVIEW';

export function checklistProgress(task: Pick<Task, 'checklist'>): string | null {
  if (!task.checklist.length) return null;
  const done = task.checklist.filter((i) => i.done).length;
  return `${done}/${task.checklist.length} madde`;
}

export function isOverdue(task: Pick<Task, 'status' | 'dueAt'>, now = new Date()): boolean {
  return task.status === 'OPEN' && !!task.dueAt && new Date(task.dueAt) < now;
}

/** Yatay seçim düğmeleri (şube, durum, kişi). */
export function ChoiceChips<T extends string>({
  items,
  value,
  onChange,
  label,
}: {
  items: { key: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <View accessibilityLabel={label} style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: space(1) }}>
      {items.map((it) => {
        const active = it.key === value;
        return (
          <Pressable
            key={it.key}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            accessibilityLabel={it.label}
            onPress={() => onChange(it.key)}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: active ? colors.primary : colors.border,
              backgroundColor: active ? colors.primary : '#fff',
              marginRight: 8,
              marginBottom: 8,
            }}
          >
            <Text style={{ color: active ? '#fff' : colors.text }}>{it.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export const branchLabel = (b: ManagedBranch, all: ManagedBranch[]) =>
  new Set(all.map((x) => x.businessId)).size > 1 ? `${b.businessName} · ${b.name}` : b.name;

/** Görevin kime verildiği (43. aşama hedef türleri). */
export function targetText(task: Pick<Task, 'targetKind' | 'roleNames' | 'assigneeName'>): string {
  if (task.targetKind === 'ROLE') return task.roleNames?.length ? `Rol: ${task.roleNames.join(', ')}` : 'Rol tabanlı';
  return task.assigneeName ?? 'Şubedeki herkes';
}

/** Görevin işaretleri: acil, açıklama zorunlu, fotoğraf zorunlu. */
export function taskFlags(task: Pick<Task, 'urgent' | 'noteRequired' | 'photoRequired'>): string[] {
  return [task.urgent ? 'Acil' : null, task.noteRequired ? 'Açıklama zorunlu' : null, task.photoRequired ? 'Fotoğraf zorunlu' : null].filter((x): x is string => !!x);
}

function TeamTaskRow({ task }: { task: Task }) {
  const progress = checklistProgress(task);
  const overdue = isOverdue(task);
  const flags = taskFlags(task);
  return (
    <Card accessibilityLabel={task.title} style={{ marginBottom: space(1.5), opacity: task.status === 'DONE' ? 0.8 : 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
        <Text style={{ fontWeight: '700', color: colors.text, flex: 1 }}>{task.title}</Text>
        {task.status === 'DONE' ? <Chip label="Tamamlandı" color={colors.success} /> : null}
        {overdue ? <Chip label="Gecikti" color={colors.danger} /> : null}
      </View>
      <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
        {targetText(task)} · {task.branchName}
      </Text>
      {flags.length ? <Text style={{ color: task.urgent ? colors.danger : colors.muted, fontSize: 13, marginTop: 2 }}>{flags.join(' · ')}</Text> : null}
      <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
        {task.dueAt ? `Son: ${fmtDateTime(task.dueAt)}` : 'Son tarih yok'}
        {progress ? ` · ${progress}` : ''}
      </Text>
      {task.status === 'DONE' && task.completedByName ? (
        <Text style={{ color: colors.success, fontSize: 13, marginTop: 2 }}>
          {task.completedByName} tamamladı{task.completedAt ? ` · ${fmtDateTime(task.completedAt)}` : ''}
        </Text>
      ) : null}
      {task.completionNote ? <Text style={{ color: colors.text, fontSize: 13, marginTop: 2 }}>Not: {task.completionNote}</Text> : null}
      {task.review ? (
        <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
          Puan {task.review.rating}/5{task.review.comment ? ` · ${task.review.comment}` : ''}
        </Text>
      ) : null}
    </Card>
  );
}

const RATINGS = ['1', '2', '3', '4', '5'] as const;

/** Değerlendirme bekleyen tamamlanmış görev: 1-5 puan ve isteğe bağlı yorum. */
function ReviewRow({ task }: { task: Task & { waitingHours?: number | null } }) {
  const [rating, setRating] = useState<string>('');
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const review = useAccountMutation(
    (api, body: { rating: number; comment?: string }) => api.post<Task>(`/tasks/${task.id}/review`, body),
    ['task-review-queue', 'tasks'],
  );
  function submit() {
    if (!rating) return setError('1 ile 5 arasında bir puan seçin.');
    setError(null);
    review.mutate({ rating: Number(rating), comment: comment.trim() || undefined });
  }
  return (
    <Card accessibilityLabel={`${task.title} değerlendirme`} style={{ marginBottom: space(1.5) }}>
      <Text style={{ fontWeight: '700', color: colors.text }}>{task.title}</Text>
      <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
        {task.completedByName ?? targetText(task)} · {task.branchName}
        {task.completedAt ? ` · ${fmtDateTime(task.completedAt)}` : ''}
      </Text>
      {task.completionNote ? <Text style={{ color: colors.text, fontSize: 13, marginTop: 2 }}>Not: {task.completionNote}</Text> : null}
      {checklistProgress(task) ? <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>{checklistProgress(task)}</Text> : null}
      {task.photos?.length ? <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>{task.photos.length} fotoğraf (web panelinde büyük görünür)</Text> : null}
      <Text style={{ color: colors.muted, fontSize: 13, marginTop: space(1), marginBottom: 6 }}>Puan</Text>
      <ChoiceChips label={`${task.title} puanı`} value={rating} onChange={setRating} items={RATINGS.map((r) => ({ key: r, label: r }))} />
      <Field label="Yorum (isteğe bağlı)" value={comment} onChangeText={setComment} maxLength={1000} />
      {error ? <Banner tone="error">{error}</Banner> : null}
      <ErrorBanner error={review.error} />
      <View style={{ alignItems: 'flex-start' }}>
        <Button title="Değerlendir" onPress={submit} loading={review.isPending} />
      </View>
    </Card>
  );
}

function ReviewQueueList({ branchId }: { branchId: string }) {
  const queue = useReviewQueue(branchId || undefined);
  const tasks = queue.data?.tasks ?? [];
  const sum = queue.data?.summary;
  if (queue.isPending) return <Loading />;
  return (
    <>
      <ErrorBanner error={queue.error} />
      {sum ? (
        <Text style={{ color: colors.muted, marginBottom: space(1) }}>
          {sum.pending} görev bekliyor{sum.late ? `, ${sum.late} tanesi ${sum.lateAfterHours} saatten uzun süredir` : ''}
          {sum.averageRating30 !== null ? ` · son 30 gün ortalama ${sum.averageRating30}/5` : ''}
        </Text>
      ) : null}
      {tasks.length === 0 ? <Empty title="Değerlendirme bekleyen görev yok" text="Tamamlanan görevleri burada puanlayabilirsiniz." /> : tasks.map((t) => <ReviewRow key={t.id} task={t} />)}
    </>
  );
}

/** Yönetici: ekibe verilen görevler (açık / tamamlanan), şubeye göre süzülür. */
export function TeamTasksBody({ initialStatus = 'OPEN', created }: { initialStatus?: Status; created?: boolean }) {
  const router = useRouter();
  const [status, setStatus] = useState<Status>(initialStatus);
  const [branchId, setBranchId] = useState<string>('');
  const branches = useMyBranches('TASK_MANAGE');
  const tasks = useTeamTasks({ status: status === 'REVIEW' ? 'DONE' : status, branchId: branchId || undefined }, status !== 'REVIEW');
  const list = tasks.data ?? [];
  const overdue = list.filter((t) => isOverdue(t)).length;
  const branchList = branches.data ?? [];

  return (
    <Screen refreshing={tasks.isRefetching} onRefresh={() => (status === 'REVIEW' ? undefined : void tasks.refetch())}>
      {created ? <Banner tone="success">Görev verildi. Kişiye bildirim gitti.</Banner> : null}
      <View style={{ alignItems: 'flex-start', marginBottom: space(1.5) }}>
        <Button title="+ Görev ver" onPress={() => router.push('/gorev-ver')} disabled={branches.isSuccess && branchList.length === 0} />
      </View>
      {branches.isSuccess && branchList.length === 0 ? <Banner tone="info">Görev verebileceğiniz aktif bir şube yok.</Banner> : null}
      <ChoiceChips
        label="Durum"
        value={status}
        onChange={setStatus}
        items={[
          { key: 'OPEN', label: 'Açık' },
          { key: 'DONE', label: 'Tamamlanan' },
          { key: 'REVIEW', label: 'Değerlendirme' },
        ]}
      />
      {branchList.length > 1 ? (
        <ChoiceChips
          label="Şube"
          value={branchId}
          onChange={setBranchId}
          items={[{ key: '', label: 'Bütün şubeler' }, ...branchList.map((b) => ({ key: b.id, label: branchLabel(b, branchList) }))]}
        />
      ) : null}
      <ErrorBanner error={(status === 'REVIEW' ? null : tasks.error) ?? branches.error} />
      {status === 'OPEN' && overdue > 0 ? <Banner tone="warning">{overdue} görevin süresi geçti.</Banner> : null}
      {status === 'REVIEW' ? (
        <ReviewQueueList branchId={branchId} />
      ) : tasks.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty
          title={status === 'OPEN' ? 'Açık görev yok' : 'Tamamlanan görev yok'}
          text={status === 'OPEN' ? 'Verdiğiniz görevler burada; personel tamamlayınca size bildirim gelir.' : undefined}
        />
      ) : (
        list.map((t) => <TeamTaskRow key={t.id} task={t} />)
      )}
    </Screen>
  );
}

export function TeamTasksScreen(props: { initialStatus?: Status; created?: boolean }) {
  return (
    <ManagerOnly permission="TASK_MANAGE">
      <TeamTasksBody {...props} />
    </ManagerOnly>
  );
}
