/**
 * k4-sadakat 15 · kartta konum: üyenin kart ekranında şube konumu ve yol
 * tarifi; konum izni verilirse en yakın şube üstte, mesafeyle. Konum yalnız
 * tarayıcıda kullanılır, sunucuya gönderilmez ve saklanmaz.
 */
import { Alert, Box, Button, Link, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';

import { ErrorAlert, Loading } from '../../components/common';
import { SectionCard, StatusBadge } from '../../components/ui';
import { currentLocale, tx, useT } from '../../i18n';
import { useSession } from '../../lib/session';
import type { BranchItem } from './MemberAppExtras';
import { formatDistance, orderBranches, type Point } from './memberLocation';

export type NearbyStatus = 'idle' | 'asking' | 'granted' | 'denied' | 'unavailable';
export interface Nearby { here: Point | null; status: NearbyStatus; supported: boolean; locate(): void }

/** Tek seferlik konum okuma; sonuç yalnız bu sekmenin belleğinde durur. */
export function useNearby(): Nearby {
  const [here, setHere] = useState<Point | null>(null);
  const [status, setStatus] = useState<NearbyStatus>('idle');
  const supported = typeof navigator !== 'undefined' && !!navigator.geolocation;
  const locate = useCallback(() => {
    if (!supported) { setStatus('unavailable'); return; }
    setStatus('asking');
    navigator.geolocation.getCurrentPosition(
      (p) => { setHere({ lat: p.coords.latitude, lng: p.coords.longitude }); setStatus('granted'); },
      (e) => setStatus(e.code === 1 ? 'denied' : 'unavailable'),
      { timeout: 8000, maximumAge: 300_000 },
    );
  }, [supported]);
  return { here, status, supported, locate };
}

export interface BranchList { items: BranchItem[]; card?: { location: string; branchId: string | null } }

export function useBranchList(token: string) {
  const { api } = useSession();
  return useQuery({ queryKey: ['uye-subeler', token], retry: false, queryFn: () => api.get<BranchList>('/mobile-app/branches', { account: false, headers: { 'x-app-token': token } }) });
}

const routeUrl = (b: BranchItem) => b.directionsUrl ?? b.mapUrl ?? null;

function NearbyNote({ nearby, count }: { nearby: Nearby; count: number }) {
  const t = useT();
  if (count < 2) return null;
  if (nearby.status === 'denied') return <Alert severity="info">{t('Konum izni verilmedi. Şubeler ada göre sıralı; kartınızın şubesi üstte. İzni tarayıcı ayarlarından açabilirsiniz.')}</Alert>;
  if (nearby.status === 'unavailable') return <Alert severity="info">{t('Konumunuz okunamadı. Şubeler ada göre sıralı; kartınızın şubesi üstte.')}</Alert>;
  if (nearby.status === 'granted') return null;
  if (!nearby.supported) return null;
  return (
    <Stack spacing={0.5} alignItems="flex-start">
      <Button size="small" onClick={nearby.locate} disabled={nearby.status === 'asking'}>{nearby.status === 'asking' ? t('Konum alınıyor…') : t('En yakın şubeyi bul')}</Button>
      <Typography variant="caption" color="text.secondary">{t('Konumunuz yalnız bu cihazda mesafe hesabı için kullanılır; bize gönderilmez.')}</Typography>
    </Stack>
  );
}

/** Kart ekranındaki konum kutusu: öndeki şube, mesafe, yol tarifi ve tüm şubelere geçiş. */
export function CardLocation({ token, nearby, onAll }: { token: string; nearby: Nearby; onAll(): void }) {
  const t = useT();
  const list = useBranchList(token);
  if (list.isPending || !list.data) return null;
  const card = list.data.card ?? { location: '', branchId: null };
  const items = orderBranches(list.data.items, nearby.here, card.branchId);
  const top = items[0];
  if (!top && !card.location) return null;
  const nearest = nearby.status === 'granted' && top?.distance != null;
  return (
    <SectionCard title={t('Konum')} subtitle={nearest ? t('Size en yakın şube') : items.length > 1 ? t('Kartınızın şubesi') : undefined}>
      <Stack spacing={1.5} aria-label={t('Kart konumu')}>
        {top && (
          <Box>
            <Stack direction="row" spacing={1} alignItems="baseline" flexWrap="wrap">
              <Typography fontWeight={600}>{top.name}</Typography>
              {top.distance != null && <Typography variant="body2" color="text.secondary">{formatDistance(top.distance, currentLocale())}</Typography>}
            </Stack>
            {top.address && <Typography variant="body2" color="text.secondary">{top.address}</Typography>}
          </Box>
        )}
        {card.location && <Typography variant="body2">{card.location}</Typography>}
        <Stack direction="row" spacing={1} flexWrap="wrap">
          {top && routeUrl(top) && <Button size="small" variant="outlined" href={routeUrl(top)!} target="_blank" rel="noopener noreferrer">{t('Yol tarifi')}</Button>}
          {items.length > 1 && <Button size="small" onClick={onAll}>{t('Tüm şubeler ({n})', { n: items.length })}</Button>}
        </Stack>
        <NearbyNote nearby={nearby} count={items.length} />
      </Stack>
    </SectionCard>
  );
}

const DAYS = [tx('Paz'), tx('Pzt'), tx('Sal'), tx('Çar'), tx('Per'), tx('Cum'), tx('Cmt')];

/** Şubeler: açık mı, kapanışa kalan süre, adres, yol tarifi, telefon; konum izni varsa en yakın üstte. */
export function BranchesSection({ token, nearby: shared }: { token: string; nearby?: Nearby }) {
  const t = useT();
  const own = useNearby();
  const nearby = shared ?? own;
  const list = useBranchList(token);
  if (list.isPending) return <Loading />;
  if (!list.data) return <ErrorAlert error={list.error} />;
  const items = orderBranches(list.data.items, nearby.here, list.data.card?.branchId ?? null);
  return (
    <SectionCard title={t('Şubeler')} subtitle={nearby.status === 'granted' ? t('Size en yakın üstte.') : undefined}>
      <Stack spacing={2}>
        <NearbyNote nearby={nearby} count={items.length} />
        {items.length === 0 && <Typography variant="body2" color="text.secondary">{t('Şube bilgisi yok.')}</Typography>}
        <Stack spacing={2} role="list" aria-label={t('Şubeler')}>
          {items.map((b) => (
            <Box key={b.id} role="listitem">
              {b.imageUrl && <Box component="img" src={b.imageUrl} alt="" loading="lazy" sx={{ width: '100%', aspectRatio: '16 / 9', objectFit: 'cover', borderRadius: 1, display: 'block', mb: 1 }} />}
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                <Typography fontWeight={600}>{b.name}</Typography>
                {b.state.known && <StatusBadge status={b.state.open ? 'ahead' : 'behind'} label={b.state.open ? t('Açık') : t('Kapalı')} />}
                {b.distance !== null && <Typography variant="caption" color="text.secondary">{formatDistance(b.distance, currentLocale())}</Typography>}
              </Stack>
              {b.state.open && b.state.closesInMin !== null && b.state.closesInMin <= 90 && <Typography variant="caption" color="warning.main">{t('{n} dk sonra kapanıyor', { n: b.state.closesInMin })}</Typography>}
              {!b.state.open && b.state.opensAt && <Typography variant="caption" color="text.secondary">{t('Açılış: {saat}', { saat: b.state.opensAt })}</Typography>}
              {b.address && <Typography variant="body2" color="text.secondary">{b.address}</Typography>}
              {b.hours.length > 0 && <Typography variant="caption" color="text.secondary" display="block">{[0, 1, 2, 3, 4, 5, 6].map((d) => { const h = b.hours.filter((x) => x.day === d); return `${t(DAYS[d]!)} ${h.length ? h.map((x) => `${x.open}-${x.close}`).join(', ') : t('kapalı')}`; }).join(' · ')}</Typography>}
              {b.note && <Typography variant="caption" display="block">{b.note}</Typography>}
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
                {routeUrl(b) && <Button size="small" variant="outlined" href={routeUrl(b)!} target="_blank" rel="noopener noreferrer">{t('Yol tarifi')}</Button>}
                {b.phone && <Button size="small" href={`tel:${b.phone.replace(/[^\d+]/g, '')}`}>{t('Ara')}</Button>}
                {b.reviewUrl && <Button size="small" href={b.reviewUrl} target="_blank" rel="noopener noreferrer">{t('Yorum yaz')}</Button>}
              </Stack>
            </Box>
          ))}
        </Stack>
        {nearby.status === 'granted' && <Link component="button" type="button" variant="caption" onClick={nearby.locate} sx={{ alignSelf: 'flex-start' }}>{t('Konumu yenile')}</Link>}
      </Stack>
    </SectionCard>
  );
}
