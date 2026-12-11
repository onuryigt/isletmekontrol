import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { accountStatusText } from '../lib/permissions';
import { useSession } from '../lib/session';
import { Button, Card, Empty } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

/** Birden fazla işletme hesabında çalışan kişi hangisine gireceğini seçer. */
export function AccountPickerScreen() {
  const { accounts, user, selectAccount, logout } = useSession();
  const router = useRouter();

  return (
    <Screen>
      <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '700', color: colors.text, marginBottom: space(0.5) }}>
        Hangi işyeri?
      </Text>
      <Text style={{ color: colors.muted, marginBottom: space(2) }}>{user ? `${user.fullName}, çalıştığınız hesabı seçin.` : 'Çalıştığınız hesabı seçin.'}</Text>
      {accounts.length === 0 ? (
        <Empty title="Bağlı olduğunuz bir işyeri yok" text="Yöneticiniz sizi davet edince burada görünür." />
      ) : (
        accounts.map((a) => (
          <Pressable
            key={a.id}
            accessibilityRole="button"
            accessibilityLabel={a.name}
            onPress={() => {
              selectAccount(a.id);
              router.replace('/');
            }}
            style={{ marginBottom: space(1.5) }}
          >
            <Card>
              <Text style={{ fontWeight: '700', fontSize: 16, color: colors.text }}>{a.name}</Text>
              <Text style={{ color: colors.muted, marginTop: 2 }}>
                {a.role.name} · {accountStatusText(a.status, a.trialEndsAt)}
              </Text>
            </Card>
          </Pressable>
        ))
      )}
      <View style={{ marginTop: space(2) }}>
        <Button
          title="Çıkış yap"
          tone="plain"
          onPress={() => {
            void logout().then(() => router.replace('/giris'));
          }}
        />
      </View>
    </Screen>
  );
}
