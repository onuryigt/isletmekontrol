import { useLanguage } from './terminalLanguage';
/**
 * POS-4: masa taşıma, birleştirme ve ürün taşıma için hedef seçimi (masa
 * planının güncel özetinden: boş/dolu masalar, masasız açık adisyonlar) ve
 * işlemden önce onay özeti (nereden → nereye, ürün sayısı, tutar, kişi).
 */
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import MergeTypeOutlinedIcon from '@mui/icons-material/MergeTypeOutlined';
import { Alert, Box, Button, ButtonBase, Checkbox, CircularProgress, Dialog, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { type KeyboardEvent, useId, useMemo, useState } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtMoney } from '../../lib/format';
import { useItemCurrency } from './itemCurrency';
import type { Ticket } from '../../lib/pos';
import { type FloorArea, type FloorTable, type FloorTicket, type FloorView, lockedByOther, matchTable, TABLE_STATE_LABEL } from '../../lib/posFloor';
import { conflictTickets, errorCode, lineShare, opsErrorText } from '../../lib/posTicketOps';
import { RegisterTextField } from './RegisterTextField';
import { qtyText } from './ticketModel';
import { Kbd, QtyStepper, useFocusRing } from './ui';

export type MoveMode = 'MOVE_TABLE' | 'MERGE' | 'MOVE_LINES';

export interface MoveTarget {
  table: FloorTable | null;
  area: FloorArea | null;
  /** Hedef adisyon (birleştirme; ürün taşımada dolu masa). null: masa boş (yeni adisyon) ya da masa taşıma. */
  ticket: Pick<FloorTicket, 'id' | 'number' | 'total'> & Partial<Pick<FloorTicket, 'itemCount' | 'guestCount' | 'customerName'>> | null;
}

const MODE_TITLE: Record<MoveMode, string> = {
  MOVE_TABLE: 'Hangi masaya taşınsın?',
  MERGE: 'Hangi adisyonla birleştirilsin?',
  MOVE_LINES: 'Ürünler nereye taşınsın?',
};

/**
 * Izgarada ok tuşlarıyla gezinme (masa kartları arasında): sağ/sol bir,
 * yukarı/aşağı bir satır (aynı satırdaki kart sayısı kadar).
 */
export function gridArrows(e: KeyboardEvent<HTMLElement>) {
  if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-grid-item]:not([disabled])')];
  const i = items.indexOf(document.activeElement as HTMLElement);
  if (i < 0 || !items.length) return;
  const top = items[0].offsetTop;
  const cols = Math.max(1, items.filter((x) => x.offsetTop === top).length);
  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? cols : e.key === 'ArrowUp' ? -cols : 0;
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : Math.min(items.length - 1, Math.max(0, i + step));
  e.preventDefault();
  items[next]?.focus();
}

/** Hedef seçimi. */
export function TablePickerDialog({
  offlineMulti,
  mode,
  floor,
  loading,
  error,
  current,
  membershipId,
  now,
  onRetry,
  onPick,
  onClose,
  startTable,
}: {
  mode: MoveMode;
  floor: FloorView | null;
  loading: boolean;
  error: unknown;
  current: Ticket;
  membershipId: string;
  now: number;
  onRetry(): void;
  onPick(t: MoveTarget): void;
  onClose(): void;
  /** POS-4b: sürükle-bırakta birden çok adisyonlu masa: doğrudan adisyon seçimiyle aç. */
  offlineMulti?: boolean;
  startTable?: { table: FloorTable; area: FloorArea } | null;
}) {
  const currency = useItemCurrency();
  const ds = useDs();
  const ring = useFocusRing();
  const titleId = useId();
  const { t: tr } = useLanguage();
  const [emptyOnly, setEmptyOnly] = useState(false);
  const [q, setQ] = useState('');
  const [multi, setMulti] = useState<{ table: FloorTable; area: FloorArea; tickets: FloorTicket[] } | null>(() =>
    startTable ? { ...startTable, tickets: startTable.table.tickets.filter((x) => x.id !== current.id && !x.hidden) } : null,
  );

  const candidates = (t: FloorTable) => t.tickets.filter((x) => x.id !== current.id && !x.hidden);
  const areas = useMemo(
    () => (floor?.areas ?? []).map((a) => ({ area: a, tables: a.tables.filter((t) => (!emptyOnly || !t.tickets.length) && (!q.trim() || matchTable(t, a, q))) })).filter((a) => a.tables.length),
    [floor, q, emptyOnly],
  );
  const quick = (floor?.quickTickets ?? []).filter((t) => !t.hidden && !emptyOnly && t.id !== current.id);

  const pickTable = (table: FloorTable, area: FloorArea) => {
    const others = candidates(table);
    if (mode === 'MOVE_TABLE') return onPick({ table, area, ticket: null });
    if (mode === 'MOVE_LINES' && !others.length) return onPick({ table, area, ticket: null });
    if (others.length === 1) return onPick({ table, area, ticket: others[0] });
    setMulti({ table, area, tickets: others });
  };

  const disabledWhy = (t: FloorTable): string | null => {
    const others = candidates(t);
    if (t.tickets.some(x => x.hidden) && (mode === 'MOVE_TABLE' || !others.length)) return tr('Tutar gizli', 'Amount hidden');
    if (mode === 'MOVE_TABLE' && t.id === current.tableId) return 'Bu masa';
    if (mode === 'MOVE_TABLE' && offlineMulti !== undefined && t.tickets.length &&
        (!offlineMulti || t.tickets.some(x => x.paymentConflict))) return 'Dolu';
    if (mode === 'MERGE' && !others.length) return t.tickets.length ? 'Bu adisyon' : 'Boş';
    if (mode === 'MOVE_LINES' && t.id === current.tableId && !others.length) return 'Bu masa';
    if (mode !== 'MOVE_TABLE' && others.length === 1 && lockedByOther(others[0].lock, membershipId, now)) return `${others[0].lock!.name ?? 'Başkası'} düzenliyor`;
    return null;
  };

  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth maxWidth="md">
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0.5 }}>
        {multi ? `${multi.table.name}: adisyon seçin` : MODE_TITLE[mode]}
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {current.tableName ? `${current.tableName} · ` : ''}#{current.number} · {fmtMoney(current.total, currency)}
          {offlineMulti !== undefined ? (offlineMulti ? ' · adisyonlar ayrı kalır' : ' · boş masa seçin') : mode === 'MOVE_TABLE' ? ' · dolu masa seçilirse birleştirme önerilir' : mode === 'MOVE_LINES' ? ' · boş masaya taşınırsa yeni adisyon açılır' : ''}
        </Typography>
        {multi ? (
          <Box component="ul" aria-label="Masadaki adisyonlar" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1 }}>
            {multi.tickets.map((t, i) => {
              const other = lockedByOther(t.lock, membershipId, now);
              return (
                <li key={t.id}>
                  <ButtonBase
                    autoFocus={i === 0}
                    disabled={other}
                    onClick={() => onPick({ table: multi.table, area: multi.area, ticket: t })}
                    aria-label={`Adisyon #${t.number}${t.customerName ? `, ${t.customerName}` : ''}, ${fmtMoney(t.total, currency)}${other ? `, ${t.lock!.name} düzenliyor` : ''}`}
                    sx={{ width: '100%', display: 'flex', justifyContent: 'space-between', p: 1.5, minHeight: 56, borderRadius: '10px', border: `1px solid ${ds.line2}`, opacity: other ? 0.5 : 1, ...ring }}
                  >
                    <Typography fontWeight={700}>
                      #{t.number}
                      {t.customerName ? ` · ${t.customerName}` : ''}
                    </Typography>
                    <Typography fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {fmtMoney(t.total, currency)}
                    </Typography>
                  </ButtonBase>
                </li>
              );
            })}
            {mode === 'MOVE_LINES' && (
              <li>
                <Typography variant="caption" color="text.secondary">
                  Ürünler seçtiğiniz adisyona eklenir.
                </Typography>
              </li>
            )}
          </Box>
        ) : (
          <>
            <Stack direction="row" spacing={1} sx={{ mb: 1.5 }}>
              <RegisterTextField label="Masa ara" value={q} onValue={setQ} fullWidth autoComplete="off" />
              {mode !== 'MERGE' && (
                <Button variant={emptyOnly ? 'contained' : 'outlined'} aria-pressed={emptyOnly} onClick={() => setEmptyOnly(!emptyOnly)} sx={{ minWidth: 112 }}>
                  Sadece boşlar
                </Button>
              )}
            </Stack>
            {loading && !floor ? (
              <Box sx={{ display: 'grid', placeItems: 'center', py: 4 }}>
                <CircularProgress aria-label="Masa planı yükleniyor" />
              </Box>
            ) : error && !floor ? (
              <Alert
                severity="error"
                action={
                  <Button color="inherit" size="small" onClick={onRetry}>
                    Yeniden dene
                  </Button>
                }
              >
                {opsErrorText(error)}
              </Alert>
            ) : (
              <Stack spacing={2}>
                {areas.map(({ area, tables }) => (
                  <Box key={area.id} component="section" aria-label={area.name}>
                    <Typography fontWeight={700} sx={{ mb: 1, color: ds.ink2 }}>
                      {area.name}
                    </Typography>
                    <Box onKeyDown={gridArrows} sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 1 }}>
                      {tables.map((t) => {
                        const why = disabledWhy(t);
                        const busy = t.tickets.length > 0;
                        const hidden = t.tickets.some(x => x.hidden);
                        // Masa taşımada dolu masa = birleştirme önerisi: ayrı ton ve simge (seçili gibi görünmesin).
                        const mergeHint = offlineMulti === undefined && busy && mode === 'MOVE_TABLE' && !why;
                        const total = t.tickets.reduce((a, x) => a + x.total, 0);
                        const guests = t.tickets.reduce((a, x) => a + (x.guestCount ?? 0), 0);
                        const locked = t.tickets.some((x) => x.id !== current.id && lockedByOther(x.lock, membershipId, now));
                        return (
                          <ButtonBase
                            key={t.id}
                            data-grid-item
                            disabled={!!why}
                            onClick={() => pickTable(t, area)}
                            aria-label={`${t.name}, ${TABLE_STATE_LABEL[t.state]}${busy && !hidden ? `, ${fmtMoney(total, currency)}` : ''}${guests ? `, ${guests} kişi` : ''}${mergeHint ? ', birleştirme önerilir' : ''}${why ? ` (${why})` : ''}`}
                            sx={{
                              display: 'block',
                              textAlign: 'left',
                              p: 1.25,
                              minHeight: 72,
                              borderRadius: '12px',
                              border: `2px ${busy ? 'dashed' : 'solid'} ${busy ? ds.ink3 : ds.line2}`,
                              bgcolor: busy ? ds.surface2 : ds.surface,
                              opacity: why ? 0.45 : 1,
                              '&:hover': { borderColor: ds.accent },
                              ...ring,
                            }}
                          >
                            <Stack direction="row" alignItems="center" spacing={0.5}>
                              <Typography fontWeight={700} noWrap sx={{ flex: 1 }}>
                                {t.name}
                              </Typography>
                              {offlineMulti === undefined && busy && !why && <MergeTypeOutlinedIcon sx={{ fontSize: 16, color: ds.ink2 }} aria-hidden />}
                              {locked && <LockOutlinedIcon sx={{ fontSize: 15, color: ds.warn }} aria-hidden />}
                            </Stack>
                            <Typography variant="caption" sx={{ display: 'block', color: ds.ink3 }}>
                              {why ?? (mergeHint ? 'Dolu · birleştirilir' : TABLE_STATE_LABEL[t.state])}
                            </Typography>
                            {busy && !hidden && (
                              <Typography variant="body2" fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                                {fmtMoney(total, currency)}
                                {guests ? ` · ${guests} kişi` : ''}
                              </Typography>
                            )}
                          </ButtonBase>
                        );
                      })}
                    </Box>
                  </Box>
                ))}
                {mode !== 'MOVE_TABLE' && quick.length > 0 && !q.trim() && (
                  <Box component="section" aria-label="Masasız adisyonlar">
                    <Typography fontWeight={700} sx={{ mb: 1, color: ds.ink2 }}>
                      Masasız adisyonlar
                    </Typography>
                    <Box onKeyDown={gridArrows} sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 1 }}>
                      {quick.map((t) => {
                        const other = lockedByOther(t.lock, membershipId, now);
                        return (
                          <ButtonBase
                            key={t.id}
                            data-grid-item
                            disabled={other}
                            onClick={() => onPick({ table: null, area: null, ticket: t })}
                            aria-label={`Adisyon #${t.number}, ${fmtMoney(t.total, currency)}${other ? `, ${t.lock!.name} düzenliyor` : ''}`}
                            sx={{ display: 'block', textAlign: 'left', p: 1.25, minHeight: 60, borderRadius: '12px', border: `1px solid ${ds.line2}`, opacity: other ? 0.45 : 1, ...ring }}
                          >
                            <Typography fontWeight={700}>#{t.number}</Typography>
                            <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                              {fmtMoney(t.total, currency)}
                            </Typography>
                          </ButtonBase>
                        );
                      })}
                    </Box>
                  </Box>
                )}
                {!areas.length && (
                  <Typography color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>
                    {q.trim() ? `"${q.trim()}" ile eşleşen masa yok.` : emptyOnly ? 'Boş masa yok.' : 'Masa planında masa yok.'}
                  </Typography>
                )}
              </Stack>
            )}
          </>
        )}
        <Stack direction="row" justifyContent="flex-end" spacing={1} sx={{ mt: 2 }}>
          {multi && (
            <Button onClick={() => setMulti(null)} sx={{ minHeight: 48 }}>
              Geri
            </Button>
          )}
          <Button onClick={onClose} sx={{ minHeight: 48 }} aria-keyshortcuts="Escape">
            Vazgeç <Kbd sx={{ ml: 1 }}>Esc</Kbd>
          </Button>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

export interface LinePick {
  lineId: string;
  quantity: number;
}

const placeOf = (t: { tableName?: string | null; tableId?: string | null }) => t.tableName ?? (t.tableId ? 'Masa' : 'Masasız');

/** İşlemden önce özet ve onay. */
export function MoveConfirmDialog({
  offlineMove,
  mode,
  source,
  target,
  initialLines,
  undoMinutes,
  hint,
  blocked,
  onSubmit,
  onMergeInstead,
  onBack,
  onClose,
}: {
  mode: MoveMode;
  source: Ticket;
  target: MoveTarget;
  /** Ürün taşımada başlangıç seçimi. */
  initialLines?: LinePick[];
  offlineMove?: boolean;
  undoMinutes: number;
  hint?: string | null;
  blocked?: string | null;
  /** Hata fırlatırsa pencere gösterir. `targetTicketId`: hedef masada adisyon seçildi. */
  onSubmit(lines: { lineId: string; quantity?: number }[] | null, targetTicketId?: string): Promise<void>;
  /** Masa taşımada hedef dolu: o adisyonla birleştir. */
  onMergeInstead?(ticket: { id: string; number: number; total?: number }): void;
  onBack(): void;
  onClose(): void;
}) {
  const currency = useItemCurrency();
  const ds = useDs();
  const titleId = useId();
  const [picks, setPicks] = useState<Record<string, number>>(() => Object.fromEntries((initialLines ?? []).map((l) => [l.lineId, l.quantity])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [occupied, setOccupied] = useState<{ id: string; number: number; total?: number }[]>([]);
  const [ambiguous, setAmbiguous] = useState<{ id: string; number: number; total?: number; customerName?: string | null }[]>([]);

  const lines = source.lines.filter((l) => !(l as { pending?: boolean }).pending);
  const chosen: LinePick[] = Object.entries(picks)
    .filter(([, q]) => q > 0)
    .map(([lineId, quantity]) => ({ lineId, quantity }));
  const movedTotal = chosen.reduce((a, p) => {
    const l = lines.find((x) => x.id === p.lineId);
    return a + (l ? lineShare({ ...l, displayTotal: l.netTotal ?? l.displayTotal }, p.quantity) : 0);
  }, 0);
  const itemCount = source.lines.reduce((a, l) => a + l.quantity, 0);
  const pieces = (qty: number, n: number) => `${qtyText(qty)} adet · ${n} kalem`;
  const chosenQty = chosen.reduce((a, p) => a + p.quantity, 0);
  const to = target.table ? `${target.area ? `${target.area.name} · ` : ''}${target.table.name}` : 'Masasız';
  const toTicket = target.ticket ? `#${target.ticket.number}` : mode === 'MOVE_LINES' ? 'yeni adisyon' : '';

  const submit = async (targetTicketId?: string) => {
    if (busy || blocked) return;
    if (mode === 'MOVE_LINES' && !chosen.length) return setError('Taşınacak ürünü seçin.');
    setBusy(true);
    setError(null);
    try {
      await onSubmit(
        mode === 'MOVE_LINES'
          ? chosen.map((p) => {
              const l = lines.find((x) => x.id === p.lineId);
              return l && p.quantity >= l.quantity ? { lineId: p.lineId } : p;
            })
          : null,
        targetTicketId,
      );
    } catch (err) {
      const code = errorCode(err);
      if (code === 'TABLE_OCCUPIED') setOccupied(conflictTickets(err));
      if (code === 'POS_TARGET_AMBIGUOUS') setAmbiguous(conflictTickets(err));
      setError(opsErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  const title = mode === 'MERGE' ? 'Birleştirme' : mode === 'MOVE_TABLE' ? (source.tableId ? 'Masa taşıma' : 'Masaya aktarma') : 'Ürün taşıma';
  const action = mode === 'MERGE' ? 'Birleştir' : 'Taşı';
  const mergedTotal = mode === 'MERGE' && target.ticket ? target.ticket.total + source.total : null;
  const mergedGuests = mode === 'MERGE' ? (source.guestCount ?? 0) + (target.ticket?.guestCount ?? 0) : 0;

  return (
    <Dialog open onClose={busy ? undefined : onClose} aria-labelledby={titleId} fullWidth maxWidth="sm">
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700 }}>
        {title}
      </DialogTitle>
      <DialogContent>
        <Box aria-label="Özet" sx={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', gap: 1, p: 1.5, borderRadius: '12px', bgcolor: ds.surface2, border: `1px solid ${ds.line}`, mb: 2 }}>
          <Box>
            <Typography variant="caption" color="text.secondary">
              Nereden
            </Typography>
            <Typography fontWeight={700}>
              {placeOf(source)} · #{source.number}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
              {pieces(itemCount, source.lines.length)} · {fmtMoney(source.total, currency)}
              {source.guestCount ? ` · ${source.guestCount} kişi` : ''}
            </Typography>
          </Box>
          <ArrowForwardIcon sx={{ color: ds.accent }} />
          <Box>
            <Typography variant="caption" color="text.secondary">
              Nereye
            </Typography>
            <Typography fontWeight={700}>
              {to}
              {toTicket ? ` · ${toTicket}` : ''}
            </Typography>
            {target.ticket && (
              <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {target.ticket.itemCount !== undefined ? `${qtyText(target.ticket.itemCount)} adet · ` : ''}
                {fmtMoney(target.ticket.total, currency)}
                {target.ticket.guestCount ? ` · ${target.ticket.guestCount} kişi` : ''}
              </Typography>
            )}
          </Box>
        </Box>

        {mode === 'MERGE' && mergedTotal !== null && (
          <Typography sx={{ mb: 1.5 }} data-testid="merge-summary">
            Birleşince {to}: <b>{fmtMoney(mergedTotal, currency)}</b>
            {mergedGuests ? `, ${mergedGuests} kişi` : ''}. Bu adisyon kapanır; {undoMinutes} dakika içinde geri alınabilir.
          </Typography>
        )}
        {mode === 'MOVE_TABLE' && (
          <Typography sx={{ mb: 1.5 }}>
            Adisyon bütün ürünleri, kişi sayısı ve garsonuyla {to} masasına geçer.{' '}
            {offlineMove ? 'Bağlantı gelince taşıma doğrulanır. Adisyonlar birleştirilmez.' : 'Hemen ardından geri alınabilir.'}
          </Typography>
        )}

        {mode === 'MOVE_LINES' && (
          <Box component="ul" aria-label="Taşınacak ürünler" sx={{ listStyle: 'none', m: 0, p: 0, mb: 1.5, maxHeight: '40dvh', overflow: 'auto', border: `1px solid ${ds.line}`, borderRadius: '10px' }}>
            {lines.map((l) => {
              const q = picks[l.id] ?? 0;
              const on = q > 0;
              const whole = Number.isInteger(l.quantity) && l.quantity > 1;
              return (
                <Box component="li" key={l.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1, py: 0.5, borderBottom: `1px solid ${ds.line}`, '&:last-child': { borderBottom: 0 } }}>
                  <Checkbox checked={on} onChange={(e) => setPicks((p) => ({ ...p, [l.id]: e.target.checked ? l.quantity : 0 }))} slotProps={{ input: { 'aria-label': `${l.name} taşınsın` } }} sx={{ width: 44, height: 44 }} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography fontWeight={600} noWrap>
                      {l.name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {qtyText(l.quantity)} adet · {fmtMoney(l.netTotal ?? l.displayTotal, currency)}
                    </Typography>
                  </Box>
                  {/* Çok adetli kalemde adet seçici hep görünür (0 = taşınmaz). */}
                  {whole && <QtyStepper label={`${l.name} taşınacak adet`} value={q} min={0} max={l.quantity} onChange={(n) => setPicks((p) => ({ ...p, [l.id]: n }))} size={44} />}
                </Box>
              );
            })}
          </Box>
        )}
        {mode === 'MOVE_LINES' && (
          <Typography sx={{ mb: 1.5, fontVariantNumeric: 'tabular-nums' }}>
            Taşınacak: <b>{chosen.length ? pieces(chosenQty, chosen.length) : 'seçilmedi'}</b>
            {chosen.length ? ` · ${fmtMoney(movedTotal, currency)}` : ''}
            {chosen.length && chosen.every((p) => lines.find((l) => l.id === p.lineId)?.quantity === p.quantity) && chosen.length === lines.length ? ' · bu adisyon boşalır ve hedefe karışır' : ''}
          </Typography>
        )}

        {hint && (
          <Alert severity="info" icon={<LockOutlinedIcon fontSize="small" />} sx={{ mb: 1.5, py: 0 }}>
            {hint}
          </Alert>
        )}
        {blocked && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            {blocked}
          </Alert>
        )}
        {error && (
          <Alert severity={occupied.length || ambiguous.length ? 'warning' : 'error'} role="alert" sx={{ mb: 1.5 }}>
            {error}
          </Alert>
        )}
        {occupied.length > 0 && onMergeInstead && (
          <Stack spacing={1} sx={{ mb: 1.5 }}>
            {occupied.map((t) => (
              <Button key={t.id} variant="contained" color="warning" onClick={() => onMergeInstead(t)} sx={{ minHeight: 48 }}>
                #{t.number} ile birleştir{typeof t.total === 'number' ? ` (${fmtMoney(t.total, currency)})` : ''}
              </Button>
            ))}
          </Stack>
        )}
        {ambiguous.length > 0 && (
          <Stack spacing={1} sx={{ mb: 1.5 }} role="group" aria-label="Hedef adisyon">
            {ambiguous.map((t) => (
              <Button key={t.id} variant="outlined" disabled={busy} onClick={() => void submit(t.id)} sx={{ minHeight: 48, justifyContent: 'space-between' }}>
                <span>
                  #{t.number}
                  {t.customerName ? ` · ${t.customerName}` : ''}
                </span>
                {typeof t.total === 'number' && <span>{fmtMoney(t.total, currency)}</span>}
              </Button>
            ))}
          </Stack>
        )}
        <Stack direction="row" spacing={1}>
          <Button onClick={onBack} disabled={busy} sx={{ flex: 1, minHeight: 52 }}>
            Geri
          </Button>
          <Button variant="contained" onClick={() => void submit()} disabled={busy || !!blocked || (mode === 'MOVE_LINES' && !chosen.length) || occupied.length > 0 || ambiguous.length > 0} sx={{ flex: 2, minHeight: 52, fontSize: 16, fontWeight: 700 }} autoFocus>
            {busy ? <CircularProgress size={22} color="inherit" aria-label="Gönderiliyor" /> : action}
          </Button>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
