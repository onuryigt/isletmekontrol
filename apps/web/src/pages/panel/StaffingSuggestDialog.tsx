/**
 * Kadro ihtiyacı önerisi (docs/sozlesme/kadro-ihtiyaci-onerisi.md): son
 * haftaların satışına göre hangi gün ve saatte en az kaç kişi gerektiği.
 * Seçilen satırlar kural olur; sayı kaydetmeden önce değiştirilebilir.
 */
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import type { StaffingSuggestion, StaffingSuggestions } from '../../api/phase41';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { t as translate, tx } from '../../i18n';
import { fmtMoneyWhole, fmtNumber } from '../../lib/format';
import { PLANNING_KEYS, useStaffingSuggestions, WEEKDAYS } from '../../lib/phase41';
import { useAccountMutation } from '../../lib/queries';

const EMPTY: Record<StaffingSuggestions['status'], { title: string; text: string }> = {
  OK: { title: tx('Eklenecek kural yok'), text: tx('Son haftaların satışına göre en az iki kişi isteyen ve kuralı olmayan bir saat aralığı bulunmadı.') },
  NO_SALES_ACCESS: { title: tx('Satışları görme yetkiniz yok'), text: tx('Öneri saatlik cirodan hesaplanır. Bu şubenin satışlarını görebilen biri bakabilir.') },
  NO_SALES: { title: tx('Henüz satış yok'), text: tx('Öneri için haftanın aynı gününden en az üç satışlı gün gerekir.') },
  FEW_DAYS: { title: tx('Henüz yeterli satış günü yok'), text: tx('Öneri için haftanın aynı gününden en az üç satışlı gün gerekir.') },
  NO_SHIFTS: { title: tx('Geçmişte vardiya planı yok'), text: tx('Bir kişinin saatte ne kadar iş taşıdığı, satış olan saatlerdeki plandan hesaplanır. Birkaç hafta plan yazınca öneri çıkar.') },
};

const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:00`;
const daysText = (days: number[]) => (days.length === 7 ? translate('Her gün') : days.map((d) => translate(WEEKDAYS[d - 1])).join(', '));
const keyOf = (s: StaffingSuggestion) => `${s.weekdays.join('')}-${s.startMinute}-${s.endMinute}-${s.minPeople}`;

export function StaffingSuggestDialog({ branchId, onClose }: { branchId: string; onClose(): void }) {
  const q = useStaffingSuggestions(branchId);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [edited, setEdited] = useState<Record<string, string>>({});
  const save = useAccountMutation((api, body: object) => api.post('/planning/staffing-rules/bulk', body), PLANNING_KEYS);
  const items = q.data?.items ?? [];
  const chosen = items.filter((s) => !off.has(keyOf(s)));
  const peopleOf = (s: StaffingSuggestion) => Number(edited[keyOf(s)] ?? s.minPeople);
  const bad = (s: StaffingSuggestion) => !Number.isInteger(peopleOf(s)) || peopleOf(s) < 1 || peopleOf(s) > 500;
  const submit = () =>
    save.mutate(
      {
        branchId,
        items: chosen.flatMap((s) =>
          (s.weekdays.length === 7 ? [null] : s.weekdays).map((weekday) => ({ weekday, startMinute: s.startMinute, endMinute: s.endMinute, minPeople: peopleOf(s) })),
        ),
      },
      { onSuccess: onClose },
    );
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{translate('Satışa göre kadro önerisi')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={q.error ?? save.error} />
        {q.isPending ? (
          <Loading />
        ) : !q.data ? null : !items.length ? (
          <EmptyState title={translate(EMPTY[q.data.status].title)} text={translate(EMPTY[q.data.status].text)} />
        ) : (
          <>
            <Typography variant="body2" color="text.secondary">
              {translate('Son {n} haftada bir kişi saatte ortalama {tutar} ciroya yetişmiş. Yoğun saatler buna bölündü; sayıları değiştirebilirsiniz.', { n: q.data.weeks, tutar: fmtMoneyWhole(q.data.perPersonHour ?? 0, q.data.currency) })}
            </Typography>
            <Box component="ul" aria-label={translate('Önerilen kurallar')} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
              {items.map((s) => {
                const key = keyOf(s);
                const name = `${daysText(s.weekdays)} ${clock(s.startMinute)}–${clock(s.endMinute)}`;
                return (
                  <Stack key={key} component="li" direction="row" spacing={1} alignItems="center" sx={{ py: 1, borderBottom: 1, borderColor: 'divider' }}>
                    <Checkbox
                      checked={!off.has(key)}
                      onChange={() => setOff((prev) => { const next = new Set(prev); if (!next.delete(key)) next.add(key); return next; })}
                      sx={{ width: 44, height: 44, marginInlineStart: -1.25 }}
                      slotProps={{ input: { 'aria-label': name } }}
                    />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" fontWeight={600}>
                        {daysText(s.weekdays)}
                      </Typography>
                      <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {clock(s.startMinute)}–{clock(s.endMinute)}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {translate('saatte ortalama {tutar}, planda ortalama {n} kişi', { tutar: fmtMoneyWhole(s.hourlyNet, q.data.currency), n: fmtNumber(s.plannedPeople, 1) })}
                      </Typography>
                    </Box>
                    <TextField
                      label={translate('En az')}
                      value={edited[key] ?? String(s.minPeople)}
                      onChange={(e) => setEdited((prev) => ({ ...prev, [key]: e.target.value.trim() }))}
                      disabled={off.has(key)}
                      error={!off.has(key) && bad(s)}
                      sx={{ width: 80, flexShrink: 0 }}
                      slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-label': translate('{aralik} en az kişi', { aralik: name }) } }}
                    />
                  </Stack>
                );
              })}
            </Box>
            <Alert severity="info" sx={{ mt: 2 }}>
              {translate('Görev ayrımı, hazırlık ve kapanış işi hesapta yoktur. Kurallar yalnız uyarır, vardiya yazmayı durdurmaz.')}
            </Alert>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{items.length ? translate('Vazgeç') : translate('Kapat')}</Button>
        {items.length > 0 && (
          <Button variant="contained" onClick={submit} disabled={!chosen.length || chosen.some(bad) || save.isPending}>
            {translate('Seçilenleri ekle ({n})', { n: chosen.length })}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
