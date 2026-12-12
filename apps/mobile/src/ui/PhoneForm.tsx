import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { ApiError } from '../api/client';
import type { PhoneCodeSent, User } from '../api/types';
import { cleanCode, cleanPhone, phoneError, samePhone, useCountdown, usePhoneConfig, validPhoneCode } from '../lib/phone';
import { useSession } from '../lib/session';
import { Banner, Button, Field } from './components';
import { colors, space } from './theme';

interface Sent {
  /** Kodun gittiği numara (normalleştirilmemiş, temizlenmiş). */
  phone: string;
  retryAfterSec: number;
  at: number;
  smsDelivered?: boolean;
}

/**
 * Telefon numarası formu. Doğrulama açıksa "Kod gönder" → SMS kodu →
 * kaydet; kapalıysa numara doğrudan kaydedilir (eski davranış).
 * Web'deki Verilerim > Telefonum penceresinin mobil karşılığı.
 */
export function PhoneForm({
  initialPhone,
  submitLabel,
  onSaved,
}: {
  initialPhone?: string | null;
  submitLabel?: string;
  onSaved?: (user: User) => void;
}) {
  const { api, user, setUser } = useSession();
  const qc = useQueryClient();
  const config = usePhoneConfig();
  const required = config.data?.required === true;
  const minutes = config.data?.ttlMinutes ?? 5;

  const [phone, setPhone] = useState(initialPhone ?? '');
  const [code, setCode] = useState('');
  const [touched, setTouched] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  /** Sunucu "bekleyin" dediyse (ör. 60 sn dolmadan yeniden istek). */
  const [blocked, setBlocked] = useState<{ seconds: number; at: number } | null>(null);

  const cleaned = cleanPhone(phone);
  const phoneProblem = phoneError(phone, required);
  // Kod numaraya bağlı: numara değiştiyse eski kod artık geçmez.
  const sentHere = sent && samePhone(sent.phone, cleaned) ? sent : null;
  const sentWait = useCountdown(sentHere?.retryAfterSec, sentHere?.at);
  const blockWait = useCountdown(blocked?.seconds, blocked?.at);
  const wait = Math.max(sentWait, blockWait);

  const request = useMutation({
    mutationFn: () => api.post<PhoneCodeSent>('/me/phone/code', { phone: cleaned, purpose: 'CHANGE' }, { account: false }),
    onMutate: () => setBlocked(null),
    onSuccess: (r) => {
      setSent({ phone: cleaned, retryAfterSec: r.retryAfterSec, at: Date.now(), smsDelivered: r.smsDelivered });
      setCode('');
    },
    onError: (e) => {
      if (e instanceof ApiError && e.retryAfterSec) setBlocked({ seconds: e.retryAfterSec, at: Date.now() });
      // Sunucuda doğrulama kapatıldıysa ayarı yenile: form kodsuz kaydetmeye döner.
      if (e instanceof ApiError && e.code === 'PHONE_VERIFICATION_OFF') void qc.invalidateQueries({ queryKey: ['phone-config'] });
    },
  });

  const save = useMutation({
    mutationFn: () => api.put<{ user: User }>('/me/phone', { phone: cleaned, phoneCode: required ? code : undefined }, { account: false }),
    onSuccess: (r) => {
      setUser(r.user);
      setSent(null);
      setCode('');
      setTouched(false);
      onSaved?.(r.user);
    },
  });

  const unchanged = !required && samePhone(user?.phone, cleaned);
  const codeProblem = required && !validPhoneCode(code) ? (sentHere ? 'Telefonunuza gelen 6 haneli kodu yazın.' : 'Önce "Kod gönder" ile telefonunuza kod isteyin.') : null;

  function submit() {
    setTouched(true);
    if (phoneProblem || codeProblem || unchanged) return;
    save.mutate();
  }

  if (config.isPending) return null;

  return (
    <View>
      <Field
        label="Cep telefonu"
        value={phone}
        onChangeText={(t) => {
          setPhone(t);
          save.reset();
        }}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        placeholder="05xx xxx xx xx"
        error={touched || (required && request.isError) ? phoneProblem : null}
      />
      {required ? (
        <View>
          <Button
            title={wait > 0 ? `Yeniden gönder (${wait} sn)` : sentHere ? 'Kodu yeniden gönder' : 'Kod gönder'}
            tone="plain"
            onPress={() => {
              setTouched(true);
              if (!phoneProblem) request.mutate();
            }}
            disabled={wait > 0}
            loading={request.isPending}
          />
          {request.isError ? <Banner tone="error">{request.error instanceof Error ? request.error.message : 'Kod gönderilemedi.'}</Banner> : null}
          {sentHere ? (
            <Banner tone="info">
              {sentHere.smsDelivered === false
                ? 'Test kurulumu: SMS gerçekten gönderilmiyor, kod sunucu günlüğüne yazıldı.'
                : `Kodu ${cleaned} numarasına gönderdik. Kod ${minutes} dakika geçerli.`}
            </Banner>
          ) : null}
          <Field
            label="SMS kodu"
            value={code}
            onChangeText={(t) => {
              setCode(cleanCode(t));
              save.reset();
            }}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={6}
            placeholder="6 haneli kod"
            error={touched ? codeProblem : null}
            onSubmitEditing={submit}
          />
        </View>
      ) : null}
      {save.isError ? <Banner tone="error">{save.error instanceof Error ? save.error.message : 'Kaydedilemedi.'}</Banner> : null}
      {touched && unchanged ? <Banner tone="info">Bu numara zaten kayıtlı.</Banner> : null}
      <Button title={submitLabel ?? (required ? 'Doğrula ve kaydet' : 'Kaydet')} onPress={submit} loading={save.isPending} />
      <Text style={{ color: colors.muted, fontSize: 13, marginTop: space(1.5) }}>
        Ücretsiz deneme hakkı telefon numarasına bağlıdır; numaranızı değiştirmek yeni bir deneme hakkı vermez.
      </Text>
    </View>
  );
}
