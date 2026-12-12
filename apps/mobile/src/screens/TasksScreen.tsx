import { Pressable, Text, View } from 'react-native';

import type { Task } from '../api/types';
import { fmtDateTime } from '../lib/format';
import { useAccountMutation, useTasks } from '../lib/queries';
import { Button, Card, Chip, Empty, ErrorBanner, Loading, SectionTitle } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';
import { TaskPhotos } from './TaskPhotos';

export function TaskCard({ task }: { task: Task }) {
  const toggleItem = useAccountMutation(
    (api, v: { index: number; done: boolean }) => api.post<Task>(`/tasks/${task.id}/checklist/${v.index}`, { done: v.done }),
    ['tasks'],
  );
  const complete = useAccountMutation((api, done: boolean) => api.post<Task>(`/tasks/${task.id}/complete`, { done }), ['tasks']);
  const done = task.status === 'DONE';
  const overdue = !done && !!task.dueAt && new Date(task.dueAt) < new Date();
  const needsPhoto = !done && task.photoRequired && task.photos.length === 0;

  return (
    <Card style={{ marginBottom: space(1.5), opacity: done ? 0.7 : 1 }} accessibilityLabel={task.title}>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
        <Text style={{ fontWeight: '700', color: colors.text, flex: 1, textDecorationLine: done ? 'line-through' : 'none' }}>{task.title}</Text>
        {done ? <Chip label="Tamamlandı" color={colors.success} /> : null}
        {overdue ? <Chip label="Gecikti" color={colors.danger} /> : null}
        {!done && task.photoRequired ? <Chip label="Fotoğraf gerekli" color={colors.info} /> : null}
      </View>
      {task.recurrenceLabel ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>Tekrarlı · {task.recurrenceLabel}</Text> : null}
      <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
        {task.branchName}
        {task.dueAt ? ` · son: ${fmtDateTime(task.dueAt)}` : ''}
        {task.assigneeName ? ` · ${task.assigneeName}` : ' · şubedeki herkes'}
      </Text>
      {task.description ? <Text style={{ marginTop: space(1), color: colors.text }}>{task.description}</Text> : null}
      {task.checklist.map((item, index) => (
        <Pressable
          key={index}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: item.done, disabled: !task.canComplete || toggleItem.isPending }}
          accessibilityLabel={item.text}
          disabled={!task.canComplete || toggleItem.isPending}
          onPress={() => toggleItem.mutate({ index, done: !item.done })}
          style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 6 }}
        >
          <View
            style={{
              width: 22,
              height: 22,
              borderRadius: 6,
              borderWidth: 2,
              borderColor: item.done ? colors.success : colors.border,
              backgroundColor: item.done ? colors.success : '#fff',
              marginRight: space(1),
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {item.done ? <Text style={{ color: '#fff', fontWeight: '800', fontSize: 13 }}>✓</Text> : null}
          </View>
          <Text style={{ color: colors.text, flex: 1 }}>{item.text}</Text>
        </Pressable>
      ))}
      <TaskPhotos task={task} />
      <View style={{ marginTop: space(1) }}>
        <ErrorBanner error={toggleItem.error ?? complete.error} />
      </View>
      {task.canComplete ? (
        <View style={{ alignItems: 'flex-start' }}>
          {done ? (
            <Button tone="plain" title="Yeniden aç" onPress={() => complete.mutate(false)} disabled={complete.isPending} />
          ) : (
            <>
              {needsPhoto && task.canComplete ? (
                <Text style={{ color: colors.muted, fontSize: 13, marginBottom: space(0.5) }}>Tamamlamak için önce fotoğraf çekin.</Text>
              ) : null}
              <Button title="Tamamladım" onPress={() => complete.mutate(true)} disabled={complete.isPending || needsPhoto} />
            </>
          )}
        </View>
      ) : null}
      {done && task.completedByName ? (
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: space(1) }}>
          {task.completedByName} · {task.completedAt ? fmtDateTime(task.completedAt) : ''}
        </Text>
      ) : null}
    </Card>
  );
}

export function TasksScreen() {
  const tasks = useTasks();
  const open = (tasks.data ?? []).filter((t) => t.status === 'OPEN');
  const done = (tasks.data ?? []).filter((t) => t.status === 'DONE');
  return (
    <Screen refreshing={tasks.isRefetching} onRefresh={() => void tasks.refetch()}>
      <ErrorBanner error={tasks.error} />
      {tasks.isPending ? (
        <Loading />
      ) : open.length === 0 && done.length === 0 ? (
        <Empty title="Açık görev yok" text="Size ya da şubenize görev verilince burada görünür." />
      ) : (
        <View>
          {open.length === 0 ? <Text style={{ color: colors.muted, marginBottom: space(1) }}>Açık görev kalmadı.</Text> : null}
          {open.map((t) => (
            <TaskCard key={t.id} task={t} />
          ))}
          {done.length > 0 ? <SectionTitle>Son tamamlananlar</SectionTitle> : null}
          {done.map((t) => (
            <TaskCard key={t.id} task={t} />
          ))}
        </View>
      )}
    </Screen>
  );
}
