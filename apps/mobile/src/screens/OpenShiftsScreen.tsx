import { useRouter } from 'expo-router';
import { useState } from 'react';
import { TextInput, Text, View } from 'react-native';

import type { AvailableOpenShift } from '../api/types';
import { openShiftLabel, ownWarning } from '../lib/availability';
import { fmtShiftRange } from '../lib/format';
import { useAccountMutation, useAvailableOpenShifts } from '../lib/queries';
import { Banner, Button, Card, Chip, Empty, ErrorBanner, Loading, SectionTitle, styles } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';
import { frame, SHIFT_STATUS_COLOR } from './ShiftsScreen';

export const TONE_COLOR = { ...SHIFT_STATUS_COLOR, primary: colors.primary } as const;
const INVALIDATE = ['open-shifts-available', 'shifts', 'notifications', 'notifications-unread'];

function OpenShiftCard({ item, highlighted }: { item: AvailableOpenShift; highlighted: boolean }) {
  const [note, setNote] = useState('');
  const apply = useAccountMutation((api, body: { note?: string }) => api.post(`/open-shifts/${item.id}/apply`, body), INVALIDATE);
  const withdraw = useAccountMutation((api, _v: void) => api.post(`/open-shifts/${item.id}/withdraw`), INVALIDATE);
  const s = openShiftLabel(item);
  const live = item.state === 'OPEN';
  const app = item.myApplication;
  const canAskToApply = live && (!app || app.status === 'WITHDRAWN');
  const warning = live ? ownWarning(item.availability) : null;
  const busy = apply.isPending || withdraw.isPending;

  return (
    <Card accessibilityLabel={`Açık vardiya ${fmtShiftRange(item)}`} style={frame(highlighted)}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ fontWeight: '700', color: colors.text, fontSize: 16, flex: 1 }}>{fmtShiftRange(item)}</Text>
        <Chip label={s.label} color={TONE_COLOR[s.color]} />
      </View>
      <Text style={{ color: colors.muted, marginTop: 2 }}>
        {item.businessName} · {item.branchName}
      </Text>
      {item.note ? <Text style={{ color: colors.text, marginTop: space(0.5) }}>{item.note}</Text> : null}
      {app?.note && app.status !== 'WITHDRAWN' ? <Text style={{ color: colors.muted, marginTop: 2 }}>Notunuz: “{app.note}”</Text> : null}
      {item.filledByMe ? <Text style={{ color: colors.success, marginTop: 2 }}>Vardiya planınıza eklendi.</Text> : null}
      {live && app?.status === 'APPLIED' ? (
        <Text style={{ color: colors.muted, marginTop: 2 }}>Yönetici seçim yapınca bildirim alırsınız.</Text>
      ) : null}
      {warning ? (
        <View style={{ marginTop: space(1) }}>
          <Banner tone="warning">{warning}</Banner>
        </View>
      ) : null}
      {live && item.conflict ? (
        <View style={{ marginTop: space(1) }}>
          <Banner tone="error">Başvuramazsınız: {item.conflict}</Banner>
        </View>
      ) : null}
      <ErrorBanner error={apply.error ?? withdraw.error} />
      {canAskToApply ? (
        <View style={{ marginTop: space(1) }}>
          {item.canApply ? (
            <>
              <Text style={styles.label}>Not (isteğe bağlı)</Text>
              <TextInput
                accessibilityLabel="Başvuru notu"
                value={note}
                onChangeText={setNote}
                maxLength={200}
                placeholder="Ör. Akşam 8'e kadar kalabilirim"
                placeholderTextColor={colors.muted}
                style={[styles.input, { marginBottom: space(1) }]}
              />
            </>
          ) : null}
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
            <Button
              tone="success"
              title="Başvur"
              disabled={!item.canApply || busy}
              loading={apply.isPending}
              onPress={() => apply.mutate(note.trim() ? { note: note.trim() } : {}, { onSuccess: () => setNote('') })}
            />
          </View>
        </View>
      ) : live && app?.status === 'APPLIED' ? (
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: space(1) }}>
          <Button tone="plain" title="Geri çek" disabled={busy} onPress={() => withdraw.mutate()} />
        </View>
      ) : null}
    </Card>
  );
}

/**
 * Personel: çalıştığı şubelerde yöneticinin yayınladığı, henüz kimseye
 * verilmemiş vardiyalar. Başvurur ya da başvurusunu geri çeker; sonuçlanan
 * başvurular (verildi / başka birine verildi / kaldırıldı) aşağıda kalır.
 * `focusId` bildirimden gelinen vardiyayı en üste alır.
 */
export function OpenShiftsScreen({ focusId }: { focusId?: string } = {}) {
  const router = useRouter();
  const list = useAvailableOpenShifts();
  const all = list.data ?? [];
  const focused = focusId ? all.find((r) => r.id === focusId) : undefined;
  const rest = all.filter((r) => r !== focused);
  const open = rest.filter((r) => r.state === 'OPEN');
  const done = rest.filter((r) => r.state !== 'OPEN');
  const focusMissing = !!focusId && list.isSuccess && !focused;

  return (
    <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
      <Text style={{ color: colors.muted, marginBottom: space(1) }}>
        Şubenizde kimseye verilmemiş vardiyalar. Başvurursanız yönetici başvuranlardan birini seçer; seçilirseniz vardiya planınıza eklenir.
      </Text>
      <View style={{ alignItems: 'flex-start', marginBottom: space(1) }}>
        <Button tone="plain" title="Müsaitliğim" onPress={() => router.push('/musaitlik')} />
      </View>
      <ErrorBanner error={list.error} />
      {focusMissing ? <Banner tone="info">Bu açık vardiya artık listede yok.</Banner> : null}
      {list.isPending ? (
        <Loading />
      ) : all.length === 0 ? (
        <Empty title="Açık vardiya yok" text="Yöneticiniz açık vardiya yayınlayınca burada görünür ve size bildirim gelir." />
      ) : (
        <>
          {focused ? <OpenShiftCard item={focused} highlighted /> : null}
          {open.length === 0 && !focused ? <Text style={{ color: colors.muted }}>Şu an başvurulabilecek vardiya yok.</Text> : null}
          {open.map((r) => (
            <OpenShiftCard key={r.id} item={r} highlighted={false} />
          ))}
          {done.length ? (
            <>
              <SectionTitle>Sonuçlananlar</SectionTitle>
              {done.map((r) => (
                <OpenShiftCard key={r.id} item={r} highlighted={false} />
              ))}
            </>
          ) : null}
        </>
      )}
    </Screen>
  );
}
