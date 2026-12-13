import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { Task } from '../../api/types';
import { addDays, combine, dayKey } from '../../lib/format';
import { useAccountMutation, useBranchStaff, useMyBranches, useTaskRoles } from '../../lib/queries';
import { Banner, Button, Card, ErrorBanner, Field, Loading } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';
import { ManagerOnly } from './ManagerOnly';
import { branchLabel, ChoiceChips } from './TeamTasksScreen';

type Due = 'NONE' | 'TODAY' | 'TOMORROW';
export type TargetKind = 'TEAM' | 'PERSON' | 'ROLE';

/** Çoklu seçim düğmeleri (kişiler, roller). */
export function MultiChips({ items, value, onChange, label }: { items: { key: string; label: string }[]; value: string[]; onChange: (v: string[]) => void; label: string }) {
  return (
    <View accessibilityLabel={label} style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: space(1) }}>
      {items.map((it) => {
        const active = value.includes(it.key);
        return (
          <Pressable
            key={it.key}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: active }}
            accessibilityLabel={it.label}
            onPress={() => onChange(active ? value.filter((k) => k !== it.key) : [...value, it.key])}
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

/** Hedefe göre gönderilecek alanlar; eksik seçimde hata metni. */
export function targetBody(kind: TargetKind, people: string[], roles: string[]): { body?: object; error?: string } {
  if (kind === 'PERSON') {
    if (!people.length) return { error: 'En az bir kişi seçin.' };
    return { body: { targetKind: 'PERSON', assignees: people.map((membershipId) => ({ membershipId })) } };
  }
  if (kind === 'ROLE') {
    if (!roles.length) return { error: 'En az bir rol seçin.' };
    return { body: { targetKind: 'ROLE', roles: roles.map((roleId) => ({ roleId })) } };
  }
  return { body: { targetKind: 'TEAM' } };
}

/** Satır satır yazılan kontrol listesi (boş satırlar atılır, en fazla 30 madde). */
export function parseChecklistLines(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 30);
}

/** Son tarih seçimi → ISO an; saat "SS:DD" değilse ya da an geçmişse hata metni. */
export function dueAtFor(due: Due, time: string, now = new Date()): { value?: string; error?: string } {
  if (due === 'NONE') return {};
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time.trim())) return { error: 'Saati SS:DD biçiminde yazın (ör. 18:00).' };
  const day = dayKey(due === 'TODAY' ? now : addDays(now, 1));
  const at = combine(day, time.trim());
  if (at <= now) return { error: 'Son saat geçmiş olamaz.' };
  return { value: at.toISOString() };
}

export function NewTaskBody() {
  const router = useRouter();
  const branches = useMyBranches('TASK_MANAGE');
  const list = branches.data ?? [];
  const [branchId, setBranchId] = useState('');
  const [target, setTarget] = useState<TargetKind>('TEAM');
  const [people, setPeople] = useState<string[]>([]);
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [noteRequired, setNoteRequired] = useState<'NO' | 'YES'>('NO');
  const [urgent, setUrgent] = useState<'NO' | 'YES'>('NO');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [checklist, setChecklist] = useState('');
  const [due, setDue] = useState<Due>('NONE');
  const [time, setTime] = useState('18:00');
  const [photo, setPhoto] = useState<'NO' | 'YES'>('NO');
  const [formError, setFormError] = useState<string | null>(null);
  const staff = useBranchStaff(branchId || undefined);
  const roles = useTaskRoles(target === 'ROLE');
  const create = useAccountMutation((api, body: object) => api.post<Task>('/tasks', body), ['tasks']);

  // Tek şube varsa kendiliğinden seçilir.
  useEffect(() => {
    if (!branchId && list.length === 1) setBranchId(list[0].id);
  }, [branchId, list]);

  function submit() {
    setFormError(null);
    if (!branchId) return setFormError('Şube seçin.');
    if (title.trim().length < 2) return setFormError('Görev adı en az 2 karakter olmalı.');
    const dueAt = dueAtFor(due, time);
    if (dueAt.error) return setFormError(dueAt.error);
    const t = targetBody(target, people, roleIds);
    if (t.error) return setFormError(t.error);
    const items = parseChecklistLines(checklist);
    create.mutate(
      {
        branchId,
        title: title.trim(),
        description: description.trim() || undefined,
        ...t.body,
        dueAt: dueAt.value,
        checklist: items.length ? items : undefined,
        photoRequired: photo === 'YES' ? true : undefined,
        noteRequired: noteRequired === 'YES' ? true : undefined,
        urgent: urgent === 'YES' ? true : undefined,
      },
      { onSuccess: () => router.replace('/ekip-gorevleri?verildi=1') },
    );
  }

  if (branches.isPending) return <Loading />;

  return (
    <Screen>
      <ErrorBanner error={branches.error} />
      {branches.isSuccess && list.length === 0 ? <Banner tone="info">Görev verebileceğiniz aktif bir şube yok.</Banner> : null}
      <Card>
        {list.length > 1 ? (
          <>
            <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>Şube</Text>
            <ChoiceChips
              label="Şube"
              value={branchId}
              onChange={(v) => {
                setBranchId(v);
                setPeople([]);
              }}
              items={list.map((b) => ({ key: b.id, label: branchLabel(b, list) }))}
            />
          </>
        ) : null}

        <Field label="Görev" value={title} onChangeText={setTitle} maxLength={160} placeholder="Ör. Vitrin temizliği" />
        <Field label="Açıklama (isteğe bağlı)" value={description} onChangeText={setDescription} maxLength={2000} multiline />

        <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>Kime</Text>
        <ChoiceChips
          label="Hedef"
          value={target}
          onChange={setTarget}
          items={[
            { key: 'TEAM', label: 'Ekip (şubedeki herkes)' },
            { key: 'PERSON', label: 'Kişiler' },
            { key: 'ROLE', label: 'Roller' },
          ]}
        />
        {target === 'PERSON' ? (
          !branchId ? (
            <Text style={{ color: colors.muted, marginBottom: space(2) }}>Önce şube seçin.</Text>
          ) : staff.isPending ? (
            <Loading />
          ) : (
            <>
              <ErrorBanner error={staff.error} />
              <MultiChips label="Kişi seçimi" value={people} onChange={setPeople} items={(staff.data ?? []).map((p) => ({ key: p.membershipId, label: p.fullName }))} />
              {people.length > 1 ? <Text style={{ color: colors.muted, fontSize: 12, marginBottom: space(1) }}>Her kişiye ayrı görev açılır.</Text> : null}
            </>
          )
        ) : null}
        {target === 'ROLE' ? (
          roles.isPending ? (
            <Loading />
          ) : (
            <>
              <ErrorBanner error={roles.error} />
              <MultiChips label="Rol seçimi" value={roleIds} onChange={setRoleIds} items={(roles.data ?? []).map((r) => ({ key: r.id, label: r.name }))} />
              <Text style={{ color: colors.muted, fontSize: 12, marginBottom: space(1) }}>Bu rollerden şubede çalışanlar görür; biri tamamlayınca kapanır.</Text>
            </>
          )
        ) : null}

        <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>Son tarih</Text>
        <ChoiceChips
          label="Son tarih"
          value={due}
          onChange={setDue}
          items={[
            { key: 'NONE', label: 'Yok' },
            { key: 'TODAY', label: 'Bugün' },
            { key: 'TOMORROW', label: 'Yarın' },
          ]}
        />
        {due !== 'NONE' ? <Field label="Saat" value={time} onChangeText={setTime} maxLength={5} keyboardType="numbers-and-punctuation" /> : null}

        <Field
          label="Kontrol listesi (isteğe bağlı, her satır bir madde)"
          value={checklist}
          onChangeText={setChecklist}
          multiline
          placeholder={'Camlar\nRaflar'}
        />
        <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>Tamamlarken fotoğraf</Text>
        <ChoiceChips
          label="Tamamlarken fotoğraf"
          value={photo}
          onChange={setPhoto}
          items={[
            { key: 'NO', label: 'İsteme' },
            { key: 'YES', label: 'İste' },
          ]}
        />
        <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>Tamamlarken açıklama</Text>
        <ChoiceChips
          label="Tamamlarken açıklama"
          value={noteRequired}
          onChange={setNoteRequired}
          items={[
            { key: 'NO', label: 'İsteme' },
            { key: 'YES', label: 'Zorunlu' },
          ]}
        />
        <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>Öncelik</Text>
        <ChoiceChips
          label="Öncelik"
          value={urgent}
          onChange={setUrgent}
          items={[
            { key: 'NO', label: 'Normal' },
            { key: 'YES', label: 'Acil' },
          ]}
        />
        {urgent === 'YES' ? <Text style={{ color: colors.warning, fontSize: 12, marginBottom: space(1) }}>Acil görevde hedefteki herkese hemen bildirim gider.</Text> : null}
        {formError ? <Banner tone="error">{formError}</Banner> : null}
        <ErrorBanner error={create.error} />
        <View style={{ alignItems: 'flex-start' }}>
          <Button title="Görevi ver" onPress={submit} loading={create.isPending} disabled={list.length === 0} />
        </View>
      </Card>
    </Screen>
  );
}

export function NewTaskScreen() {
  return (
    <ManagerOnly permission="TASK_MANAGE">
      <NewTaskBody />
    </ManagerOnly>
  );
}
