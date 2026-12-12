import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import type { Leave } from '../../api/types';
import { fmtDateTime, LEAVE_STATUS, LEAVE_TYPE_LABEL } from '../../lib/format';
import { useAccountMutation, useLeavesToDecide } from '../../lib/queries';
import { Banner, Button, Card, Chip, Empty, ErrorBanner, Loading, SectionTitle, styles } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';
import { leaveRange } from '../LeaveScreen';
import { ManagerOnly } from './ManagerOnly';

const STATUS_COLOR = { warning: colors.warning, success: colors.success, error: colors.danger, default: colors.muted } as const;

type Tab = 'PENDING' | 'DECIDED';

/** Bir bekleyen talep: onayla ya da (isteğe bağlı notla) reddet. */
function PendingLeave({ leave, highlighted }: { leave: Leave; highlighted: boolean }) {
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const decide = useAccountMutation(
    (api, v: { decision: 'APPROVED' | 'REJECTED'; note?: string }) => api.post<Leave>(`/leaves/${leave.id}/decide`, v),
    ['leaves', 'notifications', 'notifications-unread'],
  );
  const canDecide = leave.canDecide !== false;

  return (
    <Card
      accessibilityLabel={`${leave.personName} izin talebi`}
      style={{ marginBottom: space(1.5), borderColor: highlighted ? colors.primary : colors.border, borderWidth: highlighted ? 2 : 1 }}
    >
      <Text style={{ fontWeight: '700', color: colors.text, fontSize: 16 }}>{leave.personName}</Text>
      <Text style={{ color: colors.text, marginTop: 2 }}>
        {LEAVE_TYPE_LABEL[leave.type]} · {leaveRange(leave)}
      </Text>
      {leave.note ? <Text style={{ color: colors.muted, marginTop: space(0.5) }}>“{leave.note}”</Text> : null}
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: space(0.5) }}>Talep: {fmtDateTime(leave.createdAt)}</Text>
      {(leave.shiftConflicts ?? 0) > 0 ? (
        <View style={{ marginTop: space(1) }}>
          <Banner tone="warning">
            Bu tarihlerde {leave.personName} için {leave.shiftConflicts} vardiya yazılı. Onaylarsanız vardiyaları ayrıca düzenleyin.
          </Banner>
        </View>
      ) : null}
      <ErrorBanner error={decide.error} />
      {!canDecide ? (
        <Text style={{ color: colors.muted, marginTop: space(1) }}>Bu talebe siz karar veremezsiniz.</Text>
      ) : rejecting ? (
        <View style={{ marginTop: space(1) }}>
          <Text style={styles.label}>Ret nedeni (isteğe bağlı, personel görür)</Text>
          <TextInput
            accessibilityLabel="Ret nedeni"
            value={note}
            onChangeText={setNote}
            maxLength={500}
            multiline
            placeholder="Ör. O hafta sayım var"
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
          <Button tone="success" title="Onayla" loading={decide.isPending} onPress={() => decide.mutate({ decision: 'APPROVED' })} />
        </View>
      )}
    </Card>
  );
}

function DecidedRow({ leave, first }: { leave: Leave; first: boolean }) {
  const s = LEAVE_STATUS[leave.status];
  return (
    <View style={{ paddingVertical: space(1.5), borderTopWidth: first ? 0 : 1, borderColor: colors.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ color: colors.text, fontWeight: '600', flex: 1 }}>{leave.personName}</Text>
        <Chip label={s.label} color={STATUS_COLOR[s.color]} />
      </View>
      <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
        {LEAVE_TYPE_LABEL[leave.type]} · {leaveRange(leave)}
        {leave.decisionNote ? ` · ${leave.decisionNote}` : ''}
      </Text>
    </View>
  );
}

function Tabs({ value, onChange, pending }: { value: Tab; onChange: (t: Tab) => void; pending: number | undefined }) {
  const items: { key: Tab; label: string }[] = [
    { key: 'PENDING', label: pending ? `Bekleyen (${pending})` : 'Bekleyen' },
    { key: 'DECIDED', label: 'Son kararlar' },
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
            style={{
              flex: 1,
              paddingVertical: 10,
              alignItems: 'center',
              borderBottomWidth: 2,
              borderColor: active ? colors.primary : colors.border,
            }}
          >
            <Text style={{ color: active ? colors.primary : colors.muted, fontWeight: '600' }}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Yönetici: onay bekleyen izin talepleri. `focusId` verilirse (bildirimden
 * gelindiyse) o talep en üstte ve çerçeveli gösterilir; talep artık
 * bekleyen değilse son kararlarda aranır.
 */
export function LeaveApprovalsBody({ focusId }: { focusId?: string }) {
  const [tab, setTab] = useState<Tab>('PENDING');
  const pending = useLeavesToDecide('PENDING');
  const all = useLeavesToDecide(undefined, tab === 'DECIDED' || (!!focusId && !!pending.data && !pending.data.some((l) => l.id === focusId)));
  const list = pending.data ?? [];
  const sorted = focusId ? [...list.filter((l) => l.id === focusId), ...list.filter((l) => l.id !== focusId)] : list;
  const decided = (all.data ?? [])
    .filter((l) => l.status !== 'PENDING')
    .sort((a, b) => (b.decidedAt ?? b.createdAt).localeCompare(a.decidedAt ?? a.createdAt));
  const focusedDecided = focusId && !list.some((l) => l.id === focusId) ? decided.find((l) => l.id === focusId) : undefined;

  return (
    <Screen
      refreshing={pending.isRefetching || all.isRefetching}
      onRefresh={() => {
        void pending.refetch();
        if (all.isFetched) void all.refetch();
      }}
    >
      <Tabs value={tab} onChange={setTab} pending={pending.data?.length} />
      {tab === 'PENDING' ? (
        <>
          <ErrorBanner error={pending.error} />
          {focusedDecided ? (
            <Banner tone="info">
              {focusedDecided.personName} adlı kişinin bu talebi artık beklemiyor: {LEAVE_STATUS[focusedDecided.status].label.toLowerCase()}.
            </Banner>
          ) : null}
          {pending.isPending ? (
            <Loading />
          ) : sorted.length === 0 ? (
            <Empty title="Bekleyen talep yok" text="Personel izin istediğinde burada görünür ve size bildirim gelir." />
          ) : (
            sorted.map((l) => <PendingLeave key={l.id} leave={l} highlighted={l.id === focusId} />)
          )}
        </>
      ) : (
        <>
          <ErrorBanner error={all.error} />
          {all.isPending ? (
            <Loading />
          ) : decided.length === 0 ? (
            <Empty title="Henüz karar yok" text="Son iki ayda onaylanan ve reddedilen talepler burada görünür." />
          ) : (
            <>
              <SectionTitle>Son iki ay</SectionTitle>
              <Card style={{ paddingVertical: 0 }}>
                {decided.map((l, i) => (
                  <DecidedRow key={l.id} leave={l} first={i === 0} />
                ))}
              </Card>
            </>
          )}
        </>
      )}
    </Screen>
  );
}

export function LeaveApprovalsScreen({ focusId }: { focusId?: string }) {
  return (
    <ManagerOnly permission="LEAVE_APPROVE">
      <LeaveApprovalsBody focusId={focusId} />
    </ManagerOnly>
  );
}
