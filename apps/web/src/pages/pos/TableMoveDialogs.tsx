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

type Say = ReturnType<typeof useLanguage>['t'];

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
  const { t: tr, tableState } = useLanguage();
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
    if (mode === 'MOVE_TABLE' && t.id === current.tableId) return tr('Bu masa', 'This table');
    if (mode === 'MOVE_TABLE' && offlineMulti !== undefined && t.tickets.length &&
        (!offlineMulti || t.tickets.some(x => x.paymentConflict))) return tr('Dolu', 'Occupied');
    if (mode === 'MERGE' && !others.length) return t.tickets.length ? tr('Bu adisyon', 'This ticket') : tr('Boş', 'Empty');
    if (mode === 'MOVE_LINES' && t.id === current.tableId && !others.length) return tr('Bu masa', 'This table');
    if (mode !== 'MOVE_TABLE' && others.length === 1 && lockedByOther(others[0].lock, membershipId, now)) return tr('{name} düzenliyor', '{name} is editing', { name: others[0].lock!.name ?? tr('Başkası', 'Someone else') });
    return null;
  };

  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth maxWidth="md">
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0.5 }}>
        {multi ? tr('{name}: adisyon seçin', '{name}: select a ticket', { name: multi.table.name }) : mode === 'MOVE_TABLE' ? tr('Hangi masaya taşınsın?', 'Move to which table?') : mode === 'MERGE' ? tr('Hangi adisyonla birleştirilsin?', 'Merge with which ticket?') : tr('Ürünler nereye taşınsın?', 'Where should the items go?')}
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {current.tableName ? `${current.tableName} · ` : ''}#{current.number} · {fmtMoney(current.total, currency)}
          {offlineMulti !== undefined ? (offlineMulti ? ` · ${tr('adisyonlar ayrı kalır', 'tickets stay separate')}` : ` · ${tr('boş masa seçin', 'select an empty table')}`) : mode === 'MOVE_TABLE' ? ` · ${tr('dolu masa seçilirse birleştirme önerilir', 'choosing an occupied table suggests merging')}` : mode === 'MOVE_LINES' ? ` · ${tr('boş masaya taşınırsa yeni adisyon açılır', 'moving to an empty table opens a new ticket')}` : ''}
        </Typography>
        {multi ? (
          <Box component="ul" aria-label={tr('Masadaki adisyonlar', 'Tickets on the table')} sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1 }}>
            {multi.tickets.map((t, i) => {
              const other = lockedByOther(t.lock, membershipId, now);
              return (
                <li key={t.id}>
                  <ButtonBase
                    autoFocus={i === 0}
                    disabled={other}
                    onClick={() => onPick({ table: multi.table, area: multi.area, ticket: t })}
                    aria-label={`${tr('Adisyon', 'Ticket')} #${t.number}${t.customerName ? `, ${t.customerName}` : ''}, ${fmtMoney(t.total, currency)}${other ? `, ${tr('{name} düzenliyor', '{name} is editing', { name: t.lock!.name ?? tr('Başkası', 'Someone else') })}` : ''}`}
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
                  {tr('Ürünler seçtiğiniz adisyona eklenir.', 'The items are added to the ticket you choose.')}
                </Typography>
              </li>
            )}
          </Box>
        ) : (
          <>
            <Stack direction="row" spacing={1} sx={{ mb: 1.5 }}>
              <RegisterTextField label={tr('Masa ara', 'Search tables')} value={q} onValue={setQ} fullWidth autoComplete="off" />
              {mode !== 'MERGE' && (
                <Button variant={emptyOnly ? 'contained' : 'outlined'} aria-pressed={emptyOnly} onClick={() => setEmptyOnly(!emptyOnly)} sx={{ minWidth: 112 }}>
                  {tr('Sadece boşlar', 'Empty only')}
                </Button>
              )}
            </Stack>
            {loading && !floor ? (
              <Box sx={{ display: 'grid', placeItems: 'center', py: 4 }}>
                <CircularProgress aria-label={tr('Masa planı yükleniyor', 'Loading the floor plan')} />
              </Box>
            ) : error && !floor ? (
              <Alert
                severity="error"
                action={
                  <Button color="inherit" size="small" onClick={onRetry}>
                    {tr('Yeniden dene', 'Try again')}
                  </Button>
                }
              >
                {opsErrorText(error, tr)}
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
                            aria-label={`${t.name}, ${tableState(t.state, TABLE_STATE_LABEL[t.state])}${busy && !hidden ? `, ${fmtMoney(total, currency)}` : ''}${guests ? `, ${tr('{n} kişi', '{n} guests', { n: guests })}` : ''}${mergeHint ? `, ${tr('birleştirme önerilir', 'merging suggested')}` : ''}${why ? ` (${why})` : ''}`}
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
                              {why ?? (mergeHint ? tr('Dolu · birleştirilir', 'Occupied · will merge') : tableState(t.state, TABLE_STATE_LABEL[t.state]))}
                            </Typography>
                            {busy && !hidden && (
                              <Typography variant="body2" fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                                {fmtMoney(total, currency)}
                                {guests ? ` · ${tr('{n} kişi', '{n} guests', { n: guests })}` : ''}
                              </Typography>
                            )}
                          </ButtonBase>
                        );
                      })}
                    </Box>
                  </Box>
                ))}
                {mode !== 'MOVE_TABLE' && quick.length > 0 && !q.trim() && (
                  <Box component="section" aria-label={tr('Masasız adisyonlar', 'Tickets without a table')}>
                    <Typography fontWeight={700} sx={{ mb: 1, color: ds.ink2 }}>
                      {tr('Masasız adisyonlar', 'Tickets without a table')}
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
                            aria-label={`${tr('Adisyon', 'Ticket')} #${t.number}, ${fmtMoney(t.total, currency)}${other ? `, ${tr('{name} düzenliyor', '{name} is editing', { name: t.lock!.name ?? tr('Başkası', 'Someone else') })}` : ''}`}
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
                    {q.trim() ? tr('"{q}" ile eşleşen masa yok.', 'No table matches "{q}".', { q: q.trim() }) : emptyOnly ? tr('Boş masa yok.', 'No empty tables.') : tr('Masa planında masa yok.', 'There are no tables on the floor plan.')}
                  </Typography>
                )}
              </Stack>
            )}
          </>
        )}
        <Stack direction="row" justifyContent="flex-end" spacing={1} sx={{ mt: 2 }}>
          {multi && (
            <Button onClick={() => setMulti(null)} sx={{ minHeight: 48 }}>
              {tr('Geri', 'Back')}
            </Button>
          )}
          <Button onClick={onClose} sx={{ minHeight: 48 }} aria-keyshortcuts="Escape">
            {tr('Vazgeç', 'Cancel')} <Kbd sx={{ ml: 1 }}>Esc</Kbd>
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

const placeOf = (x: { tableName?: string | null; tableId?: string | null }, tr: Say) => x.tableName ?? (x.tableId ? tr('Masa', 'Table') : tr('Masasız', 'No table'));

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
  const { t: tr } = useLanguage();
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
  const pieces = (qty: number, n: number) => `${tr('{n} adet', '{n} pcs', { n: qtyText(qty) })} · ${tr('{n} kalem', '{n} items', { n })}`;
  const chosenQty = chosen.reduce((a, p) => a + p.quantity, 0);
  const to = target.table ? `${target.area ? `${target.area.name} · ` : ''}${target.table.name}` : tr('Masasız', 'No table');
  const toTicket = target.ticket ? `#${target.ticket.number}` : mode === 'MOVE_LINES' ? tr('yeni adisyon', 'new ticket') : '';

  const submit = async (targetTicketId?: string) => {
    if (busy || blocked) return;
    if (mode === 'MOVE_LINES' && !chosen.length) return setError(tr('Taşınacak ürünü seçin.', 'Select the items to move.'));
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
      setError(opsErrorText(err, tr));
    } finally {
      setBusy(false);
    }
  };

  const title = mode === 'MERGE' ? tr('Birleştirme', 'Merge tickets') : mode === 'MOVE_TABLE' ? (source.tableId ? tr('Masa taşıma', 'Move table') : tr('Masaya aktarma', 'Assign to table')) : tr('Ürün taşıma', 'Move items');
  const action = mode === 'MERGE' ? tr('Birleştir', 'Merge') : tr('Taşı', 'Move');
  const mergedTotal = mode === 'MERGE' && target.ticket ? target.ticket.total + source.total : null;
  const mergedGuests = mode === 'MERGE' ? (source.guestCount ?? 0) + (target.ticket?.guestCount ?? 0) : 0;

  return (
    <Dialog open onClose={busy ? undefined : onClose} aria-labelledby={titleId} fullWidth maxWidth="sm">
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700 }}>
        {title}
      </DialogTitle>
      <DialogContent>
        <Box aria-label={tr('Özet', 'Summary')} sx={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', gap: 1, p: 1.5, borderRadius: '12px', bgcolor: ds.surface2, border: `1px solid ${ds.line}`, mb: 2 }}>
          <Box>
            <Typography variant="caption" color="text.secondary">
              {tr('Nereden', 'Moving from')}
            </Typography>
            <Typography fontWeight={700}>
              {placeOf(source, tr)} · #{source.number}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
              {pieces(itemCount, source.lines.length)} · {fmtMoney(source.total, currency)}
              {source.guestCount ? ` · ${tr('{n} kişi', '{n} guests', { n: source.guestCount })}` : ''}
            </Typography>
          </Box>
          <ArrowForwardIcon sx={{ color: ds.accent }} />
          <Box>
            <Typography variant="caption" color="text.secondary">
              {tr('Nereye', 'Moving to')}
            </Typography>
            <Typography fontWeight={700}>
              {to}
              {toTicket ? ` · ${toTicket}` : ''}
            </Typography>
            {target.ticket && (
              <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {target.ticket.itemCount !== undefined ? `${tr('{n} adet', '{n} pcs', { n: qtyText(target.ticket.itemCount) })} · ` : ''}
                {fmtMoney(target.ticket.total, currency)}
                {target.ticket.guestCount ? ` · ${tr('{n} kişi', '{n} guests', { n: target.ticket.guestCount })}` : ''}
              </Typography>
            )}
          </Box>
        </Box>

        {mode === 'MERGE' && mergedTotal !== null && (
          <Typography sx={{ mb: 1.5 }} data-testid="merge-summary">
            {tr('Birleşince {place}:', 'After merging, {place}:', { place: to })} <b>{fmtMoney(mergedTotal, currency)}</b>
            {mergedGuests ? `, ${tr('{n} kişi', '{n} guests', { n: mergedGuests })}` : ''}. {tr('Bu adisyon kapanır; {n} dakika içinde geri alınabilir.', 'This ticket closes; it can be undone within {n} minutes.', { n: undoMinutes })}
          </Typography>
        )}
        {mode === 'MOVE_TABLE' && (
          <Typography sx={{ mb: 1.5 }}>
            {tr('Adisyon bütün ürünleri, kişi sayısı ve garsonuyla {place} masasına geçer.', 'The ticket moves to {place} with all its items, guest count and waiter.', { place: to })}{' '}
            {offlineMove ? tr('Bağlantı gelince taşıma doğrulanır. Adisyonlar birleştirilmez.', 'The move is confirmed when the connection returns. Tickets are not merged.') : tr('Hemen ardından geri alınabilir.', 'It can be undone right afterwards.')}
          </Typography>
        )}

        {mode === 'MOVE_LINES' && (
          <Box component="ul" aria-label={tr('Taşınacak ürünler', 'Items to move')} sx={{ listStyle: 'none', m: 0, p: 0, mb: 1.5, maxHeight: '40dvh', overflow: 'auto', border: `1px solid ${ds.line}`, borderRadius: '10px' }}>
            {lines.map((l) => {
              const q = picks[l.id] ?? 0;
              const on = q > 0;
              const whole = Number.isInteger(l.quantity) && l.quantity > 1;
              return (
                <Box component="li" key={l.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1, py: 0.5, borderBottom: `1px solid ${ds.line}`, '&:last-child': { borderBottom: 0 } }}>
                  <Checkbox checked={on} onChange={(e) => setPicks((p) => ({ ...p, [l.id]: e.target.checked ? l.quantity : 0 }))} slotProps={{ input: { 'aria-label': tr('{name} taşınsın', 'Move {name}', { name: l.name }) } }} sx={{ width: 44, height: 44 }} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography fontWeight={600} noWrap>
                      {l.name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {tr('{n} adet', '{n} pcs', { n: qtyText(l.quantity) })} · {fmtMoney(l.netTotal ?? l.displayTotal, currency)}
                    </Typography>
                  </Box>
                  {/* Çok adetli kalemde adet seçici hep görünür (0 = taşınmaz). */}
                  {whole && <QtyStepper label={tr('{name} taşınacak adet', 'Quantity of {name} to move', { name: l.name })} value={q} min={0} max={l.quantity} onChange={(n) => setPicks((p) => ({ ...p, [l.id]: n }))} size={44} />}
                </Box>
              );
            })}
          </Box>
        )}
        {mode === 'MOVE_LINES' && (
          <Typography sx={{ mb: 1.5, fontVariantNumeric: 'tabular-nums' }}>
            {tr('Taşınacak:', 'To move:')} <b>{chosen.length ? pieces(chosenQty, chosen.length) : tr('seçilmedi', 'none selected')}</b>
            {chosen.length ? ` · ${fmtMoney(movedTotal, currency)}` : ''}
            {chosen.length && chosen.every((p) => lines.find((l) => l.id === p.lineId)?.quantity === p.quantity) && chosen.length === lines.length ? ` · ${tr('bu adisyon boşalır ve hedefe karışır', 'this ticket empties into the target')}` : ''}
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
                {tr('{ticket} ile birleştir', 'Merge with {ticket}', { ticket: `#${t.number}` })}{typeof t.total === 'number' ? ` (${fmtMoney(t.total, currency)})` : ''}
              </Button>
            ))}
          </Stack>
        )}
        {ambiguous.length > 0 && (
          <Stack spacing={1} sx={{ mb: 1.5 }} role="group" aria-label={tr('Hedef adisyon', 'Target ticket')}>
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
            {tr('Geri', 'Back')}
          </Button>
          <Button variant="contained" onClick={() => void submit()} disabled={busy || !!blocked || (mode === 'MOVE_LINES' && !chosen.length) || occupied.length > 0 || ambiguous.length > 0} sx={{ flex: 2, minHeight: 52, fontSize: 16, fontWeight: 700 }} autoFocus>
            {busy ? <CircularProgress size={22} color="inherit" aria-label={tr('Gönderiliyor', 'Sending')} /> : action}
          </Button>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
