/** Telefonda haftalık plan: üstte günler, altında seçili günün ekibi. Önce o gün çalışanlar, başlama sırasıyla. */
import { Box, Card, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { type ReactNode, useState } from 'react';

import type { Shift, StaffPerson } from '../../api/types';
import { currentLocale, t } from '../../i18n';
import { dayKey, fmtDay } from '../../lib/format';

export function PhoneDayPlan({ days, people, shiftsOn, sub, actions, total, unassigned }: {
  days: Date[];
  people: StaffPerson[];
  shiftsOn(p: StaffPerson, d: Date): Shift[];
  sub(p: StaffPerson): ReactNode;
  actions(p: StaffPerson, d: Date, row: number): ReactNode;
  /** Günün toplamı: kişi, saat, maliyet. */
  total(d: Date): string;
  unassigned(d: Date): ReactNode[];
}) {
  const today = days.findIndex((d) => dayKey(d) === dayKey(new Date()));
  // Seçilen gün hafta değişince aynı gün olarak kalır; seçilmediyse bugün, başka haftada ilk gün.
  const [picked, setPicked] = useState<number | null>(null);
  const index = picked ?? Math.max(0, today);
  const day = days[index];
  const start = (p: StaffPerson) => Math.min(...shiftsOn(p, day).map((s) => new Date(s.startsAt).getTime()), Number.MAX_SAFE_INTEGER);
  const sorted = [...people].sort((a, b) => start(a) - start(b));
  const waiting = unassigned(day);
  return (
    <Card component="section" aria-label={t('Haftalık vardiya planı')}>
      <ToggleButtonGroup
        exclusive
        fullWidth
        value={index}
        onChange={(_, v: number | null) => v !== null && setPicked(v)}
        aria-label={t('Gün')}
        sx={{ borderRadius: 0, '& .MuiToggleButton-root': { minWidth: 0, px: 0, flexDirection: 'column', lineHeight: 1.25 } }}
      >
        {days.map((d, i) => (
          <ToggleButton key={dayKey(d)} value={i} aria-label={fmtDay(d)} aria-current={i === today ? 'date' : undefined} sx={{ minHeight: 52 }}>
            <Box component="span" sx={{ fontSize: 12, fontWeight: 500 }}>{d.toLocaleDateString(currentLocale(), { weekday: 'short' })}</Box>
            <Box component="span" sx={{ fontSize: 15, fontWeight: i === today ? 700 : 500, textDecoration: i === today ? 'underline' : 'none', textUnderlineOffset: '3px' }}>{d.getDate()}</Box>
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      <Box sx={{ px: 2, pt: 1.5 }}>
        <Typography variant="subtitle2" component="h2">{fmtDay(day)}</Typography>
        <Typography variant="caption" color="text.secondary">{total(day)}</Typography>
      </Box>
      <Box component="ul" aria-label={t('{gun} vardiyaları', { gun: fmtDay(day) })} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {sorted.map((p, i) => (
          <Stack component="li" key={p.membershipId} aria-label={p.fullName} direction="row" spacing={1} alignItems="center" sx={{ px: 2, py: 1, borderTop: i ? 1 : 0, borderColor: 'divider' }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body2" fontWeight={600}>{p.fullName}</Typography>
              <Typography variant="caption" color="text.secondary" component="div">{sub(p)}</Typography>
            </Box>
            <Box sx={{ flexShrink: 0, maxWidth: '60%', '& .MuiStack-root': { justifyContent: 'flex-end' }, '& .MuiIconButton-root': { minWidth: 44, minHeight: 44 } }}>{actions(p, day, i)}</Box>
          </Stack>
        ))}
        {waiting.length > 0 && (
          <Stack component="li" direction="row" spacing={1} alignItems="center" sx={{ px: 2, py: 1, borderTop: 1, borderColor: 'divider' }}>
            <Box sx={{ flex: 1 }}>
              <Typography variant="body2" fontWeight={600}>{t('Atanmamış')}</Typography>
              <Typography variant="caption" color="text.secondary">{t('Kişi atayın ya da onayda açık vardiya olarak yayınlansın')}</Typography>
            </Box>
            <Stack spacing={0.5}>{waiting}</Stack>
          </Stack>
        )}
      </Box>
    </Card>
  );
}
