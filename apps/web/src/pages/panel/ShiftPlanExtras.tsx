/**
 * Vardiya planı ekleri (41. aşama): hücreye klavyeyle saat yazma, bir vardiyayı
 * haftanın öbür günlerine kopyalama ve haftalık/aylık vardiya listesini indirme.
 * Ayrı dosyada durur ki plan sayfasındaki değişiklik küçük kalsın.
 */
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import SendIcon from '@mui/icons-material/SendOutlined';
import {
  Alert,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  InputBase,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { type KeyboardEvent, useState } from 'react';

import { ApiError } from '../../api/client';
import type { Shift } from '../../api/types';
import { ErrorAlert } from '../../components/common';
import { dsOf } from '../../design/ds';
import { availabilityConflict } from '../../lib/availability';
import { saveBlob } from '../../lib/download';
import { addDays, dayKey, fmtDay, fmtLongDay, shiftTimes, timeOf } from '../../lib/format';
import { shiftListPath, useQuickShifts, useStaffingGaps, useStations } from '../../lib/phase41';
import { useAccountMutation } from '../../lib/queries';
import { linkLost, notSentText } from '../../lib/safePost';
import { can } from '../../lib/permissions';
import { useAccess, useSession } from '../../lib/session';
import { ShiftListSendDialog } from './ShiftListSendDialog';
import { shiftBlockConflict, shiftWarningConflict } from '../../lib/shiftIssues';
import { t as translate, dateFormat } from '../../i18n';

const pad = (n: number) => String(n).padStart(2, '0');

function clock(text: string): string | null {
  const m = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(text) ?? /^(\d{2})(\d{2})$/.exec(text);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return null;
  return `${pad(h === 24 ? 0 : h)}:${pad(min)}`;
}

/**
 * Hücreye yazılan saat aralığını çözer: "9-17", "09:00-17:30", "9.30 18", "0900-1730".
 * Bitiş başlangıçtan önceyse vardiya ertesi güne sarkar (sunucu kuralıyla aynı).
 */
export function parseQuickHours(text: string): { start: string; end: string } | null {
  const parts = text
    .trim()
    .split(/\s*[-–—]\s*|\s+/)
    .filter(Boolean);
  if (parts.length !== 2) return null;
  const start = clock(parts[0]);
  const end = clock(parts[1]);
  return start && end && start !== end ? { start, end } : null;
}

/** Hücrede klavyeyle saat yazma kutusu: Enter kaydeder, Esc temizler, yukarı/aşağı ok satır değiştirir. */
export function QuickHoursInput(props: {
  label: string;
  branchId: string;
  membershipId: string;
  day: string;
  row: number;
  col: number;
  /** Sunucu uyarı ya da engelle geri çevirdiğinde ayrıntılı pencere aynı saatlerle açılır. */
  onNeedsDialog(start: string, end: string): void;
}) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const save = useAccountMutation((api, body: object) => api.post<Shift>('/shifts', body), ['shifts', 'attendance-me']);

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      setText('');
      setProblem(null);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const next = document.querySelector<HTMLInputElement>(`input[data-quick-row="${props.row + (e.key === 'ArrowDown' ? 1 : -1)}"][data-quick-col="${props.col}"]`);
      if (next) {
        e.preventDefault();
        next.focus();
      }
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!text.trim() || save.isPending) return;
    const hours = parseQuickHours(text);
    if (!hours) {
      setProblem(translate('Saat aralığı okunamadı. Örnek: 09-17 ya da 09:30-18:00.'));
      return;
    }
    const { startsAt, endsAt } = shiftTimes(props.day, hours.start, hours.end);
    save.mutate(
      { branchId: props.branchId, membershipId: props.membershipId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
      {
        onSuccess: () => {
          setText('');
          setProblem(null);
        },
        onError: (err) => {
          if (availabilityConflict(err) || shiftWarningConflict(err) || shiftBlockConflict(err)) {
            setText('');
            setProblem(null);
            props.onNeedsDialog(hours.start, hours.end);
          } else {
            setProblem(err instanceof ApiError ? err.message : 'Vardiya kaydedilemedi.');
          }
        },
      },
    );
  }

  return (
    <Tooltip title={problem ?? ''} open={!!problem} arrow>
      <InputBase
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setProblem(null);
        }}
        onKeyDown={onKeyDown}
        placeholder="09-17"
        disabled={save.isPending}
        slotProps={{ input: { 'aria-label': props.label, 'aria-invalid': !!problem, 'data-quick-row': props.row, 'data-quick-col': props.col, inputMode: 'numeric', autoComplete: 'off' } as object }}
        sx={(t) => ({
          width: 96,
          px: 0.75,
          fontSize: 12.5,
          fontVariantNumeric: 'tabular-nums',
          borderRadius: 1.5,
          border: `1px dashed ${problem ? dsOf(t).crit : dsOf(t).line2}`,
          '&.Mui-focused': { borderStyle: 'solid', borderColor: dsOf(t).accent },
          '@media print': { display: 'none' },
        })}
      />
    </Tooltip>
  );
}

type CopyResult = { day: string; ok: boolean; message: string };

/** Bir vardiyayı aynı haftanın seçilen günlerine aynı saatlerle kopyalar; her günün sonucu ayrı yazılır. */
export function CopyShiftToWeekDialog(props: { shift: Shift; branchId: string; weekDays: Date[]; personShifts: Shift[]; onClose(): void }) {
  const { shift } = props;
  const start = timeOf(shift.startsAt);
  const end = timeOf(shift.endsAt);
  const sourceDay = dayKey(new Date(shift.startsAt));
  const busy = new Set(props.personShifts.map((s) => dayKey(new Date(s.startsAt))));
  const options = props.weekDays.map((d) => dayKey(d)).filter((d) => d !== sourceDay);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(options.filter((d) => !busy.has(d))));
  const [allowWarnings, setAllowWarnings] = useState(false);
  const [results, setResults] = useState<CopyResult[] | null>(null);

  const copy = useAccountMutation(
    async (api, days: string[]) => {
      const out: CopyResult[] = [];
      for (const [i, day] of days.entries()) {
        const t = shiftTimes(day, start, end);
        try {
          await api.post<Shift>('/shifts', {
            branchId: props.branchId,
            membershipId: shift.membershipId,
            startsAt: t.startsAt.toISOString(),
            endsAt: t.endsAt.toISOString(),
            note: shift.note ?? undefined,
            ...(allowWarnings ? { allowWarnings: true } : {}),
          });
          out.push({ day, ok: true, message: translate('Eklendi') });
        } catch (err) {
          const issues = shiftBlockConflict(err) ?? shiftWarningConflict(err);
          const message = issues?.map((i) => i.message).join(' ') ?? availabilityConflict(err) ?? (err instanceof ApiError ? err.message : 'Eklenemedi.');
          out.push({ day, ok: false, message });
          if (linkLost(err)) {
            out.push(...days.slice(i + 1).map((d) => ({ day: d, ok: false, message: notSentText() })));
            break;
          }
        }
      }
      return out;
    },
    ['shifts', 'attendance-me'],
  );
  const toggle = (day: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (!next.delete(day)) next.add(day);
      return next;
    });
  const days = options.filter((d) => picked.has(d));
  const added = results?.filter((r) => r.ok).length ?? 0;

  return (
    <Dialog open onClose={copy.isPending ? undefined : props.onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{translate('Vardiyayı haftaya kopyala')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={copy.error} />
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {translate('{kisi} için {baslangic}–{bitis} vardiyası, seçtiğiniz günlere aynı saatlerle eklenir.', { kisi: shift.personName ?? '', baslangic: start, bitis: end })}
        </Typography>
        {results ? (
          <Stack spacing={1} sx={{ mt: 1 }}>
            <Alert severity={added === results.length ? 'success' : added ? 'warning' : 'error'}>
              {translate('{toplam} günden {eklenen} tanesine vardiya eklendi.', { toplam: results.length, eklenen: added })}
            </Alert>
            {results.map((r) => (
              <Typography key={r.day} variant="body2" color={r.ok ? 'text.primary' : 'error'}>
                <strong>{fmtLongDay(`${r.day}T12:00:00`)}:</strong> {r.message}
              </Typography>
            ))}
          </Stack>
        ) : (
          <Stack>
            {options.map((d) => (
              <FormControlLabel
                key={d}
                control={<Checkbox checked={picked.has(d)} onChange={() => toggle(d)} />}
                label={
                  <>
                    {fmtLongDay(`${d}T12:00:00`)}
                    {busy.has(d) && (
                      <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                        {translate('Bu gün vardiyası var')}
                      </Typography>
                    )}
                  </>
                }
              />
            ))}
            <FormControlLabel
              sx={{ mt: 1 }}
              control={<Checkbox checked={allowWarnings} onChange={(e) => setAllowWarnings(e.target.checked)} />}
              label={translate('Uyarı çıkan günlere de ekle (kısa dinlenme, haftalık süre)')}
            />
            <Typography variant="caption" color="text.secondary">
              {translate('Aynı saatte vardiya ya da onaylı izin olan günlere eklenmez; bu günler sonuçta ayrıca yazılır.')}
            </Typography>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={copy.isPending}>{results ? translate('Kapat') : translate('Vazgeç')}</Button>
        {!results && (
          <Button variant="contained" disabled={!days.length || copy.isPending} onClick={() => copy.mutate(days, { onSuccess: setResults })}>
            {days.length ? translate('{n} güne kopyala', { n: days.length }) : translate('Gün seçin')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

const monthFmt = { format: (d: Date | number) => dateFormat({ month: 'long', year: 'numeric' }).format(d) };

/** Haftalık ya da aylık vardiya listesi: Excel olarak iner ya da yazdırma görünümünde açılır (oradan PDF'e alınır). */
export function ShiftListMenu({ week, branchId }: { week: Date; branchId: string }) {
  const { api } = useSession();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // u-personel: listeyi personele gönderme (yalnız vardiya planlayabilen).
  const { data: access } = useAccess();
  const canSend = can(access, 'SHIFT_MANAGE');
  const [sending, setSending] = useState<{ from: string; to: string; label: string } | null>(null);
  const monthStart = new Date(week.getFullYear(), week.getMonth(), 1);
  const ranges = {
    week: { from: dayKey(week), to: dayKey(addDays(week, 6)), label: translate('Hafta ({baslangic} – {bitis})', { baslangic: fmtDay(week), bitis: fmtDay(addDays(week, 6)) }) },
    month: { from: dayKey(monthStart), to: dayKey(new Date(week.getFullYear(), week.getMonth() + 1, 0)), label: translate('Ay ({format})', { format: monthFmt.format(monthStart) }) },
  };

  async function download(r: { from: string; to: string }, format: 'xlsx' | 'pdf' = 'xlsx') {
    setAnchor(null);
    setError(null);
    setBusy(true);
    try {
      // PDF sunucuda üretilir: haftalara bölünmüş tablo, günlük kişi/saat toplamı, imza kutuları (kapanış turu).
      const path = format === 'pdf' ? shiftListPath({ from: r.from, to: r.to, branchId }, 'pdf', { signatures: true }) : shiftListPath({ from: r.from, to: r.to, branchId }, 'xlsx');
      const out = await api.download(path, `vardiya-listesi_${r.from}_${r.to}.${format}`);
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const printHref = (r: { from: string; to: string }) => `/vardiya-listesi/yazdir?bas=${r.from}&bit=${r.to}&sube=${branchId}`;

  return (
    <>
      <Button size="small" startIcon={<DownloadIcon />} disabled={busy} aria-haspopup="menu" onClick={(e) => setAnchor(e.currentTarget)}>
        {translate('Vardiya listesi')}
      </Button>
      {/* Menü yalnız açılınca kurulur; plan sayfasının ilk çizimine yük olmaz. */}
      {anchor && (
        <Menu anchorEl={anchor} open onClose={() => setAnchor(null)}>
          {(['week', 'month'] as const).map((k) => (
            <MenuItem key={`x-${k}`} onClick={() => download(ranges[k])}>
              <ListItemIcon>
                <DownloadIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText primary={translate('{label}: Excel indir', { label: ranges[k].label })} />
            </MenuItem>
          ))}
          {(['week', 'month'] as const).map((k) => (
            <MenuItem key={`f-${k}`} onClick={() => download(ranges[k], 'pdf')}>
              <ListItemIcon>
                <PictureAsPdfIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText primary={translate('{label}: PDF indir', { label: ranges[k].label })} secondary={translate('İmza kutulu, haftalara bölünmüş')} />
            </MenuItem>
          ))}
          {(['week', 'month'] as const).map((k) => (
            <MenuItem key={`p-${k}`} component="a" href={printHref(ranges[k])} target="_blank" rel="noopener" onClick={() => setAnchor(null)}>
              <ListItemIcon>
                <PrintIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText primary={translate('{label}: yazdır ya da PDF', { label: ranges[k].label })} />
            </MenuItem>
          ))}
          {canSend &&
            (['week', 'month'] as const).map((k) => (
              <MenuItem
                key={`s-${k}`}
                onClick={() => {
                  setAnchor(null);
                  setSending(ranges[k]);
                }}
              >
                <ListItemIcon>
                  <SendIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText primary={translate('{label}: personele gönder', { label: ranges[k].label })} secondary={translate('Kişiye kendi listesi, PDF ekli e-posta ve bildirim')} />
              </MenuItem>
            ))}
        </Menu>
      )}
      {sending && <ShiftListSendDialog range={sending} branchId={branchId} onClose={() => setSending(null)} />}
      {error != null && <ErrorAlert error={error} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Planlama ayarlarıyla bağlantı (41. aşama, 6): hazır vardiyalar, istasyon, kadro
// ---------------------------------------------------------------------------

/** Hazır vardiyalar: dokunulan saat aralığı (ve varsa istasyonu) forma yazılır. Tanım yoksa hiçbir şey göstermez. */
export function QuickShiftChips({ businessId, onPick }: { businessId?: string; onPick(start: string, end: string, stationId: string | null): void }) {
  const quick = useQuickShifts(businessId);
  if (!quick.data?.length) return null;
  return (
    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" role="group" aria-label={translate('Hazır vardiyalar')}>
      {quick.data.map((q) => (
        <Chip key={q.id} size="small" variant="outlined" label={`${q.name} ${q.start}–${q.end}`} onClick={() => onPick(q.start, q.end, q.stationId)} />
      ))}
    </Stack>
  );
}

/** Vardiyanın istasyonu. İşletmede istasyon tanımlı değilse alan hiç görünmez. */
export function StationField({ businessId, value, onChange }: { businessId?: string; value: string; onChange(id: string): void }) {
  const stations = useStations(businessId);
  const list = stations.data ?? [];
  if (!list.length) return null;
  // Arşive kalkmış istasyon seçiliyse seçim boşa düşmesin.
  const known = list.some((x) => x.id === value);
  return (
    <TextField select label={translate('İstasyon')} value={known ? value : ''} onChange={(e) => onChange(e.target.value)}>
      <MenuItem value="">{translate('İstasyon yok')}</MenuItem>
      {list.map((x) => (
        <MenuItem key={x.id} value={x.id}>
          {x.name}
        </MenuItem>
      ))}
    </TextField>
  );
}

/** Haftanın kadro kurallarına göre eksik ya da fazla kalan saatleri (planın üstünde). */
export function StaffingGapsAlert({ branchId, weekStart, enabled }: { branchId: string; weekStart: string; enabled: boolean }) {
  const gaps = useStaffingGaps(branchId, weekStart, enabled);
  const [open, setOpen] = useState(false);
  const data = gaps.data;
  if (!data || data.branchId !== branchId || data.weekStart !== weekStart || !data.items.length) return null;
  const parts = [data.under ? translate('{under} aralıkta kadro eksik', { under: data.under }) : '', data.over ? translate('{over} aralıkta kadro fazla', { over: data.over }) : ''].filter(Boolean);
  return (
    <Alert
      severity="warning"
      sx={{ mb: 2, '@media print': { display: 'none' } }}
      action={
        <Button color="inherit" size="small" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? translate('Gizle') : translate('Ayrıntı')}
        </Button>
      }
    >
      {translate('Kadro kurallarına göre bu hafta {ozet}.', { ozet: parts.join(', ') })}
      {open && (
        <Stack component="ul" spacing={0.25} sx={{ pl: 2.5, mt: 1, mb: 0 }} aria-label={translate('Kadro uyarıları')}>
          {data.items.map((it) => (
            <Typography component="li" variant="body2" key={`${it.ruleId}-${it.day}-${it.kind}`}>
              {fmtLongDay(new Date(`${it.day}T12:00:00`))}: {it.message}
            </Typography>
          ))}
        </Stack>
      )}
    </Alert>
  );
}
