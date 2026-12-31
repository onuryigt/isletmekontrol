/**
 * Üye uygulamasında eve servis adresi: kayıtlı adreslerden biri seçilir ya da yenisi yazılır; teslimat ücreti
 * ve en az sepet menü açılmadan söylenir. Kayıtlı adresler yalnız üyenin kendi siparişlerinden gelir.
 */
import { Autocomplete, Button, FormControlLabel, Radio, RadioGroup, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../components/common';
import { t } from '../../i18n';
import { fmtMoney } from '../../lib/format';
import { useSession } from '../../lib/session';

export interface DeliveryAddress { addressId?: string; address?: string; neighborhood?: string; note?: string; phone?: string }
export interface DeliveryPlace { delivery: DeliveryAddress; label: string; fee: number; minimum: number; currency?: string }
interface Form { currency?: string; phone: string | null; zonesActive: boolean; everywhere: boolean; neighborhoods: string[]; addresses: { id: string; address: string; neighborhood: string; note: string; phone?: string }[] }

const NEW = 'new';
const placeText = (a: { address: string; neighborhood: string }) => [a.neighborhood, a.address].filter(Boolean).join(', ');

/** `last`: menüden "Adresi değiştir" ile dönülünce az önce yazılan adres durur. */
export function DeliveryAddressForm({ session, branchId, last, onReady, onCancel }: { session: string; branchId: string; last?: DeliveryAddress; onReady(place: DeliveryPlace): void; onCancel?(): void }) {
  const { api } = useSession();
  const init = { account: false, headers: { 'x-member-session': session } };
  const path = `/mobile-app/pickup/${branchId}/delivery`;
  const form = useQuery({ queryKey: ['uye-eve-servis', session, branchId], retry: false, queryFn: () => api.get<Form>(path, init) });
  const [picked, setPicked] = useState(last ? last.addressId ?? NEW : '');
  const [address, setAddress] = useState(last?.address ?? '');
  const [neighborhood, setNeighborhood] = useState(last?.neighborhood ?? '');
  const [phone, setPhone] = useState(last?.phone);
  const [note, setNote] = useState(last?.note);
  const check = useMutation({
    mutationFn: (place: { delivery: DeliveryAddress; label: string }) => api.post<{ fee: number; minimum: number }>(path, { delivery: place.delivery }, init).then((r) => ({ ...place, ...r, currency: form.data?.currency })),
  });
  if (form.isPending) return <Loading />;
  if (!form.data) return <ErrorAlert error={form.error} />;
  const { addresses, neighborhoods, zonesActive, everywhere } = form.data;
  // Sipariş verilince aynı adres yeni kimlikle listenin başına gelir.
  const choice = picked === NEW || addresses.some((a) => a.id === picked) ? picked : addresses[0]?.id ?? NEW;
  const saved = addresses.find((a) => a.id === choice);
  const number = phone ?? saved?.phone ?? form.data.phone ?? addresses[0]?.phone ?? '';
  // Açılan "seçenek yok" kutusu adres alanını örterdi; uyarı alanın altında yazar.
  const typed = neighborhood.trim().toLocaleLowerCase('tr');
  const outside = zonesActive && !everywhere && !!typed && !neighborhoods.some((n) => n.toLocaleLowerCase('tr').includes(typed));
  const noteText = (note ?? saved?.note ?? '').trim();
  const ready = number.trim() && (saved ?? (address.trim() && (!zonesActive || neighborhood.trim())));
  const submit = () => {
    const delivery = saved ? { addressId: saved.id, note: noteText, phone: number.trim() } : { address: address.trim(), neighborhood: neighborhood.trim(), phone: number.trim(), note: noteText };
    // Yanıt beklenirken gel-al'a ya da başka şubeye geçildiyse eski adresin menüsü açılmaz.
    check.mutate({ delivery, label: placeText(saved ?? { address: address.trim(), neighborhood: neighborhood.trim() }) }, { onSuccess: onReady });
  };
  return (
    <Stack component="form" spacing={1.5} onSubmit={(e) => { e.preventDefault(); if (ready && !check.isPending) submit(); }}>
      {addresses.length > 0 && (
        <RadioGroup aria-label={t('Teslimat adresi')} value={choice} onChange={(_, v) => { setPicked(v); setNote(undefined); setPhone(undefined); check.reset(); }}>
          {addresses.map((a) => <FormControlLabel key={a.id} value={a.id} control={<Radio />} label={placeText(a)} sx={{ minHeight: 44, '& .MuiFormControlLabel-label': { overflowWrap: 'anywhere', minWidth: 0 } }} />)}
          <FormControlLabel value={NEW} control={<Radio />} label={t('Yeni adres')} sx={{ minHeight: 44 }} />
        </RadioGroup>
      )}
      {!saved && <>
        <Autocomplete freeSolo={!zonesActive || everywhere} clearOnBlur={false} slotProps={{ popper: { sx: { display: outside ? 'none' : undefined } } }} options={neighborhoods} defaultValue={last?.neighborhood || null} inputValue={neighborhood} onInputChange={(_, v) => setNeighborhood(v)}
          renderInput={(p) => <TextField {...p} label={t('Mahalle')} required={zonesActive} error={outside} helperText={outside ? t('Bu mahalleye teslimat yok') : undefined} inputProps={{ ...p.inputProps, maxLength: 80 }} />} />
        <TextField label={t('Açık adres')} required multiline minRows={2} value={address} onChange={(e) => setAddress(e.target.value)} inputProps={{ maxLength: 300, autoComplete: 'street-address' }} helperText={t('Cadde, bina, kat ve daire')} />
      </>}
      <TextField label={t('Cep telefonu')} required type="tel" value={number} onChange={(e) => setPhone(e.target.value)} inputProps={{ maxLength: 24, autoComplete: 'tel' }} helperText={t('Kurye gerekirse bu numarayı arar.')} />
      <TextField label={t('Kuryeye not')} value={note ?? saved?.note ?? ''} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 140 }} />
      <ErrorAlert error={check.error} />
      <Button type="submit" variant="contained" disabled={!ready || check.isPending}>{t('Menüyü aç')}</Button>
      {onCancel && <Button sx={{ minHeight: 44 }} onClick={onCancel}>{t('Vazgeç')}</Button>}
    </Stack>
  );
}

/** Menünün üstünde: nereye gidiyor, ne kadar tutuyor. */
export function DeliverySummary({ place, sending, onChange }: { place: DeliveryPlace; sending?: boolean; onChange(): void }) {
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
      <Typography variant="body2" sx={{ overflowWrap: 'anywhere', minWidth: 0 }}>
        {[place.label, place.fee ? t('Teslimat ücreti {tutar}', { tutar: fmtMoney(place.fee, place.currency) }) : t('Teslimat ücretsiz'), place.minimum ? t('En az sepet {tutar}', { tutar: fmtMoney(place.minimum, place.currency) }) : null].filter(Boolean).join(' · ')}
      </Typography>
      <Button sx={{ minHeight: 44, flexShrink: 0 }} disabled={sending} onClick={onChange}>{t('Adresi değiştir')}</Button>
    </Stack>
  );
}
