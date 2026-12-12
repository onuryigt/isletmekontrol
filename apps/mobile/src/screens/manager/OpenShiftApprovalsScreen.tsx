import { useState } from 'react';
import { Alert, Text, View } from 'react-native';

import { ApiError } from '../../api/client';
import type { ManagedOpenShift, OpenShiftApplication } from '../../api/types';
import { APPLICATION_LABEL, availabilityWarning, managedOpenShiftLabel, waitingOpenShifts } from '../../lib/availability';
import { fmtDateTime, fmtShiftRange } from '../../lib/format';
import { useAccountMutation, useOpenShiftsToManage } from '../../lib/queries';
import { Banner, Button, Card, Chip, Empty, ErrorBanner, Loading } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';
import { TONE_COLOR } from '../OpenShiftsScreen';
import { frame } from '../ShiftsScreen';
import { ManagerOnly } from './ManagerOnly';
import { Tab, Tabs } from './ShiftRequestsScreen';

const INVALIDATE = ['open-shifts', 'shifts', 'notifications', 'notifications-unread'];

type SelectVars = { applicationId: string; allowUnavailable?: boolean };

/** Sunucu "kişi bu saatlerde uygun değil" dediyse (409, code AVAILABILITY). */
export const isAvailabilityConflict = (e: unknown): e is ApiError => e instanceof ApiError && e.status === 409 && e.code === 'AVAILABILITY';

function Applicant({
  app,
  live,
  busy,
  onSelect,
}: {
  app: OpenShiftApplication;
  live: boolean;
  busy: boolean;
  onSelect: (a: OpenShiftApplication) => void;
}) {
  const waiting = live && app.status === 'APPLIED';
  const s = APPLICATION_LABEL[app.status];
  const warning = waiting ? availabilityWarning(app.availability) : null;
  return (
    <View accessibilityLabel={`${app.fullName} başvurusu`} style={{ marginTop: space(1), paddingTop: space(1), borderTopWidth: 1, borderColor: colors.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.text, fontWeight: '600' }}>{app.fullName}</Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}>Başvuru: {fmtDateTime(app.createdAt)}</Text>
        </View>
        {waiting ? (
          <Button tone="success" title="Seç" disabled={!!app.conflict || busy} onPress={() => onSelect(app)} />
        ) : (
          <Chip label={s.label} color={TONE_COLOR[s.color]} />
        )}
      </View>
      {app.note ? <Text style={{ color: colors.muted, marginTop: 2 }}>“{app.note}”</Text> : null}
      {waiting && app.conflict ? <Text style={{ color: colors.danger, marginTop: 2 }}>Seçilemez: {app.conflict}</Text> : null}
      {warning ? <Text style={{ color: colors.warning, marginTop: 2 }}>Uyarı: {warning}</Text> : null}
    </View>
  );
}

function OpenShiftCard({ item, highlighted }: { item: ManagedOpenShift; highlighted: boolean }) {
  const select = useAccountMutation((api, v: SelectVars) => api.post<ManagedOpenShift>(`/open-shifts/${item.id}/select`, v), INVALIDATE);
  const cancel = useAccountMutation((api, _v: void) => api.post<ManagedOpenShift>(`/open-shifts/${item.id}/cancel`), INVALIDATE);
  const live = item.state === 'OPEN';
  const s = managedOpenShiftLabel(item);
  const busy = select.isPending || cancel.isPending;
  const apps = item.applications ?? [];
  const waiting = apps.filter((a) => a.status === 'APPLIED').length;

  const choose = (app: OpenShiftApplication, allowUnavailable = false) => {
    select.mutate(allowUnavailable ? { applicationId: app.id, allowUnavailable: true } : { applicationId: app.id }, {
      onError: (e) => {
        if (!isAvailabilityConflict(e)) return;
        Alert.alert('Uygunluk uyarısı', `${e.message}\n\n${app.fullName} yine de seçilsin mi?`, [
          { text: 'Vazgeç', style: 'cancel', onPress: () => select.reset() },
          { text: 'Yine de seç', onPress: () => choose(app, true) },
        ]);
      },
    });
  };

  const confirmCancel = () =>
    Alert.alert(
      'Yayından kaldırılsın mı?',
      waiting ? `${waiting} kişi başvurdu; başvuranlara vardiyanın kaldırıldığı bildirilir.` : 'Personel bu vardiyaya artık başvuramaz.',
      [
        { text: 'Vazgeç', style: 'cancel' },
        { text: 'Yayından kaldır', style: 'destructive', onPress: () => cancel.mutate() },
      ],
    );

  return (
    <Card accessibilityLabel={`Açık vardiya ${item.branchName} ${fmtShiftRange(item)}`} style={frame(highlighted)}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ fontWeight: '700', color: colors.text, fontSize: 16, flex: 1 }}>{fmtShiftRange(item)}</Text>
        <Chip label={s.label} color={TONE_COLOR[s.color]} />
      </View>
      <Text style={{ color: colors.muted, marginTop: 2 }}>{item.branchName}</Text>
      {item.note ? <Text style={{ color: colors.text, marginTop: space(0.5) }}>{item.note}</Text> : null}
      <Text style={{ color: colors.muted, marginTop: space(0.5) }}>
        {apps.length === 0 ? 'Henüz başvuran yok.' : live ? `${waiting} bekleyen başvuru` : `${apps.length} başvuru`}
      </Text>
      {apps.map((a) => (
        <Applicant key={a.id} app={a} live={live} busy={busy} onSelect={(x) => choose(x)} />
      ))}
      {isAvailabilityConflict(select.error) ? null : <ErrorBanner error={select.error} />}
      <ErrorBanner error={cancel.error} />
      {live ? (
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: space(1) }}>
          <Button tone="plain" title="Yayından kaldır" disabled={busy} onPress={confirmCancel} />
        </View>
      ) : null}
    </Card>
  );
}

/**
 * Yönetici: kapsadığı şubelerin açık vardiyaları. Başvuranlardan birini seçer
 * (vardiya plana yazılır) ya da vardiyayı yayından kaldırır. Yayınlamak web
 * panelinden yapılır. `focusId` (bildirimden) en üstte ve çerçeveli.
 */
export function OpenShiftApprovalsBody({ focusId }: { focusId?: string }) {
  const [tab, setTab] = useState<Tab>('OPEN');
  const open = useOpenShiftsToManage('OPEN');
  const openList = open.data ?? [];
  const focusDone = !!focusId && open.isSuccess && !openList.some((r) => r.id === focusId);
  const done = useOpenShiftsToManage('DONE', tab === 'DONE' || focusDone);
  const focusedDone = focusDone ? (done.data ?? []).find((r) => r.id === focusId) : undefined;
  const sorted = [...openList].sort((a, b) => Number(b.id === focusId) - Number(a.id === focusId));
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
      <Tabs value={tab} onChange={setTab} waiting={waitingOpenShifts(openList)} />
      {tab === 'OPEN' && focusedDone ? (
        <Banner tone="info">Bu açık vardiya artık açık değil: {managedOpenShiftLabel(focusedDone).label.toLowerCase()}.</Banner>
      ) : null}
      <ErrorBanner error={current.error} />
      {current.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        tab === 'OPEN' ? (
          <Empty title="Açık vardiya yok" text="Web panelindeki vardiya planından açık vardiya yayınlayabilirsiniz; personel başvurunca size bildirim gelir." />
        ) : (
          <Empty title="Henüz sonuçlanan yok" text="Son 30 günde verilen, kaldırılan ya da süresi geçen açık vardiyalar burada görünür." />
        )
      ) : (
        list.map((r) => <OpenShiftCard key={r.id} item={r} highlighted={r.id === focusId} />)
      )}
    </Screen>
  );
}

export function OpenShiftApprovalsScreen({ focusId }: { focusId?: string }) {
  return (
    <ManagerOnly permission="SHIFT_MANAGE">
      <OpenShiftApprovalsBody focusId={focusId} />
    </ManagerOnly>
  );
}
