import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { ApiError } from '../api/client';
import type { AttendanceRecord } from '../api/types';
import { attendanceBranch } from '../lib/attendanceBranch';
import { fmtDay, fmtDuration, minutesBetween, timeOf } from '../lib/format';
import { getPosition, Position } from '../lib/location';
import { useAccountMutation, useAttendanceMe } from '../lib/queries';
import { Banner, Button, Card, ErrorBanner, Loading, SectionTitle } from '../ui/components';
import { Screen } from '../ui/Screen';
import { colors, space } from '../ui/theme';

function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

const LOCATION_DENIED = 'Konum izni verilmedi. Telefonun Ayarlar bölümünden bu uygulamaya konum izni verip tekrar deneyin.';
const LOCATION_FAILED = 'Konumunuz alınamadı. Açık alanda ya da konum servisi açıkken tekrar deneyin.';

export function AttendanceScreen() {
  const router = useRouter();
  const me = useAttendanceMe();
  const now = useNow();
  const [branchId, setBranchId] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [locating, setLocating] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const clockIn = useAccountMutation((api, body: object) => api.post<AttendanceRecord>('/attendance/clock-in', body), ['attendance-me']);
  const clockOut = useAccountMutation((api, body: object) => api.post<AttendanceRecord>('/attendance/clock-out', body), ['attendance-me']);
  const startBreak = useAccountMutation((api, body: object) => api.post('/attendance/break/start', body), ['attendance-me']);
  const endBreak = useAccountMutation((api, _: void) => api.post('/attendance/break/end', {}), ['attendance-me']);
  const [breakTypeId, setBreakTypeId] = useState('');

  // An explicit override applies to one entry only.
  useEffect(() => {
    if (!me.data) return;
    if (me.data.open || !me.data.branches.some(b => b.id === branchId)) {
      setBranchId('');
      setChoosing(false);
    }
  }, [branchId, me.data]);

  if (me.isPending) return <Screen><Loading /></Screen>;
  if (me.isError) return <Screen onRefresh={() => void me.refetch()}><ErrorBanner error={me.error} /></Screen>;

  const { open, branches, recent, upcomingShifts } = me.data;
  const selected = attendanceBranch(me.data, branchId, now);
  const showPicker = !open && branches.length > 1 && (choosing || !selected);
  const openBranch = open ? branches.find((b) => b.id === open.branchId) : undefined;
  const busy = me.isRefetching || locating || clockIn.isPending || clockOut.isPending || startBreak.isPending || endBreak.isPending;
  const openBreak = open?.openBreak ?? null;
  const breakNow = openBreak ? minutesBetween(openBreak.startedAt, now) : 0;
  const breakLong = !!openBreak && breakNow > openBreak.limitMinutes;
  const typesHere = (me.data.breakTypes ?? []).filter((t) => t.businessId === openBranch?.businessId);
  const nextShift = upcomingShifts.find(s => new Date(s.endsAt) > now);

  async function doClockIn() {
    setLocalError(null);
    clockIn.reset();
    if (!selected) {
      setLocalError('Hangi şubede olduğunuzu seçin.');
      return;
    }
    // The app may have been left open overnight. Never silently clock in at
    // another branch after a refresh or skip its location requirement.
    let context = me.data;
    if (!context) return;
    if (Date.now() - me.dataUpdatedAt > 60_000) {
      const fresh = await me.refetch();
      if (fresh.isError || !fresh.data || fresh.data.open) return;
      context = fresh.data;
      const next = attendanceBranch(context, branchId, new Date());
      if (next?.id !== selected.id || next.requiresLocation !== selected.requiresLocation) {
        setLocalError('Şube bilgileri değişti. Giriş yapacağınız şubeyi kontrol edin.');
        return;
      }
    }
    let pos: Position | null = null;
    if (selected.requiresLocation) {
      setLocating(true);
      const r = await getPosition();
      setLocating(false);
      if (!r.ok) {
        setLocalError(r.reason === 'denied' ? LOCATION_DENIED : LOCATION_FAILED);
        return;
      }
      pos = r.position;
    }
    const auto = !branchId && context.branches.length > 1 && context.suggestedBranchId === selected.id;
    clockIn.mutate({ branchId: selected.id, ...(auto ? { automaticBranch: true } : {}), ...(pos ?? {}) }, {
      onError: error => {
        if (error instanceof ApiError && error.code === 'ATTENDANCE_BRANCH_CHANGED') void me.refetch();
      },
    });
  }

  async function doClockOut() {
    setLocalError(null);
    clockOut.reset();
    let pos: Position | null = null;
    if (openBranch?.requiresLocation) {
      setLocating(true);
      const r = await getPosition(5_000);
      setLocating(false);
      // Çıkışta konum alınamasa da çıkış yapılır; sunucu konumsuz kaydeder.
      if (r.ok) pos = r.position;
    }
    clockOut.mutate(pos ?? {});
  }

  return (
    <Screen refreshing={me.isRefetching} onRefresh={() => void me.refetch()}>
      <Card style={{ alignItems: 'center', paddingVertical: space(4) }}>
        <Text accessibilityLabel="Şu anki saat" style={{ fontSize: 44, fontWeight: '700', color: colors.text }}>
          {timeOf(now)}
        </Text>
        <Text style={{ color: colors.muted }}>{fmtDay(now)}</Text>
        {open ? (
          <View style={{ marginTop: space(2), alignSelf: 'stretch' }}>
            <Banner tone="success">
              {timeOf(open.clockInAt)} itibarıyla {open.branchName} şubesindesiniz · {fmtDuration(minutesBetween(open.clockInAt, now))}
            </Banner>
            {openBreak ? (
              <View style={{ marginTop: space(1) }}>
                <Banner tone={breakLong ? 'warning' : 'info'}>
                  {timeOf(openBreak.startedAt)} itibarıyla {openBreak.typeName ? `${openBreak.typeName} molası` : 'moladasınız'} · {fmtDuration(breakNow)}
                  {breakLong ? ` · ${openBreak.limitMinutes} dakikayı geçti` : ''}
                </Banner>
              </View>
            ) : null}
          </View>
        ) : (
          <Text style={{ marginTop: space(2), color: colors.muted }}>Şu an giriş yapılmış değil.</Text>
        )}

        {!open && selected && !showPicker ? (
          <View style={{ alignSelf: 'stretch', alignItems: 'center', marginTop: space(2) }}>
            <Text style={{ color: colors.text, fontWeight: '700', textAlign: 'center' }}>
              {selected.businessName} · {selected.name}
            </Text>
            {branches.length > 1 ? (
              <Button tone="plain" title="Şubeyi değiştir" onPress={() => setChoosing(true)} disabled={busy} />
            ) : null}
          </View>
        ) : null}
        {showPicker ? (
          <View style={{ alignSelf: 'stretch', marginTop: space(2) }}>
            <Text style={{ color: colors.muted, marginBottom: space(1) }}>Giriş yapacağınız şubeyi seçin</Text>
            {branches.map((b) => {
              const active = b.id === selected?.id;
              return (
                <Pressable
                  key={b.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`${b.businessName} · ${b.name}`}
                  disabled={busy}
                  onPress={() => {
                    setBranchId(b.id);
                    setChoosing(false);
                    setLocalError(null);
                    clockIn.reset();
                  }}
                  style={{
                    minHeight: 48,
                    justifyContent: 'center',
                    padding: space(1.5),
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: active ? colors.primary : colors.border,
                    backgroundColor: active ? colors.selected : colors.card,
                    marginBottom: space(1),
                  }}
                >
                  <Text style={{ color: colors.text, fontWeight: active ? '700' : '400' }}>
                    {b.businessName} · {b.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        {!open && branches.length === 0 ? (
          <View style={{ marginTop: space(2), alignSelf: 'stretch' }}>
            <Banner tone="info">Henüz bir şubeye bağlı değilsiniz. Yöneticinizle görüşün.</Banner>
          </View>
        ) : null}
        {!open && selected?.requiresLocation ? (
          <Text style={{ color: colors.muted, marginTop: space(1.5), textAlign: 'center' }}>Giriş için şubenin {selected.radiusM} m yakınında olmalısınız.</Text>
        ) : null}

        <View style={{ marginTop: space(3), alignSelf: 'stretch', alignItems: 'center' }}>
          {localError ? (
            <View style={{ alignSelf: 'stretch' }}>
              <Banner tone="error">{localError}</Banner>
            </View>
          ) : null}
          <View style={{ alignSelf: 'stretch' }}>
            <ErrorBanner error={clockIn.error ?? clockOut.error ?? startBreak.error ?? endBreak.error} />
          </View>
          {open && openBreak ? (
            <View style={{ marginBottom: space(2) }}>
              <Button title="Molayı bitir" onPress={() => endBreak.mutate(undefined)} disabled={busy} loading={endBreak.isPending} />
            </View>
          ) : null}
          {open && !openBreak ? (
            <View style={{ marginBottom: space(2), alignSelf: 'stretch', alignItems: 'center' }}>
              {typesHere.length > 0 ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', marginBottom: space(1) }}>
                  {[{ id: '', name: 'Genel mola', paid: false }, ...typesHere].map((t) => {
                    const active = t.id === breakTypeId;
                    return (
                      <Pressable
                        key={t.id || 'genel'}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: active }}
                        accessibilityLabel={t.name}
                        onPress={() => setBreakTypeId(t.id)}
                        style={{
                          paddingVertical: space(1),
                          paddingHorizontal: space(1.5),
                          minHeight: 48,
                          justifyContent: 'center',
                          borderRadius: 999,
                          borderWidth: 1,
                          borderColor: active ? colors.primary : colors.border,
                          backgroundColor: active ? colors.selected : colors.card,
                          margin: space(0.5),
                        }}
                      >
                        <Text style={{ color: colors.text, fontWeight: active ? '700' : '400' }}>
                          {t.name}
                          {t.paid ? ' (ücretli)' : ''}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
              <Button
                tone="plain"
                title="Mola başlat"
                onPress={() => startBreak.mutate(breakTypeId && typesHere.some((t) => t.id === breakTypeId) ? { breakTypeId } : {})}
                disabled={busy}
                loading={startBreak.isPending}
              />
            </View>
          ) : null}
          {open ? (
            <Button large tone="danger" title="Çıkış yap" onPress={() => void doClockOut()} disabled={busy} loading={clockOut.isPending} />
          ) : (
            <Button large tone="success" title="Giriş yap" onPress={() => void doClockIn()} disabled={busy || !selected || showPicker} loading={clockIn.isPending} />
          )}
          {locating ? <Text style={{ color: colors.muted, marginTop: space(1) }}>Konumunuz alınıyor…</Text> : null}
          {branches.length > 0 ? (
            <View style={{ marginTop: space(2), alignSelf: 'stretch' }}>
              <Button tone="plain" title={open ? "Kiosk QR'ı ile çıkış" : "Kiosk QR'ı ile giriş"} onPress={() => router.push('/qr-okut')} disabled={busy} />
            </View>
          ) : null}
        </View>
      </Card>

      {nextShift ? (
        <Card style={{ marginTop: space(2) }}>
          <Text style={{ color: colors.muted, fontSize: 12, textTransform: 'uppercase' }}>{new Date(nextShift.startsAt) <= now ? 'Devam eden vardiya' : 'Sıradaki vardiya'}</Text>
          <Text style={{ fontWeight: '700', color: colors.text, marginTop: 2 }}>
            {fmtDay(nextShift.startsAt)} · {timeOf(nextShift.startsAt)} – {timeOf(nextShift.endsAt)}
          </Text>
          <Text style={{ color: colors.muted }}>{nextShift.branchName}</Text>
        </Card>
      ) : null}

      <SectionTitle>Son 14 gün</SectionTitle>
      {recent.length === 0 ? (
        <Text style={{ color: colors.muted }}>Kayıt yok.</Text>
      ) : (
        <Card style={{ paddingVertical: 0 }}>
          {recent.map((r, i) => (
            <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: space(1.5), borderTopWidth: i ? 1 : 0, borderColor: colors.border }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text }}>
                  {fmtDay(r.clockInAt)} · {timeOf(r.clockInAt)} – {r.clockOutAt ? timeOf(r.clockOutAt) : 'devam ediyor'}
                </Text>
                <Text style={{ color: colors.muted, fontSize: 13 }}>
                  {r.branchName}
                  {r.breakMinutes ? ` · mola ${fmtDuration(r.breakMinutes)}` : ''}
                  {r.edited ? ' · yönetici düzeltti' : ''}
                </Text>
              </View>
              {r.clockOutAt ? <Text style={{ color: colors.text }}>{fmtDuration(r.netMinutes ?? minutesBetween(r.clockInAt, r.clockOutAt))}</Text> : null}
            </View>
          ))}
        </Card>
      )}
    </Screen>
  );
}
