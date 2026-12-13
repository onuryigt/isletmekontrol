/**
 * Belgelerim (45. aşama): kişiye sunulan sözleşme, yönetmelik ve talimatlar.
 * Onay bekleyenler üstte; onaylananlar ve bilgilendirmeler altta.
 */
import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import type { MyAckDocument } from '../api/types';
import { ACK_TONE, docNote, MY_ACK_STATE } from '../lib/ackDocuments';
import { useMyAckDocuments } from '../lib/queries';
import { Chip, Empty, ErrorBanner, Loading, SectionTitle } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

function DocRow({ doc }: { doc: MyAckDocument }) {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${doc.title}: ${MY_ACK_STATE[doc.state]}`}
      onPress={() => router.push(`/belge?id=${encodeURIComponent(doc.id)}` as never)}
      style={({ pressed }) => ({
        backgroundColor: colors.card,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: colors.border,
        padding: space(2),
        marginBottom: space(1),
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Text style={{ fontWeight: '700', fontSize: 16, color: colors.text }}>{doc.title}</Text>
      <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>{[doc.type?.name, `Sürüm ${doc.versionNumber}`].filter(Boolean).join(' · ')}</Text>
      <View style={{ marginTop: space(1) }}>
        <Chip label={MY_ACK_STATE[doc.state]} color={colors[ACK_TONE[doc.state]]} />
      </View>
      <Text style={{ color: colors.muted, fontSize: 13, marginTop: space(0.75) }}>{docNote(doc)}</Text>
    </Pressable>
  );
}

export function DocumentsScreen() {
  const my = useMyAckDocuments();
  const docs = my.data?.documents ?? [];
  const waiting = docs.filter((d) => d.canConfirm);
  const others = docs.filter((d) => !d.canConfirm);

  return (
    <Screen refreshing={my.isRefetching} onRefresh={() => void my.refetch()}>
      <ErrorBanner error={my.error} />
      {my.isPending ? (
        <Loading />
      ) : docs.length === 0 ? (
        my.error ? null : <Empty title="Size sunulan bir belge yok" text="İşyeriniz bir sözleşme, yönetmelik ya da talimat yayınladığında burada görünür." />
      ) : (
        <>
          {waiting.length > 0 ? (
            <View accessibilityLabel="Onayınızı bekleyenler">
              <SectionTitle>{`Onayınızı bekleyenler (${waiting.length})`}</SectionTitle>
              {waiting.map((d) => (
                <DocRow key={d.id} doc={d} />
              ))}
            </View>
          ) : null}
          {others.length > 0 ? (
            <View accessibilityLabel="Diğer belgeler">
              <SectionTitle>{waiting.length ? 'Onayladıklarınız ve bilgilendirmeler' : 'Belgeler'}</SectionTitle>
              {others.map((d) => (
                <DocRow key={d.id} doc={d} />
              ))}
            </View>
          ) : null}
        </>
      )}
    </Screen>
  );
}
