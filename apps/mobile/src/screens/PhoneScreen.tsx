import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Text, View } from 'react-native';

import { formatPhone, usePhoneConfig } from '../lib/phone';
import { useSession } from '../lib/session';
import { phonePromptKey, writeKey } from '../lib/storage';
import { Banner, Button, Card, Chip, Loading, SectionTitle } from '../ui/components';
import { PhoneForm } from '../ui/PhoneForm';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

/** Telefonum: numara, doğrulanma durumu ve değiştirme (web'deki Verilerim > Telefonum kartı). */
export function PhoneScreen() {
  const { user } = useSession();
  const config = usePhoneConfig();
  const [done, setDone] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  if (!user || config.isPending) return <Loading />;
  const required = config.data?.required === true;
  const unverified = required && !!user.phone && user.phoneVerified === false;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen>
        <Card>
          <Text style={{ color: colors.muted, fontSize: 13 }}>Kayıtlı numaranız</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text, marginRight: space(1) }}>
              {user.phone ? formatPhone(user.phone) : 'Telefon kayıtlı değil'}
            </Text>
            {user.phone && required ? (
              <Chip label={user.phoneVerified ? 'Doğrulandı' : 'Doğrulanmadı'} color={user.phoneVerified ? colors.success : colors.warning} />
            ) : null}
          </View>
        </Card>
        <View style={{ height: space(1.5) }} />
        {done ? <Banner tone="success">{done}</Banner> : null}
        {unverified ? (
          <Banner tone="warning">Telefonunuz doğrulanmamış. Numaranıza SMS kodu isteyip doğrulayabilir ya da numaranızı değiştirebilirsiniz.</Banner>
        ) : null}
        <SectionTitle>{!user.phone ? 'Telefon ekle' : unverified ? 'Doğrula ya da değiştir' : 'Telefonu değiştir'}</SectionTitle>
        <Card>
          <PhoneForm
            key={formKey}
            initialPhone={unverified ? user.phone : ''}
            onSaved={(u) => {
              setDone(u.phoneVerified ? 'Telefonunuz doğrulandı.' : 'Telefonunuz kaydedildi.');
              setFormKey((k) => k + 1);
            }}
          />
        </Card>
      </Screen>
    </KeyboardAvoidingView>
  );
}

/**
 * İlk girişte bir kez: doğrulama açıksa ve telefon doğrulanmamışsa kişiden
 * numarasını SMS koduyla doğrulamasını ister. "Şimdi değil" ile geçilebilir;
 * sonra Telefonum ekranından doğrulanır.
 */
export function VerifyPhoneScreen() {
  const { user } = useSession();
  const router = useRouter();
  const qc = useQueryClient();

  // Ekran bu telefonda bu kişiye bir kez gösterilir.
  useEffect(() => {
    if (!user) return;
    qc.setQueryData(['phone-prompt', user.id], true);
    void writeKey(phonePromptKey(user.id), '1');
  }, [user, qc]);

  if (!user) return <Loading />;
  const next = () => router.replace('/');

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen>
        <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: '700', color: colors.text, marginTop: space(2) }}>
          Telefonunuzu doğrulayın
        </Text>
        <Text style={{ color: colors.muted, marginTop: space(0.5), marginBottom: space(2) }}>
          Numaranıza 6 haneli bir kod göndereceğiz. Kodu yazınca telefonunuz doğrulanmış olur.
        </Text>
        <Card>
          <PhoneForm initialPhone={user.phone} submitLabel="Doğrula" onSaved={next} />
        </Card>
        <View style={{ marginTop: space(2) }}>
          <Button title="Şimdi değil" tone="plain" onPress={next} />
        </View>
        <Text style={{ color: colors.muted, textAlign: 'center', fontSize: 13 }}>Daha sonra ana ekrandaki "Telefonum" bağlantısından doğrulayabilirsiniz.</Text>
      </Screen>
    </KeyboardAvoidingView>
  );
}
