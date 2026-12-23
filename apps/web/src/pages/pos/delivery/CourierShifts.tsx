import { useLayoutEffect, useRef, useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { errorCode } from '../../../lib/posTicketOps';
import { errorText } from '../../../components/common';
import { fmtMoney } from '../../../lib/format';
import type { Board, Client, Shift, Staff } from './types';

type Selection = { person: Staff; shift?: Shift };
type Props = {
  board: Board; api: Client; courier: boolean; membershipId: string; visible: boolean; stale: boolean;
  onFatal(error: unknown): boolean; readLatest(): Promise<Board | undefined>;
};
const changed = 'Vardiya bilgileri değişti. Güncel durumu kontrol edin.';
function validCash(c: Shift) {
  return c.cash != null && Number.isSafeInteger(c.cash) && c.cash >= 0;
}
function canClose(c: Shift) {
  if (!c.id || !Number.isSafeInteger(c.active) || c.active < 0 || !validCash(c)) return false;
  // Eski sunucu yalnız yolda paketi olmayan kuryenin vardiyasını kapatabilir.
  if (c.canHandOver === undefined) return c.active === 0;
  return c.canHandOver === true && (c.active === 0 || (c.cash ?? 0) > 0);
}
function current(b: Board, id: string) {
  return b.couriers.find(c => c.membershipId === id && !c.closedAt);
}

function matches(board: Board, selection: Selection, member: string) {
  const { person, shift } = selection;
  const id = person.membershipId;
  const updated = current(board, id);
  return board.branch.assign && (board.canManage || id === member) &&
    board.staff.some(m => m.membershipId === id && m.name === person.name) &&
    updated?.id === shift?.id && updated?.cash === shift?.cash && updated?.active === shift?.active && (!updated || canClose(updated));
}

export function CourierShifts({ board, api, courier, membershipId, visible, stale, onFatal, readLatest }: Props) {
  const [review, setReview] = useState<Selection>();
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState('');
  const [message, setMessage] = useState('');
  const locked = useRef(false);
  const session = useRef(0);
  useLayoutEffect(() => {
    setReview(undefined);
    setMessage('');
    setWarning('');
    return () => { session.current++; };
  }, [api, visible, courier, membershipId]);
  // Periyodik yenileme açık onayı da geçersiz kılar. Eski tutarı ekranda bırakma.
  useLayoutEffect(() => {
    if (!review || (matches(board, review, membershipId) && !stale)) return;
    setReview(undefined);
    if (!busy && !stale) setWarning(changed);
  }, [board, review, membershipId, stale, busy]);
  if (!visible) return null;

  async function submit({ person, shift }: Selection) {
    if (locked.current || stale || (shift && !canClose(shift))) return;
    const token = session.current;
    locked.current = true;
    setBusy(true);
    setMessage('');
    setWarning('');
    try {
      const latest = await readLatest();
      if (token !== session.current) return;
      if (!latest) {
        setWarning('Vardiya doğrulanamadı. Listeyi yenileyin.');
        return;
      }
      const id = person.membershipId;
      if (!matches(latest, { person, shift }, membershipId)) {
        setWarning(changed);
        return;
      }
      try {
        if (shift) {
          const result = await api.post<{ movedDeliveries?: number }>('/shift/close',
            { membershipId: id, shiftId: shift.id, expectedCash: shift.cash });
          const moved = result?.movedDeliveries;
          if (token === session.current && moved && Number.isSafeInteger(moved) && moved > 0) {
            setMessage(`${person.name} nakdi devretti. ${moved} paket yeni vardiyaya aktarıldı.`);
          }
        } else await api.post('/shift/open', { membershipId: id });
      } catch (err) {
        if (token !== session.current || onFatal(err)) return;
        setWarning(errorCode(err) === 'POS_COURIER_SHIFT_CHANGED'
          ? changed : errorText(err) + ' İşlemi tekrarlamadan önce vardiyayı kontrol edin.');
      }
      if (token === session.current) await readLatest();
    } finally {
      locked.current = false;
      setReview(undefined);
      setBusy(false);
    }
  }

  return <section className="card stack">
    <h2>Kurye vardiyaları</h2>
    {message && <p role="status">{message}</p>}
    {warning && <p role="alert">{warning}</p>}
    {stale && <button disabled={busy} onClick={() => void readLatest()}>Vardiyaları yenile</button>}
    {board.staff.filter(m => !courier || m.membershipId === membershipId).map(person => {
      const c = current(board, person.membershipId);
      return <div key={person.membershipId} className="row spread">
        <strong>{person.name}</strong>
        {c && <span>{c.active} aktif · bugün {c.daily} paket{validCash(c) && c.cash != null && <> · {fmtMoney(c.cash)} nakit</>}</span>}
        {c && !validCash(c) && (board.canManage || person.membershipId === membershipId) &&
          <small>Nakit tutarı doğrulanamıyor. Devir için yetkiliye başvurun.</small>}
        {(board.canManage || person.membershipId === membershipId) &&
          <button disabled={stale || busy || (!!c && !canClose(c))} onClick={() => { if (c) setReview({ person, shift: c }); else void submit({ person }); }}>
            {!c ? 'Vardiya aç' : c.active > 0 && c.canHandOver !== undefined ? 'Nakdi devret' : 'Nakdi devret ve kapat'}
          </button>}
      </div>;
    })}
    {!board.staff.length && <p>Teslimat ayarlarından bir personeli kurye olarak seçin.</p>}
    <Dialog open={!!review} onClose={() => !busy && setReview(undefined)} aria-labelledby="shift-review">
      <DialogTitle id="shift-review">{review?.shift?.active ? 'Kurye nakdini devret' : 'Kurye vardiyasını kapat'}</DialogTitle>
      <DialogContent>
        <strong>{review?.person.name}</strong>
        {review?.shift?.cash != null && <p>Devredilecek nakit · {fmtMoney(review.shift.cash)}</p>}
        {!!review?.shift?.active && <p>Yoldaki {review.shift.active} paket kuryenin üzerinde kalır ve teslim edildiği güne yazılır.</p>}
        <p>Nakit teslimini kontrol ettikten sonra onaylayın.</p>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={() => setReview(undefined)}>Vazgeç</Button>
        <Button disabled={busy || stale} variant="contained" onClick={() => review && void submit(review)}>Devri onayla</Button>
      </DialogActions>
    </Dialog>
  </section>;
}
