import { Card, CardContent, Chip, Stack, Typography } from '@mui/material';
import { useMemo } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { addDays, dayKey, fmtLongDay, timeOf } from '../../lib/format';
import { useShifts } from '../../lib/queries';
import { StaffShell } from './StaffShell';

export function MyShiftsPage() {
  const params = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return { from: start.toISOString(), to: addDays(start, 14).toISOString() };
  }, []);
  const shifts = useShifts(params);
  const today = dayKey(new Date());

  const groups = new Map<string, NonNullable<typeof shifts.data>>();
  for (const s of shifts.data ?? []) {
    const k = dayKey(new Date(s.startsAt));
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }

  return (
    <StaffShell title="Vardiyam">
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Önümüzdeki iki hafta
      </Typography>
      <ErrorAlert error={shifts.error} />
      {shifts.isPending ? (
        <Loading />
      ) : groups.size === 0 ? (
        <EmptyState title="Planlanmış vardiya yok" text="Yöneticiniz vardiya yazınca burada görünür." />
      ) : (
        <Stack spacing={1.5}>
          {[...groups.entries()].map(([day, list]) => (
            <Card key={day} component="section" aria-label={fmtLongDay(list[0].startsAt)}>
              <CardContent>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography fontWeight={700}>{fmtLongDay(list[0].startsAt)}</Typography>
                  {day === today && <Chip size="small" color="primary" label="Bugün" />}
                </Stack>
                {list.map((s) => (
                  <Stack key={s.id} direction="row" justifyContent="space-between" sx={{ mt: 1 }}>
                    <Typography variant="h6" component="p">
                      {timeOf(s.startsAt)} – {timeOf(s.endsAt)}
                    </Typography>
                    <Typography color="text.secondary" sx={{ alignSelf: 'center' }}>
                      {s.branchName}
                    </Typography>
                  </Stack>
                ))}
                {list.some((s) => s.note) && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    {list.map((s) => s.note).filter(Boolean).join(' · ')}
                  </Typography>
                )}
              </CardContent>
            </Card>
          ))}
        </Stack>
      )}
    </StaffShell>
  );
}
