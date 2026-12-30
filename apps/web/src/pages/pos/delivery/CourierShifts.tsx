import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { errorCode } from '../../../lib/posTicketOps';
import { errorText } from '../../../components/common';
import { fmtMoney } from '../../../lib/format';
import { tx } from '../../../i18n';
import { type SharedText, useSharedText } from '../terminalLanguage';
import type { Board, Client, Shift, Staff } from './types';

type Selection = { person: Staff; shift?: Shift };
type Props = {
  board: Board; api: Client; courier: boolean; membershipId: string; visible: boolean; stale: boolean;
  onFatal(error: unknown): boolean; readLatest(): Promise<Board | undefined>;
};
const changed = tx('Vardiya bilgileri değişti. Güncel durumu kontrol edin.');
const touch = { minHeight: 48 };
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
    // Kurye listesi yalnız vardiya açarken aranır; listeden çıkan kişinin üzerindeki nakit yine devredilir.
    (!!shift || board.staff.some(m => m.membershipId === id && m.name === person.name)) &&
    updated?.id === shift?.id && updated?.cash === shift?.cash && updated?.active === shift?.active && (!updated || canClose(updated));
}

type Closure = Pick<Shift, 'id' | 'membershipId' | 'closedAt'> & {
  cash: number; movedDeliveries?: number; alreadyClosed?: boolean;
  receivedBy?: { drawerId: string; name: string; cash: number };
};

function confirmsShift(result: Closure | null, shift: Shift): result is Closure {
  if (!result || result.id !== shift.id || result.membershipId !== shift.membershipId ||
      typeof result.closedAt !== 'string' || !Number.isFinite(Date.parse(result.closedAt)) ||
      !Number.isSafeInteger(result.cash) || result.cash < 0 ||
      (result.alreadyClosed !== undefined && typeof result.alreadyClosed !== 'boolean') ||
      (result.movedDeliveries !== undefined && (!Number.isSafeInteger(result.movedDeliveries) || result.movedDeliveries < 0)) ||
      (result.alreadyClosed && (result.receivedBy !== undefined || result.movedDeliveries))) return false;
  const till = result.receivedBy;
  return till === undefined || (!!till && typeof till.drawerId === 'string' && !!till.drawerId.trim() &&
    typeof till.name === 'string' && !!till.name.trim() && Number.isSafeInteger(till.cash) && till.cash >= 0 && till.cash <= result.cash);
}

function outcome(t: SharedText, name: string, cash: number, result?: { movedDeliveries?: number; alreadyClosed?: boolean }) {
  if (result?.alreadyClosed) {
    return t('{name} vardiyasının nakdi ({cash}) daha önce devralınmış. Bu onayla yeni nakit kaydedilmedi.', { name, cash: fmtMoney(cash) });
  }
  const moved = result?.movedDeliveries;
  if (moved && Number.isSafeInteger(moved) && moved > 0) {
    return t('{name} nakdi devretti. {count} paket yeni vardiyaya aktarıldı.', { name, count: moved });
  }
  return cash > 0 ? t('{name} nakdi devretti · {cash}.', { name, cash: fmtMoney(cash) })
    : t('{name} vardiyası kapandı. Devredilecek nakit yoktu.', { name });
}

export function CourierShifts({ board, api, courier, membershipId, visible, stale, onFatal, readLatest }: Props) {
  const t = useSharedText();
  const [review, setReview] = useState<Selection>();
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState('');
  const [message, setMessage] = useState('');
  const locked = useRef(false);
  const session = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const cancelled = useRef(false);
  const opening = useRef(false);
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
    if (!busy && !stale) setWarning(t(changed));
  }, [board, review, membershipId, stale, busy]);
  // Vardiya açılırken düğme kapandığı için tarayıcı odağı bırakır; iş bitince geri verilir.
  useEffect(() => {
    if (busy || !opening.current) return;
    opening.current = false;
    if (document.activeElement === document.body) focusTrigger();
  }, [busy]);
  if (!visible) return null;

  function focusTrigger() {
    const button = trigger.current;
    if (button?.isConnected && !button.disabled) button.focus();
    else heading.current?.focus();
  }
  // Devirden sonra aynı düğme "Vardiya aç" olur. Odak başlığa gider ki bir Enter daha boş vardiya açmasın.
  function afterReview() {
    if (cancelled.current) focusTrigger();
    else heading.current?.focus();
  }
  function cancel() {
    if (busy) return;
    cancelled.current = true;
    setReview(undefined);
  }

  async function submit({ person, shift }: Selection) {
    if (locked.current || stale || (shift && !canClose(shift))) return;
    const token = session.current;
    locked.current = true;
    opening.current = !shift;
    setBusy(true);
    setMessage('');
    setWarning('');
    try {
      const latest = await readLatest();
      if (token !== session.current) return;
      if (!latest) {
        setWarning(t('Vardiya doğrulanamadı. Listeyi yenileyin.'));
        return;
      }
      const id = person.membershipId;
      if (!matches(latest, { person, shift }, membershipId)) {
        setWarning(t(changed));
        return;
      }
      try {
        if (shift) {
          // Tutarı denetlemeyen eski sunucu tanımadığı alanları reddeder.
          const result = await api.post<Closure | null>('/shift/close',
            shift.canHandOver === undefined ? { membershipId: id } : { membershipId: id, shiftId: shift.id, expectedCash: shift.cash });
          if (token === session.current) {
            const seen = shift.cash ?? 0;
            // Tutarı denetlemeyen eski sunucu, son anda değişen nakdi ekrandakinden farklı kaydetmiş olabilir.
            if (!confirmsShift(result, shift)) {
              setWarning(t('İşlemi tekrarlamadan önce vardiyayı kontrol edin.'));
            } else if (result.cash !== seen) {
              setWarning(t('{name} vardiyası {cash} ile kapandı. Onayladığınız tutar {seen} idi. Farkı kuryeyle kontrol edin.',
                { name: person.name, cash: fmtMoney(result.cash), seen: fmtMoney(seen) }));
            } else {
              const till = result.receivedBy;
              let receipt = '';
              if (till && seen > 0) {
                receipt = till.cash === seen && !result.movedDeliveries ? ' ' + till.name
                  : ' ' + t('{drawer} · alınan nakit {amount}.', { drawer: till.name, amount: fmtMoney(till.cash) });
                if (till.cash < seen) receipt += ' ' + t('{amount} sayılmış kasada kaldı.', { amount: fmtMoney(seen - till.cash) });
              }
              setMessage(outcome(t, person.name, seen, result) + receipt);
            }
          }
        } else await api.post('/shift/open', { membershipId: id });
      } catch (err) {
        if (token !== session.current || onFatal(err)) return;
        setWarning(errorCode(err) === 'POS_COURIER_SHIFT_CHANGED'
          ? t(changed) : errorText(err) + ' ' + t('İşlemi tekrarlamadan önce vardiyayı kontrol edin.'));
      }
      if (token === session.current) await readLatest();
    } finally {
      locked.current = false;
      setReview(undefined);
      setBusy(false);
    }
  }

  // Yetkisi kalkan ya da işten ayrılan kuryenin açık vardiyası da listede kalır; yoksa gün sonu kapanamaz.
  const people: Staff[] = [...board.staff,
    ...board.couriers.filter(c => !c.closedAt && !board.staff.some(m => m.membershipId === c.membershipId))]
    // Sunucu sırası yenilemeler arasında değişebilir. Satır kayarsa basılan düğme başka kuryeye denk gelir.
    .sort((x, y) => x.name.localeCompare(y.name, 'tr') || x.membershipId.localeCompare(y.membershipId));
  return <section className="card stack">
    <h2 ref={heading} tabIndex={-1}>{t('Kurye vardiyaları')}</h2>
    {message && <p role="status">{message}</p>}
    {warning && <p role="alert">{warning}</p>}
    {stale && <button style={touch} disabled={busy} onClick={() => void readLatest()}>{t('Vardiyaları yenile')}</button>}
    {people.filter(m => !courier || m.membershipId === membershipId).map(person => {
      const c = current(board, person.membershipId);
      return <div key={person.membershipId} className="row spread">
        <strong>{person.name}</strong>
        {c && <span>{t('{active} aktif · bugün {daily} paket', { active: c.active, daily: c.daily })}{validCash(c) && c.cash != null && <> · {t('{cash} nakit', { cash: fmtMoney(c.cash) })}</>}</span>}
        {c && !validCash(c) && (board.canManage || person.membershipId === membershipId) &&
          <small>{t('Nakit tutarı doğrulanamıyor. Devir için yetkiliye başvurun.')}</small>}
        {(board.canManage || person.membershipId === membershipId) &&
          <button style={touch} disabled={stale || busy || (!!c && !canClose(c))} onClick={e => {
            trigger.current = e.currentTarget;
            cancelled.current = false;
            if (c) setReview({ person, shift: c }); else void submit({ person });
          }}>
            {!c ? t('Vardiya aç') : c.active > 0 && c.canHandOver !== undefined ? t('Nakdi devret') : t('Nakdi devret ve kapat')}
          </button>}
      </div>;
    })}
    {!people.length && <p>{t('Teslimat ayarlarından bir personeli kurye olarak seçin.')}</p>}
    <Dialog open={!!review} onClose={cancel} disableRestoreFocus slotProps={{ transition: { onExited: afterReview } }} aria-labelledby="shift-review">
      <DialogTitle id="shift-review">{review?.shift?.active ? t('Kurye nakdini devret') : t('Kurye vardiyasını kapat')}</DialogTitle>
      <DialogContent>
        <strong>{review?.person.name}</strong>
        {review?.shift?.cash != null && <p>{t('Devredilecek nakit · {cash}', { cash: fmtMoney(review.shift.cash) })}</p>}
        {!!review?.shift?.active && <p>{t('Yoldaki {count} paket kuryenin üzerinde kalır ve teslim edildiği güne yazılır.', { count: review.shift.active })}</p>}
        <p>{t('Nakit teslimini kontrol ettikten sonra onaylayın.')}</p>
      </DialogContent>
      <DialogActions>
        <Button sx={touch} disabled={busy} onClick={cancel}>{t('Vazgeç')}</Button>
        <Button sx={touch} disabled={busy || stale} variant="contained" onClick={() => review && void submit(review)}>{t('Devri onayla')}</Button>
      </DialogActions>
    </Dialog>
  </section>;
}
