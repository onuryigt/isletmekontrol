import { ReactNode, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { authenticate, biometricInfo, MAX_PIN_TRIES, useLock } from '../lib/lock';
import { useSession } from '../lib/session';
import { Banner, Button, Field, Loading } from './components';
import { colors, space } from './theme';

/** Kilit açıkken uygulamanın üstünü örten ekran; gezinme durumu korunur. */
export function LockGate({ children }: { children: ReactNode }) {
  const lock = useLock();
  if (!lock.ready) return <Loading />;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }} accessibilityElementsHidden={lock.locked} importantForAccessibility={lock.locked ? 'no-hide-descendants' : 'auto'}>
        {children}
      </View>
      {lock.locked ? <LockScreen /> : null}
    </View>
  );
}

export function LockScreen() {
  const lock = useLock();
  const { logout, user } = useSession();
  const [bio, setBio] = useState<{ available: boolean; label: string } | null>(null);
  const [pin, setPin] = useState('');
  const [tries, setTries] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(false);

  async function tryBiometric() {
    setBusy(true);
    setError(null);
    const ok = await authenticate();
    setBusy(false);
    if (ok) lock.unlock();
    else setError('Doğrulanamadı. Yeniden deneyin.');
  }

  useEffect(() => {
    void biometricInfo().then((b) => {
      setBio(b);
      // Ekran açılınca bir kez kendiliğinden sorulur.
      if (b.available && !asked.current) {
        asked.current = true;
        void tryBiometric();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function tryPin() {
    setError(null);
    if (await lock.checkPin(pin.trim())) {
      setPin('');
      setTries(0);
      lock.unlock();
      return;
    }
    const next = tries + 1;
    setTries(next);
    setPin('');
    if (next >= MAX_PIN_TRIES) {
      await logout();
      return;
    }
    setError(`PIN yanlış. ${MAX_PIN_TRIES - next} deneme hakkınız kaldı.`);
  }

  return (
    <View accessibilityViewIsModal style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg, padding: space(3), justifyContent: 'center' }]}>
      <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: '700', color: colors.text, marginBottom: space(1) }}>
        Uygulama kilitli
      </Text>
      <Text style={{ color: colors.muted, marginBottom: space(2) }}>{user ? `${user.fullName} olarak girişlisiniz. Devam etmek için kilidi açın.` : 'Devam etmek için kilidi açın.'}</Text>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {bio === null ? <Loading /> : null}
      {bio?.available ? <Button title={`${bio.label} ile aç`} onPress={() => void tryBiometric()} loading={busy} /> : null}
      {lock.settings.hasPin ? (
        <View style={{ marginTop: space(2) }}>
          <Field label="PIN" value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry maxLength={6} />
          <Button title="PIN ile aç" onPress={() => void tryPin()} disabled={pin.trim().length < 4} />
        </View>
      ) : null}
      {bio && !bio.available && !lock.settings.hasPin ? (
        <Banner tone="warning">Bu telefonda kilidi açacak bir yöntem bulunamadı. Çıkış yapıp yeniden giriş yapabilirsiniz.</Banner>
      ) : null}
      <View style={{ marginTop: space(3) }}>
        <Button tone="plain" title="Çıkış yap" onPress={() => void logout()} />
      </View>
    </View>
  );
}
