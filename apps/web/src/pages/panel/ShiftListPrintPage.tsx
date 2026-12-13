/**
 * Yazdırılabilir vardiya listesi (41. aşama): haftalık ya da aylık tablo. Panel
 * kabuğunun dışında, açık zeminde açılır; tarayıcının yazdır penceresiyle
 * kâğıda ya da PDF'e alınır. Kişi yalnızca görmeye yetkili olduğu vardiyaları görür.
 */
import PrintIcon from '@mui/icons-material/PrintOutlined';
import { Box, Button, Stack, Typography } from '@mui/material';
import { useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { useDs } from '../../design/ds';
import { fmtDate } from '../../lib/format';
import { hoursLabel, useShiftList } from '../../lib/phase41';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const weekday = new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: 'UTC' });
const dayHead = (day: string) => ({ number: Number(day.slice(8)), name: weekday.format(new Date(`${day}T00:00:00Z`)) });

export function ShiftListPrintPage() {
  const [search] = useSearchParams();
  const from = search.get('bas') ?? '';
  const to = search.get('bit') ?? '';
  const valid = DAY.test(from) && DAY.test(to) && from <= to;
  const q = useShiftList({ from, to, branchId: search.get('sube') || undefined, roleId: search.get('rol') || undefined }, valid);
  const ds = useDs();
  const r = q.data;
  const dense = (r?.days.length ?? 0) > 10;
  const cell = { border: `1px solid ${ds.line}`, padding: dense ? '2px 3px' : '4px 6px', fontSize: dense ? 9.5 : 12, verticalAlign: 'top' as const };

  return (
    <Box sx={{ minHeight: '100dvh', bgcolor: 'background.default', py: { xs: 2, md: 4 }, px: 2, '@media print': { p: 0, bgcolor: 'transparent' } }}>
      <style>{'@page { size: A4 landscape; margin: 10mm; }'}</style>
      <Box sx={{ maxWidth: dense ? 1500 : 1100, mx: 'auto' }}>
        <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mb: 2, displayPrint: 'none' }}>
          <Button variant="contained" startIcon={<PrintIcon />} onClick={() => window.print()} disabled={!r || r.rows.length === 0}>
            Yazdır ya da PDF olarak kaydet
          </Button>
        </Stack>
        <ErrorAlert error={q.error} />
        {!valid ? (
          <EmptyState title="Dönem seçilmedi" text="Vardiya listesini yazdırmak için vardiya planı sayfasındaki Vardiya listesi düğmesini kullanın." />
        ) : q.isPending ? (
          <Loading />
        ) : r ? (
          <Box component="article" sx={{ bgcolor: 'background.paper', border: `1px solid ${ds.line}`, borderRadius: 2, p: { xs: 2, md: 3 }, '@media print': { border: 'none', p: 0, borderRadius: 0 } }}>
            <Typography variant="h6" component="h1">
              Vardiya listesi
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {r.title} · {fmtDate(r.from)} – {fmtDate(r.to)} · {r.totals.people} kişi, {r.totals.shiftCount} vardiya, {hoursLabel(r.totals.totalMinutes)}
            </Typography>
            {r.rows.length === 0 ? (
              <Typography>Bu dönemde planlanmış vardiya yok.</Typography>
            ) : (
              <Box sx={{ overflowX: 'auto', '@media print': { overflow: 'visible' } }}>
                <Box component="table" aria-label="Vardiya listesi" sx={{ borderCollapse: 'collapse', width: '100%' }}>
                  <thead>
                    <tr>
                      <Box component="th" scope="col" sx={{ ...cell, textAlign: 'left', minWidth: dense ? 90 : 150 }}>
                        Kişi
                      </Box>
                      {r.days.map((d) => {
                        const h = dayHead(d);
                        return (
                          <Box component="th" scope="col" key={d} sx={{ ...cell, textAlign: 'center' }} aria-label={fmtDate(d)}>
                            {h.number}
                            <Box component="span" sx={{ display: 'block', fontWeight: 400, color: 'text.secondary' }}>
                              {h.name}
                            </Box>
                          </Box>
                        );
                      })}
                      <Box component="th" scope="col" sx={{ ...cell, textAlign: 'right' }}>
                        Toplam
                      </Box>
                    </tr>
                  </thead>
                  <tbody>
                    {r.rows.map((p) => (
                      <Box component="tr" key={p.membershipId} sx={{ breakInside: 'avoid' }}>
                        <Box component="th" scope="row" sx={{ ...cell, textAlign: 'left' }}>
                          {p.personName}
                          <Box component="span" sx={{ display: 'block', fontWeight: 400, color: 'text.secondary' }}>
                            {p.roleName}
                          </Box>
                        </Box>
                        {r.days.map((d) => (
                          <Box component="td" key={d} sx={{ ...cell, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                            {p.cells[d]?.text.split(', ').map((line) => (
                              <Box component="span" key={line} sx={{ display: 'block', whiteSpace: dense ? 'normal' : 'nowrap' }}>
                                {line}
                              </Box>
                            )) ?? ''}
                          </Box>
                        ))}
                        <Box component="td" sx={{ ...cell, textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {hoursLabel(p.totalMinutes)}
                        </Box>
                      </Box>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <Box component="th" scope="row" sx={{ ...cell, textAlign: 'left' }}>
                        Günlük toplam
                      </Box>
                      {r.days.map((d) => (
                        <Box component="td" key={d} sx={{ ...cell, textAlign: 'center', fontWeight: 600 }}>
                          {r.dayTotals[d].people ? `${r.dayTotals[d].people} kişi` : ''}
                          {r.dayTotals[d].people > 0 && (
                            <Box component="span" sx={{ display: 'block', fontWeight: 400 }}>
                              {hoursLabel(r.dayTotals[d].minutes)}
                            </Box>
                          )}
                        </Box>
                      ))}
                      <Box component="td" sx={{ ...cell, textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {hoursLabel(r.totals.totalMinutes)}
                      </Box>
                    </tr>
                  </tfoot>
                </Box>
              </Box>
            )}
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
              Saatler şubenin saat dilimine göredir ({r.timeZone}). Bitişi başlangıcından küçük olan vardiyalar ertesi gün biter.
            </Typography>
          </Box>
        ) : null}
      </Box>
    </Box>
  );
}
