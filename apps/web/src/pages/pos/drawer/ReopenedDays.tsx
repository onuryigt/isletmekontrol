import { Box, Card, Chip, Typography } from '@mui/material';
import { t } from '../../../i18n';
import { fmtDate } from '../../../lib/format';
import { localTime, type DayPart } from './types';

/** Bir iş günü birden çok kasa oturumunu kapsar. Kapanışlar oturum başına tekrarlanmaz. */
export function ReopenedDays({ days = [], timezone }: { days?: DayPart[]; timezone: string }) {
  const groups = new Map<string, DayPart[]>();
  for (const day of days) {
    const rows = groups.get(day.businessDate);
    if (rows) rows.push(day);
    else groups.set(day.businessDate, [day]);
  }
  const when = (iso: string) => localTime(iso, timezone);
  return <>{Array.from(groups, ([date, rows]) => {
    if (!rows.some(row => row.reopenedAt)) return null;
    const title = t('İş günü') + ' · ' + fmtDate(date);
    return <Card key={date} component="section" variant="outlined" aria-label={title} sx={{ p: 2, overflowWrap: 'anywhere' }}>
      <Typography variant="subtitle1" component="h3">{title}</Typography>
      <Box component="ol" sx={{ my: 0, paddingInlineStart: 3 }}>
        {rows.sort((a, b) => a.part - b.part).map(row => <Box component="li" key={row.part} sx={{ py: 1 }}>
          <Typography>{t('Kapatıldı')} · {when(row.closedAt)} · <bdi>{row.closedBy}</bdi>
            {row.zNo && <> · {t('Z raporu')} <bdi>{row.zNo}</bdi></>}
          </Typography>
          {row.reopenedAt && <>
            <Chip size="small" color="warning" label={t('Yeniden açıldı')}/> {when(row.reopenedAt)}
            {row.reopenedBy && <> · <bdi>{row.reopenedBy}</bdi></>}
            {row.reopenReason && <Typography variant="body2">{t('Yeniden açma nedeni')} · <bdi>{row.reopenReason}</bdi></Typography>}
          </>}
        </Box>)}
      </Box>
    </Card>;
  })}</>;
}
