import { useEffect, useState } from 'react';
import { Alert, Button, TextField, Typography } from '@mui/material';
import type { OpsDiscount } from '../../lib/posTicketOps';
import { NoteKeyboard } from './NoteKeyboard';
import { useLanguage } from './terminalLanguage';

export type LoadDiscountStaff = () => Promise<{ id: string; name: string }[]>;
export type DiscountDetails = { discountStaffId?: string; discountReference?: string };

export function useDiscountDetails(def: OpsDiscount | undefined, loadStaff?: LoadDiscountStaff, blocked?: string | null, busy = false, tried = false) {
  const { t } = useLanguage();
  const [staffId, setStaffId] = useState('');
  const [reference, setReference] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [people, setPeople] = useState<Awaited<ReturnType<LoadDiscountStaff>> | 'error' | null>(null);
  const staffFor = def?.staffRequired && !blocked ? def.id : null;
  const needsReference = !!def?.referenceRequired;
  useEffect(() => {
    setPeople(null);
    setStaffId('');
    if (!staffFor) return;
    let active = true;
    async function load() {
      try {
        const list = await loadStaff?.();
        if (active) setPeople(list ?? 'error');
      } catch {
        if (active) setPeople('error');
      }
    }
    void load();
    return () => { active = false; };
  }, [staffFor, loadStaff, attempt]);
  const missingStaff = !!def?.staffRequired && (!staffId || !Array.isArray(people) || !people.some(p => p.id === staffId));
  const missingReference = needsReference && (!reference.trim() || reference.trim().length > 60);
  useEffect(() => { setReference(''); }, [def?.id, blocked]);
  const fields = (
    <>
      {staffFor && (people === null ? <Typography role="status">{t('Personel yükleniyor…', 'Loading staff…')}</Typography>
        : people === 'error' || !people.length ? (
          <Alert severity="warning" action={<Button onClick={() => setAttempt(a => a + 1)}>{t('Tekrar dene', 'Retry')}</Button>}>
            {people === 'error' ? t('Personel listesi alınamadı.', 'Could not load staff.') : t('Uygun personel yok.', 'No eligible staff.')}
          </Alert>
        ) : (
          <TextField select required fullWidth label={t('Personel', 'Staff')} value={staffId} disabled={busy}
            error={tried && missingStaff} onChange={e => setStaffId(e.target.value)}
            slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}>
            <option value="">{t('Personel seçin', 'Select staff')}</option>
            {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
          </TextField>
        ))}
      {needsReference && (
        <NoteKeyboard value={reference} onChange={setReference} label={t('Referans', 'Reference')} maxLength={60} disabled={busy}>
          <TextField label={t('Referans', 'Reference')} value={reference} autoComplete="off" slotProps={{ htmlInput: { maxLength: 60 } }} disabled={busy}
            fullWidth required error={tried && missingReference} onChange={e => setReference(e.target.value)} />
        </NoteKeyboard>
      )}
    </>
  );
  const details: DiscountDetails = {
    ...(def?.staffRequired ? { discountStaffId: staffId } : {}),
    ...(needsReference ? { discountReference: reference.trim() } : {}),
  };
  return { fields, details, missing: missingStaff || missingReference };
}
