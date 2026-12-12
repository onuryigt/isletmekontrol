import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import type { ShiftRequest } from '../../api/types';
import { fmtDateTime, SHIFT_REQUEST_STATUS, SHIFT_REQUEST_TYPE_LABEL } from '../../lib/format';
import { useAccountMutation, useShiftRequestsToDecide } from '../../lib/queries';
import { crossBranchText, expiryText, requestSummary } from '../../lib/shiftRequests';
import { Banner, Button, Card, Chip, Empty, ErrorBanner, Loading, styles } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';
import { frame, SHIFT_STATUS_COLOR } from '../ShiftsScreen';
import { ManagerOnly } from './ManagerOnly';

export type Tab = 'OPEN' | 'DONE';

/** Bir talep: bekliyorsa onayla / (notla) reddet; değilse durumu. */
function RequestCard({ request, highlighted }: { request: ShiftRequest; highlighted: boolean }) {
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const decide = useAccountMutation(
    (api, v: { decision: 'APPROVED' | 'REJECTED'; note?: string }) => api.post(`/shift-requests/${request.id}/decide`, v),
    ['shift-requests', 'shifts', 'notifications', 'notifications-unread'],
  );
  const s = SHIFT_REQUEST_STATUS[request.status];
  const pending = request.status === 'PENDING';

  return (
    <Card accessibilityLabel={`${request.requesterName} vardiya talebi`} style={frame(highlighted)}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ fontWeight: '700', color: colors.text, fontSize: 16, flex: 1 }}>
          {SHIFT_REQUEST_TYPE_LABEL[request.type]} · {request.branchName}
          {request.crossBranch && request.targetBranchName ? ` ↔ ${request.targetBranchName}` : ''}
        </Text>
        <Chip label={s.label} color={SHIFT_STATUS_COLOR[s.color]} />
      </View>
      <Text style={{ color: colors.text, marginTop: 4 }}>{requestSummary(request, 'MANAGER')}</Text>
      {crossBranchText(request) ? <Text style={{ color: colors.muted, marginTop: 2 }}>{crossBranchText(request)}</Text> : null}
      {expiryText(request) ? <Text style={{ color: colors.muted, marginTop: 2 }}>{expiryText(request)}</Text> : null}
      {request.note ? <Text style={{ color: colors.muted, marginTop: space(0.5) }}>“{request.note}”</Text> : null}
      {request.decisionNote ? <Text style={{ color: colors.muted, marginTop: 2 }}>Karar notu: {request.decisionNote}</Text> : null}
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: space(0.5) }}>Talep: {fmtDateTime(request.createdAt)}</Text>
      {request.status === 'PENDING_PEER' ? (
        <Text style={{ color: colors.muted, marginTop: space(1) }}>{request.targetName} henüz yanıt vermedi; kabul ederse onayınıza düşer.</Text>
      ) : null}
      {pending && request.problem ? (
        <View style={{ marginTop: space(1) }}>
          <Banner tone="warning">Şu an onaylanamaz: {request.problem}</Banner>
        </View>
      ) : null}
      <ErrorBanner error={decide.error} />
      {!pending ? null : !request.canDecide ? (
        <Text style={{ color: colors.muted, marginTop: space(1) }}>
          {request.crossBranch && (request.awaitingBranches ?? []).length === 1
            ? `Bir şube onayladı; ${(request.awaitingBranches ?? [])[0].name} şubesinin onayı bekleniyor.`
            : 'Bu talebe siz karar veremezsiniz.'}
        </Text>
      ) : rejecting ? (
        <View style={{ marginTop: space(1) }}>
          <Text style={styles.label}>Ret nedeni (isteğe bağlı, personel görür)</Text>
          <TextInput
            accessibilityLabel="Ret nedeni"
            value={note}
            onChangeText={setNote}
            maxLength={500}
            multiline
            placeholder="Ör. O gün kadro yetersiz"
            placeholderTextColor={colors.muted}
            style={[styles.input, { minHeight: 60, marginBottom: space(1) }]}
          />
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
            <Button tone="plain" title="Vazgeç" onPress={() => setRejecting(false)} disabled={decide.isPending} />
            <Button tone="danger" title="Reddet" loading={decide.isPending} onPress={() => decide.mutate({ decision: 'REJECTED', note: note.trim() || undefined })} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: space(1) }}>
          <Button tone="plain" title="Reddet…" onPress={() => setRejecting(true)} disabled={decide.isPending} />
          <Button
            tone="success"
            title="Onayla"
            loading={decide.isPending}
            disabled={!!request.problem}
            onPress={() => decide.mutate({ decision: 'APPROVED' })}
          />
        </View>
      )}
    </Card>
  );
}

export function Tabs({ value, onChange, waiting }: { value: Tab; onChange: (t: Tab) => void; waiting: number }) {
  const items: { key: Tab; label: string }[] = [
    { key: 'OPEN', label: waiting ? `Açık (${waiting})` : 'Açık' },
    { key: 'DONE', label: 'Sonuçlanan' },
  ];
  return (
    <View style={{ flexDirection: 'row', marginBottom: space(1.5) }}>
      {items.map((t) => {
        const active = t.key === value;
        return (
          <Pressable
            key={t.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(t.key)}
            style={{ flex: 1, paddingVertical: 10, alignItems: 'center', borderBottomWidth: 2, borderColor: active ? colors.primary : colors.border }}
          >
            <Text style={{ color: active ? colors.primary : colors.muted, fontWeight: '600' }}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Yönetici: kapsadığı şubelerin vardiya talepleri. Onay bekleyenler önce;
 * `focusId` (bildirimden) en üstte ve çerçeveli. Talep sonuçlandıysa
 * Sonuçlanan sekmesinde aranır.
 */
export function ShiftRequestsBody({ focusId }: { focusId?: string }) {
  const [tab, setTab] = useState<Tab>('OPEN');
  const open = useShiftRequestsToDecide('OPEN');
  const openList = open.data ?? [];
  const focusDone = !!focusId && open.isSuccess && !openList.some((r) => r.id === focusId);
  const done = useShiftRequestsToDecide('DONE', tab === 'DONE' || focusDone);
  const focusedDone = focusDone ? (done.data ?? []).find((r) => r.id === focusId) : undefined;
  const rank = (r: ShiftRequest) => (r.id === focusId ? 0 : r.status === 'PENDING' && r.canDecide ? 1 : 2);
  const sorted = [...openList].sort((a, b) => rank(a) - rank(b));
  const waiting = openList.filter((r) => r.status === 'PENDING' && r.canDecide).length;
  const current = tab === 'OPEN' ? open : done;
  const list = tab === 'OPEN' ? sorted : (done.data ?? []);

  return (
    <Screen
      refreshing={open.isRefetching || done.isRefetching}
      onRefresh={() => {
        void open.refetch();
        if (done.isFetched) void done.refetch();
      }}
    >
      <Tabs value={tab} onChange={setTab} waiting={waiting} />
      {tab === 'OPEN' && focusedDone ? (
        <Banner tone="info">
          {focusedDone.requesterName} adlı kişinin bu talebi artık açık değil: {SHIFT_REQUEST_STATUS[focusedDone.status].label.toLowerCase()}.
        </Banner>
      ) : null}
      <ErrorBanner error={current.error} />
      {current.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        tab === 'OPEN' ? (
          <Empty title="Açık talep yok" text="Personel vardiya değişikliği ya da takas istediğinde burada görünür ve size bildirim gelir." />
        ) : (
          <Empty title="Henüz sonuçlanan yok" text="Son 30 günde sonuçlanan talepler burada görünür." />
        )
      ) : (
        list.map((r) => <RequestCard key={r.id} request={r} highlighted={r.id === focusId} />)
      )}
    </Screen>
  );
}

export function ShiftRequestsScreen({ focusId }: { focusId?: string }) {
  return (
    <ManagerOnly permission="SHIFT_MANAGE">
      <ShiftRequestsBody focusId={focusId} />
    </ManagerOnly>
  );
}
