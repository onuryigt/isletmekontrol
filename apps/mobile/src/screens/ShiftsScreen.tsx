import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Text, View } from 'react-native';

import type { Shift, ShiftRequest } from '../api/types';
import { dayKey, fmtDateTime, fmtLongDay, SHIFT_REQUEST_STATUS, SHIFT_REQUEST_TYPE_LABEL, timeOf, upcomingRange } from '../lib/format';
import { useAccountMutation, useAvailableOpenShifts, useMyShiftRequests, useShifts } from '../lib/queries';
import { crossBranchText, expiryText, isOpen, requestSummary } from '../lib/shiftRequests';
import { Banner, Button, Card, Chip, Empty, ErrorBanner, Loading, SectionTitle } from '../ui/components';
import { useAccess } from '../lib/session';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

export const SHIFT_STATUS_COLOR = { warning: colors.warning, success: colors.success, error: colors.danger, default: colors.muted } as const;
const INVALIDATE = ['shift-requests-mine', 'shift-requests', 'shifts', 'notifications', 'notifications-unread'];

/** Vardiyaları yerel güne göre gruplar. */
export function groupByDay<T extends { startsAt: string }>(shifts: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const s of shifts) {
    const k = dayKey(new Date(s.startsAt));
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  return [...groups.entries()];
}

export function frame(highlighted: boolean) {
  return { marginBottom: space(1.5), borderColor: highlighted ? colors.primary : colors.border, borderWidth: highlighted ? 2 : 1 };
}

/** İş arkadaşından gelen takas/devir teklifi: kabul et ya da geri çevir. */
function IncomingOffer({ request, highlighted }: { request: ShiftRequest; highlighted: boolean }) {
  const respond = useAccountMutation((api, accept: boolean) => api.post(`/shift-requests/${request.id}/respond`, { accept }), INVALIDATE);
  return (
    <Card accessibilityLabel={`${request.requesterName} teklifi`} style={frame(highlighted)}>
      <Text style={{ fontWeight: '700', color: colors.text }}>
        {request.requesterName} · {SHIFT_REQUEST_TYPE_LABEL[request.type]}
      </Text>
      <Text style={{ color: colors.text, marginTop: 2 }}>{requestSummary(request, 'IN')}</Text>
      {request.note ? <Text style={{ color: colors.muted, marginTop: space(0.5) }}>“{request.note}”</Text> : null}
      {expiryText(request) ? <Text style={{ color: colors.muted, marginTop: 2 }}>{expiryText(request)}</Text> : null}
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: space(0.5) }}>
        {request.crossBranch
          ? 'Kabul ederseniz iki şubenin yöneticisinin onayına gider; ikisi de onaylayınca plan değişir.'
          : 'Kabul ederseniz yöneticinin onayına gider; onaylanınca plan değişir.'}
      </Text>
      <ErrorBanner error={respond.error} />
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: space(1) }}>
        <Button tone="plain" title="Geri çevir" onPress={() => respond.mutate(false)} disabled={respond.isPending} />
        <Button tone="success" title="Kabul et" disabled={respond.isPending} onPress={() => respond.mutate(true)} />
      </View>
    </Card>
  );
}

/** Kişinin açtığı ya da ona gelmiş, artık yanıt beklemeyen talep. */
function RequestRow({ request, highlighted }: { request: ShiftRequest; highlighted: boolean }) {
  const cancel = useAccountMutation((api, _v: void) => api.post(`/shift-requests/${request.id}/cancel`), INVALIDATE);
  const s = SHIFT_REQUEST_STATUS[request.status];
  const viewer = request.direction === 'IN' ? 'IN' : 'OUT';
  return (
    <Card accessibilityLabel={`${SHIFT_REQUEST_TYPE_LABEL[request.type]} talebi`} style={frame(highlighted)}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ fontWeight: '700', color: colors.text, flex: 1 }}>
          {SHIFT_REQUEST_TYPE_LABEL[request.type]}
          {viewer === 'IN' ? ` · ${request.requesterName}` : ''}
        </Text>
        <Chip label={s.label} color={SHIFT_STATUS_COLOR[s.color]} />
      </View>
      <Text style={{ color: colors.text, marginTop: 4 }}>{requestSummary(request, viewer)}</Text>
      {crossBranchText(request) ? <Text style={{ color: colors.muted, marginTop: 2 }}>{crossBranchText(request)}</Text> : null}
      {expiryText(request) ? <Text style={{ color: colors.muted, marginTop: 2 }}>{expiryText(request)}</Text> : null}
      {request.decisionNote ? <Text style={{ color: colors.muted, marginTop: 2 }}>Yönetici notu: {request.decisionNote}</Text> : null}
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>Talep: {fmtDateTime(request.createdAt)}</Text>
      <ErrorBanner error={cancel.error} />
      {request.canCancel ? (
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: space(1) }}>
          <Button tone="plain" title="Geri çek" disabled={cancel.isPending} onPress={() => cancel.mutate()} />
        </View>
      ) : null}
    </Card>
  );
}

/**
 * Personel: önümüzdeki iki haftanın vardiyaları, her ileri vardiya için
 * değişiklik/takas/devir talebi, gelen teklifler ve açılan talepler.
 * `focusRequestId` bildirimden gelinen talebi öne alır.
 */
/**
 * Vardiyayı onaylama (42. aşama): kişi vardiyasını gördüğünü bildirir.
 * Saat ya da şube değişirse onay kendiliğinden kalkar.
 */
function ConfirmShift({ shift }: { shift: Shift }) {
  const confirm = useAccountMutation((api, id: string) => api.post(`/shifts/${id}/confirm`), ['shifts', 'attendance-me']);
  if (shift.confirmedAt) {
    return (
      <View style={{ flexDirection: 'row', marginTop: 4 }}>
        <Chip label="Onayladınız" color={colors.success} />
      </View>
    );
  }
  return (
    <View style={{ alignItems: 'flex-start', marginTop: 4 }}>
      <Button tone="plain" title="Vardiyayı onayla" loading={confirm.isPending} onPress={() => confirm.mutate(shift.id)} />
      <ErrorBanner error={confirm.error} />
    </View>
  );
}

export function ShiftsScreen({ focusRequestId }: { focusRequestId?: string } = {}) {
  const router = useRouter();
  const params = useMemo(() => upcomingRange(), []);
  const shifts = useShifts(params);
  const requests = useMyShiftRequests();
  const me = useAccess().data?.membershipId;
  const today = dayKey(new Date());
  const groups = groupByDay<Shift>(shifts.data ?? []);
  const all = requests.data ?? [];
  const focusFirst = (list: ShiftRequest[]) =>
    focusRequestId ? [...list.filter((r) => r.id === focusRequestId), ...list.filter((r) => r.id !== focusRequestId)] : list;
  const incoming = focusFirst(all.filter((r) => r.canRespond));
  const others = focusFirst(all.filter((r) => !r.canRespond));
  const openByShift = new Map(all.filter((r) => r.direction === 'OUT' && isOpen(r)).map((r) => [r.shift.id, r]));
  const now = Date.now();
  const focusMissing = !!focusRequestId && requests.isSuccess && !all.some((r) => r.id === focusRequestId);
  // Başvurulabilecek açık vardiya sayısı (hata olursa yalnız sayı gösterilmez).
  const openShifts = useAvailableOpenShifts();
  const applicable = (openShifts.data ?? []).filter((o) => o.canApply).length;

  return (
    <Screen
      refreshing={shifts.isRefetching || requests.isRefetching}
      onRefresh={() => {
        void shifts.refetch();
        void requests.refetch();
        void openShifts.refetch();
      }}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: space(0.5) }}>
        <Button
          tone="plain"
          title={applicable ? `Açık vardiyalar (${applicable})` : 'Açık vardiyalar'}
          onPress={() => router.push('/acik-vardiyalar')}
        />
        <Button tone="plain" title="Müsaitliğim" onPress={() => router.push('/musaitlik')} />
      </View>
      <ErrorBanner error={requests.error} />
      {focusMissing ? <Banner tone="info">Bu talep artık listede yok; vardiya silinmiş olabilir.</Banner> : null}
      {incoming.length ? (
        <>
          <SectionTitle>Size gelen teklifler</SectionTitle>
          {incoming.map((r) => (
            <IncomingOffer key={r.id} request={r} highlighted={r.id === focusRequestId} />
          ))}
        </>
      ) : null}

      <SectionTitle>Önümüzdeki iki hafta</SectionTitle>
      <ErrorBanner error={shifts.error} />
      {shifts.isPending ? (
        <Loading />
      ) : groups.length === 0 ? (
        <Empty title="Planlanmış vardiya yok" text="Yöneticiniz vardiya yazınca burada görünür." />
      ) : (
        groups.map(([day, list]) => (
          <Card key={day} style={{ marginBottom: space(1.5) }} accessibilityLabel={fmtLongDay(list[0].startsAt)}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={{ fontWeight: '700', color: colors.text, marginRight: space(1) }}>{fmtLongDay(list[0].startsAt)}</Text>
              {day === today ? <Chip label="Bugün" color={colors.primary} /> : null}
            </View>
            {list.map((s) => {
              const open = openByShift.get(s.id);
              const canAsk = !!me && s.membershipId === me && new Date(s.startsAt).getTime() > now;
              return (
                <View key={s.id} style={{ marginTop: space(1) }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ fontSize: 18, fontWeight: '600', color: colors.text }}>
                      {timeOf(s.startsAt)} – {timeOf(s.endsAt)}
                    </Text>
                    <Text style={{ color: colors.muted, alignSelf: 'center' }}>
                      {me && s.membershipId !== me ? `${s.personName} · ` : ''}
                      {s.branchName}
                    </Text>
                  </View>
                  {s.note ? <Text style={{ color: colors.muted, marginTop: 2 }}>{s.note}</Text> : null}
                  {me && s.membershipId === me && new Date(s.endsAt).getTime() > now ? <ConfirmShift shift={s} /> : null}
                  {open ? (
                    <View style={{ flexDirection: 'row', marginTop: 4 }}>
                      <Chip label={`${SHIFT_REQUEST_TYPE_LABEL[open.type]} talebi açık`} color={colors.warning} />
                    </View>
                  ) : canAsk ? (
                    <View style={{ alignItems: 'flex-start', marginTop: 4 }}>
                      <Button tone="plain" title="Değişiklik iste" onPress={() => router.push(`/vardiya-talep?vardiya=${encodeURIComponent(s.id)}`)} />
                    </View>
                  ) : null}
                </View>
              );
            })}
          </Card>
        ))
      )}

      {others.length ? (
        <>
          <SectionTitle>Talepler</SectionTitle>
          {others.map((r) => (
            <RequestRow key={r.id} request={r} highlighted={r.id === focusRequestId} />
          ))}
        </>
      ) : null}
    </Screen>
  );
}
