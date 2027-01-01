/** Gönderilen bildirimin ve otomatik mesajların sonucu. */
import { Box, Typography } from '@mui/material';

import { ErrorAlert, Loading } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtMoney, fmtNumber, fmtPct } from '../../../lib/format';
import { useAdmin } from './appAdmin';

/** Birkaç üyede yüzde yanıltır, yalnız sayı yazılır. */
const FEW = 10;

interface Result { /** Süre mesajın ertesi gününden başlar. */ nextDay?: boolean; days: number; running: boolean; currency: string | null; reached: { members: number; came: number; cameBefore: number; spend: number | null; spendBefore: number | null; opened: number; openedCame: number }; missed: { members: number; came: number; cameBefore: number }; unknown: number; /** Otomatik kuralda: son kaç günün gönderimleri. */ sentDays?: number; /** false: bir hafta öncesi kuralın kendisinden etkilenir, yazılmaz. */ comparable?: boolean }

/** Bildirimden sonra gelen üyeler: bir hafta öncenin aynı günleri ve bildirim ulaşmayanlarla yan yana. Nedeni bildirimdir denmez. */
export function PushResult({ businessId, path }: { businessId: string; path: string }) {
  const q = useAdmin<Result>('mobile-deliveries', path, businessId);
  if (!q.data) return q.isPending ? <Loading /> : <ErrorAlert error={q.error} />;
  const { days, running, currency, reached, missed, unknown, sentDays, nextDay, comparable = true } = q.data;
  if (sentDays && !reached.members && !missed.members && !unknown) return <Typography variant="body2" color="text.secondary">{t('Son {n} günde üstünden bir hafta geçmiş gönderim yok.', { n: sentDays })}</Typography>;
  const rate = (n: number, of: number) => fmtPct((n / of) * 100, 0);
  const lines = !reached.members ? [unknown ? t('Bildirimin ulaşıp ulaşmadığı bilinmiyor.') : t('Bildirim hiçbir üyeye ulaşmadı.')] : [
    !comparable ? t(reached.members < FEW ? 'Bildirim ulaşan {n} üyeden {gelen} üye geldi.' : 'Bildirim ulaşan {n} üyeden {gelen} üye geldi ({oran}).', { n: fmtNumber(reached.members), gelen: fmtNumber(reached.came), oran: rate(reached.came, reached.members) })
      : t(reached.members < FEW ? 'Bildirim ulaşan {n} üyeden {gelen} üye geldi. Bir hafta önce aynı günlerde {once} üye gelmişti.' : 'Bildirim ulaşan {n} üyeden {gelen} üye geldi ({oran}). Bir hafta önce aynı günlerde {once} üye gelmişti ({onceki}).', { n: fmtNumber(reached.members), gelen: fmtNumber(reached.came), oran: rate(reached.came, reached.members), once: fmtNumber(reached.cameBefore), onceki: rate(reached.cameBefore, reached.members) }),
    reached.spend === null || reached.spendBefore === null
      ? t('Satışlar birden çok para biriminde olduğu için harcama toplanmadı.')
      : !comparable ? t('Harcadıkları: {tutar}', { tutar: fmtMoney(reached.spend, currency) })
      : t('Harcadıkları: {tutar} · bir hafta önce: {once}', { tutar: fmtMoney(reached.spend, currency), once: fmtMoney(reached.spendBefore, currency) }),
    ...(reached.opened ? [t('Bildirimi açan {n} üyeden {gelen} üye geldi.', { n: fmtNumber(reached.opened), gelen: fmtNumber(reached.openedCame) })] : []),
    ...(missed.members ? [t(missed.members < FEW ? 'Bildirim ulaşmayan {n} üyeden {gelen} üye geldi.' : 'Bildirim ulaşmayan {n} üyeden {gelen} üye geldi ({oran}).', { n: fmtNumber(missed.members), gelen: fmtNumber(missed.came), oran: rate(missed.came, missed.members) })] : []),
  ];
  return (
    <Box component="section" aria-label={t('Bildirimden sonra gelenler')} sx={{ mb: 2 }}>
      <Typography variant="subtitle1" component="h3" fontWeight={600}>{t('Bildirimden sonraki {n} gün', { n: days })}</Typography>
      {lines.map((x, i) => <Typography key={i} variant="body2" sx={{ mt: 0.5 }}>{x}</Typography>)}
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
        {sentDays && t('Son {n} günün üstünden bir hafta geçmiş gönderimleri.', { n: sentDays })} {nextDay && t('Mesajın gittiği gün sayılmaz.')} {running && t('Bildirimin üstünden {n} gün dolmadı; sayılar değişebilir.', { n: days })} {t('Kasada üyeye bağlanan ziyaretler sayılır. Bu üyelerin bir kısmı bildirim olmasa da gelebilirdi.')}
      </Typography>
    </Box>
  );
}
