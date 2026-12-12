import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { ManagedBranch, Task } from '../../api/types';
import { fmtDateTime } from '../../lib/format';
import { useMyBranches, useTeamTasks } from '../../lib/queries';
import { Banner, Button, Card, Chip, Empty, ErrorBanner, Loading } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';
import { ManagerOnly } from './ManagerOnly';

type Status = 'OPEN' | 'DONE';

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

function TeamTaskRow({ task }: { task: Task }) {
  const progress = checklistProgress(task);
  const overdue = isOverdue(task);
  return (
    <Card accessibilityLabel={task.title} style={{ marginBottom: space(1.5), opacity: task.status === 'DONE' ? 0.8 : 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
        <Text style={{ fontWeight: '700', color: colors.text, flex: 1 }}>{task.title}</Text>
        {task.status === 'DONE' ? <Chip label="Tamamlandı" color={colors.success} /> : null}
        {overdue ? <Chip label="Gecikti" color={colors.danger} /> : null}
      </View>
      <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
        {task.assigneeName ?? 'Şubedeki herkes'} · {task.branchName}
      </Text>
      <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
        {task.dueAt ? `Son: ${fmtDateTime(task.dueAt)}` : 'Son tarih yok'}
        {progress ? ` · ${progress}` : ''}
      </Text>
      {task.status === 'DONE' && task.completedByName ? (
        <Text style={{ color: colors.success, fontSize: 13, marginTop: 2 }}>
          {task.completedByName} tamamladı{task.completedAt ? ` · ${fmtDateTime(task.completedAt)}` : ''}
        </Text>
      ) : null}
    </Card>
  );
}

/** Yönetici: ekibe verilen görevler (açık / tamamlanan), şubeye göre süzülür. */
export function TeamTasksBody({ initialStatus = 'OPEN', created }: { initialStatus?: Status; created?: boolean }) {
  const router = useRouter();
  const [status, setStatus] = useState<Status>(initialStatus);
  const [branchId, setBranchId] = useState<string>('');
  const branches = useMyBranches('TASK_MANAGE');
  const tasks = useTeamTasks({ status, branchId: branchId || undefined });
  const list = tasks.data ?? [];
  const overdue = list.filter((t) => isOverdue(t)).length;
  const branchList = branches.data ?? [];

  return (
    <Screen refreshing={tasks.isRefetching} onRefresh={() => void tasks.refetch()}>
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
      <ErrorBanner error={tasks.error ?? branches.error} />
      {status === 'OPEN' && overdue > 0 ? <Banner tone="warning">{overdue} görevin süresi geçti.</Banner> : null}
      {tasks.isPending ? (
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
