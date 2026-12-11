import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Text, View } from 'react-native';

import { BRAND } from '../config';
import { useSession } from '../lib/session';
import { Banner, Button, Card, Field } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

export function LoginScreen() {
  const { login } = useSession();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canSubmit = /\S+@\S+\.\S+/.test(email.trim()) && password.length > 0;

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      await login(email.trim().toLowerCase(), password);
      router.replace('/');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Giriş yapılamadı.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen>
        <View style={{ alignItems: 'center', marginTop: space(6), marginBottom: space(3) }}>
          <View style={{ width: 56, height: 56, borderRadius: 16, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 22 }}>İK</Text>
          </View>
          <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: '700', marginTop: space(1.5), color: colors.text }}>
            {BRAND}
          </Text>
          <Text style={{ color: colors.muted, marginTop: 4 }}>Personel girişi</Text>
        </View>
        <Card>
          <Field
            label="E-posta"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="username"
          />
          <Field label="Parola" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" textContentType="password" onSubmitEditing={() => canSubmit && void submit()} />
          {error ? <Banner tone="error">{error}</Banner> : null}
          <Button title="Giriş yap" onPress={() => void submit()} disabled={!canSubmit} loading={busy} />
        </Card>
        <Text style={{ color: colors.muted, textAlign: 'center', marginTop: space(2), fontSize: 13 }}>
          Hesabınız yoksa yöneticinizden davet isteyin. Parolanızı unuttuysanız web sitesindeki "Parolamı unuttum" bağlantısını kullanın.
        </Text>
      </Screen>
    </KeyboardAvoidingView>
  );
}
