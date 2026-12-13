import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { ChecklistItem, Task } from '../api/types';
import { fmtDateTime } from '../lib/format';
import { useAccountMutation, useTasks } from '../lib/queries';
import { Button, Card, Chip, Empty, ErrorBanner, Field, Loading, SectionTitle } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';
import { TaskPhotos } from './TaskPhotos';

/** Tamamlamayı engelleyen ilk eksik: görev fotoğrafı, madde fotoğrafı ya da açıklama (43. aşama). */
export function completionGap(task: Task, note: string): string | null {
  if (task.photoRequired && task.photos.length === 0) return 'Tamamlamak için önce fotoğraf çekin.';
  const missing = task.checklist.find((i) => i.photoRequired && i.id && !task.photos.some((p) => p.itemId === i.id));
  if (missing) return `"${missing.text}" maddesine fotoğraf çekin.`;
  if (task.noteRequired && !note.trim()) return 'Tamamlamak için açıklama yazın.';
  return null;
}

/** Acil görevler en üstte; kalan sıra sunucunun verdiği gibi kalır. */
export function urgentFirst(tasks: Task[]): Task[] {
  return [...tasks.filter((t) => t.urgent), ...tasks.filter((t) => !t.urgent)];
}

const stars = (rating: number) => '★'.repeat(rating) + '☆'.repeat(Math.max(0, 5 - rating));

function ChecklistRow({ task, item, index }: { task: Task; item: ChecklistItem; index: number }) {
  const save = useAccountMutation(
    (api, v: { done?: boolean; note?: string | null }) => api.post<Task>(`/tasks/${task.id}/checklist/${index}`, v),
    ['tasks'],
  );
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState(item.note ?? '');
  const open = task.status === 'OPEN';
  const needsPhoto = !!item.photoRequired && !!item.id && !task.photos.some((p) => p.itemId === item.id);
  const locked = !task.canComplete || save.isPending || (!item.done && needsPhoto);

  return (
    <View>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: item.done, disabled: locked }}
        accessibilityLabel={item.text}
        disabled={locked}
        onPress={() => save.mutate({ done: !item.done })}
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
        {open && item.photoRequired ? <Chip label={needsPhoto ? 'Fotoğraf gerekli' : 'Fotoğraflı'} color={needsPhoto ? colors.danger : colors.info} /> : null}
      </Pressable>
      <View style={{ paddingLeft: 22 + space(1) }}>
        {item.note && !noteOpen ? <Text style={{ color: colors.muted, fontSize: 13 }}>Not: {item.note}</Text> : null}
        {noteOpen ? (
          <View>
            <Field label={`${item.text} notu`} value={note} onChangeText={setNote} multiline maxLength={500} />
            <View style={{ flexDirection: 'row' }}>
              <Button title="Notu kaydet" disabled={save.isPending} onPress={() => save.mutate({ note: note.trim() || null }, { onSuccess: () => setNoteOpen(false) })} />
              <Button tone="plain" title="Vazgeç" onPress={() => setNoteOpen(false)} />
            </View>
          </View>
        ) : open && task.canComplete ? (
          <View style={{ alignItems: 'flex-start' }}>
            <Button tone="plain" title={item.note ? `${item.text}: notu düzenle` : `${item.text}: not ekle`} onPress={() => setNoteOpen(true)} />
          </View>
        ) : null}
        {item.id ? <TaskPhotos task={task} item={{ id: item.id, text: item.text }} /> : null}
        <ErrorBanner error={save.error} />
      </View>
    </View>
  );
}

export function TaskCard({ task }: { task: Task }) {
  const complete = useAccountMutation((api, v: { done: boolean; note?: string }) => api.post<Task>(`/tasks/${task.id}/complete`, v), ['tasks']);
  const [note, setNote] = useState(task.completionNote ?? '');
  const done = task.status === 'DONE';
  const overdue = !done && !!task.dueAt && new Date(task.dueAt) < new Date();
  const gap = done ? null : completionGap(task, note);
  // Değerlendirilmiş görevi yalnızca yönetici yeniden açar.
  const canReopen = !task.review || task.canManage;
  const target = task.targetKind === 'ROLE' ? (task.roleNames?.length ? `rol: ${task.roleNames.join(', ')}` : 'rol tabanlı') : (task.assigneeName ?? 'şubedeki herkes');

  return (
    <Card
      style={{ marginBottom: space(1.5), opacity: done ? 0.7 : 1, ...(task.urgent && !done ? { borderLeftWidth: 4, borderLeftColor: colors.danger } : {}) }}
      accessibilityLabel={task.title}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
        <Text style={{ fontWeight: '700', color: colors.text, flex: 1, textDecorationLine: done ? 'line-through' : 'none' }}>{task.title}</Text>
        {!done && task.urgent ? <Chip label="Acil" color={colors.danger} /> : null}
        {done ? <Chip label="Tamamlandı" color={colors.success} /> : null}
        {overdue ? <Chip label="Gecikti" color={colors.danger} /> : null}
        {!done && task.photoRequired ? <Chip label="Fotoğraf gerekli" color={colors.info} /> : null}
        {!done && task.noteRequired ? <Chip label="Açıklama gerekli" color={colors.info} /> : null}
      </View>
      {task.recurrenceLabel ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>Tekrarlı · {task.recurrenceLabel}</Text> : null}
      <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
        {task.branchName}
        {task.dueAt ? ` · son: ${fmtDateTime(task.dueAt)}` : ''}
        {` · ${target}`}
      </Text>
      {task.description ? <Text style={{ marginTop: space(1), color: colors.text }}>{task.description}</Text> : null}
      {task.checklist.map((item, index) => (
        <ChecklistRow key={item.id ?? index} task={task} item={item} index={index} />
      ))}
      <TaskPhotos task={task} />
      {done && task.completionNote ? <Text style={{ marginTop: space(1), color: colors.text }}>Açıklama: {task.completionNote}</Text> : null}
      <View style={{ marginTop: space(1) }}>
        <ErrorBanner error={complete.error} />
      </View>
      {task.canComplete ? (
        <View style={{ alignItems: 'flex-start' }}>
          {done ? (
            canReopen ? (
              <Button tone="plain" title="Yeniden aç" onPress={() => complete.mutate({ done: false })} disabled={complete.isPending} />
            ) : null
          ) : (
            <>
              {task.noteRequired || task.completionNote !== undefined ? (
                <View style={{ alignSelf: 'stretch' }}>
                  <Field
                    label={task.noteRequired ? 'Açıklama (zorunlu)' : 'Açıklama (isteğe bağlı)'}
                    placeholder={task.noteRequired ? 'Ne yaptığınızı kısaca yazın' : undefined}
                    value={note}
                    onChangeText={setNote}
                    multiline
                    maxLength={1000}
                  />
                </View>
              ) : null}
              {gap ? <Text style={{ color: colors.muted, fontSize: 13, marginBottom: space(0.5) }}>{gap}</Text> : null}
              <Button
                tone={task.urgent ? 'danger' : 'primary'}
                title="Tamamladım"
                onPress={() => complete.mutate(note.trim() ? { done: true, note: note.trim() } : { done: true })}
                disabled={complete.isPending || !!gap}
              />
            </>
          )}
        </View>
      ) : null}
      {done && task.completedByName ? (
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: space(1) }}>
          {task.completedByName} · {task.completedAt ? fmtDateTime(task.completedAt) : ''}
        </Text>
      ) : null}
      {done && task.review ? (
        <View accessibilityLabel={`${task.title} değerlendirmesi: 5 üzerinden ${task.review.rating} puan`} style={{ marginTop: space(1), padding: space(1), borderRadius: 8, backgroundColor: colors.bg }}>
          <Text style={{ color: colors.text, fontWeight: '700' }}>
            {stars(task.review.rating)} {task.review.rating} / 5
          </Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}>
            {task.review.reviewedByName ?? 'Yönetici'} değerlendirdi{task.review.reviewedAt ? ` · ${fmtDateTime(task.review.reviewedAt)}` : ''}
          </Text>
          {task.review.comment ? <Text style={{ color: colors.text, marginTop: 4 }}>{task.review.comment}</Text> : null}
        </View>
      ) : null}
      {done && !task.review && task.reviewPending && task.completedByMe ? (
        <Text style={{ color: colors.muted, fontSize: 12 }}>Yönetici değerlendirmesi bekleniyor.</Text>
      ) : null}
    </Card>
  );
}

export function TasksScreen() {
  const tasks = useTasks();
  const open = urgentFirst((tasks.data ?? []).filter((t) => t.status === 'OPEN'));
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
