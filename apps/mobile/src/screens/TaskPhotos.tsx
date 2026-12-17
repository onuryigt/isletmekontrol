import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import { Image, Linking, Modal, Pressable, ScrollView, Text, View } from 'react-native';

import type { Task, TaskPhoto } from '../api/types';
import { fmtDateTime } from '../lib/format';
import { useAccountMutation } from '../lib/queries';
import { useSession } from '../lib/session';
import { Button, ErrorBanner } from '../ui/components';
import { colors, space } from '../ui/theme';

export const MAX_TASK_PHOTOS = 5;
/** Bir kontrol listesi maddesine en fazla bu kadar fotoğraf eklenir (43. aşama). */
export const MAX_ITEM_PHOTOS = 3;

/**
 * Görevin fotoğrafları: küçük resimler, büyütme, kaldırma ve kamerayla ekleme.
 * `item` verilirse yalnızca o maddenin fotoğrafları gösterilir ve çekilen
 * fotoğraf o maddeye bağlanır.
 */
export function TaskPhotos({ task, item }: { task: Task; item?: { id: string; text: string } }) {
  const { api } = useSession();
  const [camera, setCamera] = useState(false);
  const [viewing, setViewing] = useState<TaskPhoto | null>(null);
  const upload = useAccountMutation((a, uri: string) => {
    const form = new FormData();
    // React Native'de dosya { uri, name, type } nesnesiyle eklenir.
    form.append('photo', { uri, name: 'foto.jpg', type: 'image/jpeg' } as unknown as Blob);
    return a.upload<Task>(`/tasks/${task.id}/photos${item ? `?itemId=${encodeURIComponent(item.id)}` : ''}`, form);
  }, ['tasks']);
  const remove = useAccountMutation((a, id: string) => a.del<Task>(`/tasks/${task.id}/photos/${id}`), ['tasks']);
  const open = task.status === 'OPEN';
  const photos = task.photos.filter((p) => (item ? p.itemId === item.id : !p.itemId));
  const canAdd = open && task.canComplete && photos.length < (item ? MAX_ITEM_PHOTOS : MAX_TASK_PHOTOS);
  const size = item ? 52 : 72;

  if (photos.length === 0 && !canAdd) return null;
  const src = (p: TaskPhoto) => api.imageSource(`/tasks/${task.id}/photos/${p.id}`);

  return (
    <View style={{ marginTop: space(item ? 0.5 : 1) }}>
      {photos.length > 0 ? (
        <ScrollView horizontal style={{ marginBottom: space(1) }}>
          {photos.map((p) => (
            <Pressable
              key={p.id}
              accessibilityRole="imagebutton"
              accessibilityLabel={`${item ? `${item.text} fotoğrafı` : 'Fotoğraf'}: ${p.uploadedByName ?? 'bilinmiyor'}, ${fmtDateTime(p.createdAt)}`}
              onPress={() => setViewing(p)}
              style={{ marginRight: space(1) }}
            >
              <Image source={src(p)} style={{ width: size, height: size, borderRadius: 8, backgroundColor: colors.border }} />
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      <ErrorBanner error={upload.error ?? remove.error} />
      {canAdd ? (
        <View style={{ alignItems: 'flex-start' }}>
          <Button
            tone="plain"
            title={upload.isPending ? 'Yükleniyor…' : item ? `${item.text}: fotoğraf çek` : 'Fotoğraf çek'}
            onPress={() => setCamera(true)}
            disabled={upload.isPending}
          />
        </View>
      ) : null}
      {camera ? (
        <PhotoCamera
          onClose={() => setCamera(false)}
          onTaken={(uri) => {
            setCamera(false);
            upload.mutate(uri);
          }}
        />
      ) : null}
      <Modal visible={!!viewing} animationType="fade" onRequestClose={() => setViewing(null)}>
        {viewing ? (
          <View style={{ flex: 1, backgroundColor: '#000', justifyContent: 'center', padding: space(2) }}>
            <Image source={src(viewing)} style={{ width: '100%', height: '75%' }} resizeMode="contain" />
            <Text style={{ color: '#fff', marginVertical: space(1) }}>
              {viewing.uploadedByName ?? ''} · {fmtDateTime(viewing.createdAt)}
            </Text>
            {open && (viewing.mine || task.canManage) ? (
              <Button
                tone="danger"
                title="Fotoğrafı kaldır"
                disabled={remove.isPending}
                onPress={() => remove.mutate(viewing.id, { onSuccess: () => setViewing(null) })}
              />
            ) : null}
            <View style={{ marginTop: space(1) }}>
              <Button title="Kapat" onPress={() => setViewing(null)} />
            </View>
          </View>
        ) : null}
      </Modal>
    </View>
  );
}

/** Tam ekran kamera; fotoğraf küçük kalitede çekilir (yükleme hızlı olsun). */
function PhotoCamera({ onClose, onTaken }: { onClose(): void; onTaken(uri: string): void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const ref = useRef<CameraView>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function take() {
    if (!ref.current || busy) return;
    setBusy(true);
    setError(null);
    try {
      const pic = await ref.current.takePictureAsync({ quality: 0.5 });
      if (pic?.uri) onTaken(pic.uri);
      else setError('Fotoğraf çekilemedi. Tekrar deneyin.');
    } catch {
      setError('Fotoğraf çekilemedi. Tekrar deneyin.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        {!permission ? null : !permission.granted ? (
          <View style={{ flex: 1, justifyContent: 'center', padding: space(3), backgroundColor: colors.bg }}>
            <Text style={{ color: colors.text, marginBottom: space(2) }}>
              Görev fotoğrafı çekmek için kamera izni gerekiyor. Kamera yalnızca bu ekran açıkken kullanılır.
            </Text>
            {permission.canAskAgain ? (
              <Button title="Kameraya izin ver" onPress={() => void requestPermission()} />
            ) : (
              <Button title="Ayarları aç" onPress={() => void Linking.openSettings()} />
            )}
            <View style={{ marginTop: space(1) }}>
              <Button tone="plain" title="Vazgeç" onPress={onClose} />
            </View>
          </View>
        ) : (
          <>
            <CameraView ref={ref} style={{ flex: 1 }} facing="back" />
            <View style={{ padding: space(2), backgroundColor: '#000' }}>
              {error ? <Text style={{ color: '#fff', marginBottom: space(1) }}>{error}</Text> : null}
              <Button title="Çek" large onPress={() => void take()} loading={busy} />
              <View style={{ marginTop: space(1) }}>
                <Button tone="inverse" title="Vazgeç" onPress={onClose} />
              </View>
            </View>
          </>
        )}
      </View>
    </Modal>
  );
}
