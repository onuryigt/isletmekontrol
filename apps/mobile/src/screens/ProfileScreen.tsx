import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { authenticate, biometricInfo, LOCK_TIMEOUTS, pinError, useLock } from '../lib/lock';
import { myAvatarPath } from '../lib/manager';
import { useSession } from '../lib/session';
import { Avatar } from '../ui/Avatar';
import { Banner, Button, Card, ErrorBanner, Field, SectionTitle } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';
import { ChoiceChips } from './manager/TeamTasksScreen';

export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Seçilen fotoğraf gönderilebilir mi (boyut ve tür; asıl kontrol sunucuda). */
export function avatarProblem(asset: { fileSize?: number | null; mimeType?: string | null }): string | null {
  if (asset.fileSize && asset.fileSize > MAX_AVATAR_BYTES) return 'Fotoğraf en fazla 2 MB olabilir. Daha küçük bir fotoğraf seçin.';
  if (asset.mimeType && !AVATAR_TYPES.includes(asset.mimeType)) return 'Yalnız JPEG, PNG ya da WebP fotoğraf yüklenebilir.';
  return null;
}

function AvatarCard() {
  const { api, user, setUser } = useSession();
  const [busy, setBusy] = useState<'upload' | 'remove' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  if (!user) return null;
  const has = !!user.avatarUpdatedAt;

  async function pick() {
    setError(null);
    setProblem(null);
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.7 });
    if (r.canceled || !r.assets?.length || !user) return;
    const asset = r.assets[0];
    const p = avatarProblem(asset);
    if (p) return setProblem(p);
    const type = asset.mimeType && AVATAR_TYPES.includes(asset.mimeType) ? asset.mimeType : 'image/jpeg';
    const form = new FormData();
    form.append('file', { uri: asset.uri, name: type === 'image/png' ? 'profil.png' : type === 'image/webp' ? 'profil.webp' : 'profil.jpg', type } as unknown as Blob);
    setBusy('upload');
    try {
      const res = await api.upload<{ avatarUpdatedAt: string | null }>('/me/avatar', form, { account: false });
      setUser({ ...user, avatarUpdatedAt: res.avatarUpdatedAt });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!user) return;
    setError(null);
    setBusy('remove');
    try {
      await api.del('/me/avatar', { account: false });
      setConfirmRemove(false);
      setUser({ ...user, avatarUpdatedAt: null });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <SectionTitle>Profil fotoğrafı</SectionTitle>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space(1.5) }}>
        <Avatar name={user.fullName} path={myAvatarPath(user.avatarUpdatedAt)} size={72} />
        <View style={{ flex: 1, marginLeft: space(2) }}>
          <Text style={{ fontWeight: '700', color: colors.text }}>{user.fullName}</Text>
          <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>JPEG, PNG ya da WebP; en fazla 2 MB. Yöneticileriniz ve ekip listesinde görünür.</Text>
        </View>
      </View>
      {problem ? <Banner tone="error">{problem}</Banner> : null}
      <ErrorBanner error={error} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        <Button title={has ? 'Fotoğrafı değiştir' : 'Fotoğraf seç'} onPress={() => void pick()} loading={busy === 'upload'} disabled={busy !== null} />
        {has && !confirmRemove ? <Button tone="plain" title="Fotoğrafı kaldır" onPress={() => setConfirmRemove(true)} disabled={busy !== null} /> : null}
      </View>
      {has && confirmRemove ? (
        <View style={{ marginTop: space(1) }}>
          <Text style={{ color: colors.muted, fontSize: 13, marginBottom: space(1) }}>Fotoğrafınız bütün işyerlerinizden kaldırılır; yerine baş harfleriniz görünür.</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            <Button tone="danger" title="Evet, fotoğrafı kaldır" onPress={() => void remove()} loading={busy === 'remove'} disabled={busy !== null} />
            <Button tone="plain" title="Vazgeç" onPress={() => setConfirmRemove(false)} disabled={busy !== null} />
          </View>
        </View>
      ) : null}
    </Card>
  );
}

function LockCard() {
  const lock = useLock();
  const [bio, setBio] = useState<{ available: boolean; label: string } | null>(null);
  const [settingPin, setSettingPin] = useState(false);
  const [turningOff, setTurningOff] = useState(false);
  const [pin, setPin] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void biometricInfo().then(setBio);
  }, []);

  async function turnOn() {
    setError(null);
    if (bio?.available) {
      if (await authenticate('Uygulama kilidini açmak için doğrulayın')) await lock.enable({});
      else setError('Doğrulanamadı; kilit açılmadı.');
      return;
    }
    setSettingPin(true);
  }

  async function savePin() {
    const err = pinError(pin.trim(), repeat.trim());
    setError(err);
    if (err) return;
    await lock.enable({ pin: pin.trim() });
    setSettingPin(false);
    setPin('');
    setRepeat('');
  }

  async function turnOff() {
    setError(null);
    if (bio?.available) {
      if (await authenticate('Uygulama kilidini kapatmak için doğrulayın')) await lock.disable();
      else setError('Doğrulanamadı; kilit açık kaldı.');
      return;
    }
    if (!turningOff) return setTurningOff(true);
    if (await lock.checkPin(pin.trim())) {
      await lock.disable();
      setTurningOff(false);
      setPin('');
    } else setError('PIN yanlış.');
  }

  return (
    <Card>
      <SectionTitle>Uygulama kilidi</SectionTitle>
      <Text style={{ color: colors.muted, marginBottom: space(1.5) }}>
        {lock.settings.enabled
          ? `Açık. Uygulama ${bio?.available ? bio.label.toLocaleLowerCase('tr') : 'PIN'} ile açılır.`
          : 'Kapalı. Açarsanız uygulama açılışta ve arka plandan dönüşte doğrulama ister.'}
      </Text>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {lock.settings.enabled ? (
        <>
          <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>Arka plandan dönünce ne zaman kilitlensin</Text>
          <ChoiceChips
            label="Kilit süresi"
            value={String(lock.settings.timeout)}
            onChange={(v) => void lock.setTimeoutMinutes(Number(v))}
            items={LOCK_TIMEOUTS.map((t) => ({ key: String(t.minutes), label: t.label }))}
          />
          {turningOff ? <Field label="PIN" value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry maxLength={6} /> : null}
          <Button tone="plain" title={turningOff ? 'PIN ile kilidi kapat' : 'Kilidi kapat'} onPress={() => void turnOff()} />
        </>
      ) : settingPin ? (
        <>
          <Text style={{ color: colors.muted, fontSize: 13, marginBottom: space(1) }}>Bu telefonda yüz tanıma ya da parmak izi yok. Kilit için 4-6 haneli bir PIN belirleyin.</Text>
          <Field label="PIN" value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry maxLength={6} />
          <Field label="PIN (tekrar)" value={repeat} onChangeText={setRepeat} keyboardType="number-pad" secureTextEntry maxLength={6} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            <Button title="PIN'i kaydet ve kilidi aç" onPress={() => void savePin()} />
            <Button tone="plain" title="Vazgeç" onPress={() => setSettingPin(false)} />
          </View>
        </>
      ) : (
        <Button title="Kilidi aç" onPress={() => void turnOn()} disabled={bio === null} />
      )}
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: space(1) }}>Ayar yalnız bu telefonda geçerlidir; çıkış yapınca silinir.</Text>
    </Card>
  );
}

/** Profilim: fotoğraf, uygulama kilidi ve kişisel ekranlara bağlantılar. */
export function ProfileScreen() {
  const router = useRouter();
  const links: { title: string; to: '/haftalik-ozet' | '/telefon' | '/bildirim-ayarlari' }[] = [
    { title: 'Haftalık özetim', to: '/haftalik-ozet' },
    { title: 'Telefonum', to: '/telefon' },
    { title: 'Bildirim ayarları', to: '/bildirim-ayarlari' },
  ];
  return (
    <Screen>
      <AvatarCard />
      <LockCard />
      <Card>
        {links.map((l) => (
          <Pressable key={l.to} accessibilityRole="button" onPress={() => router.push(l.to)} style={{ paddingVertical: space(1.25) }}>
            <Text style={{ color: colors.primary, fontWeight: '600' }}>{l.title}</Text>
          </Pressable>
        ))}
      </Card>
    </Screen>
  );
}
