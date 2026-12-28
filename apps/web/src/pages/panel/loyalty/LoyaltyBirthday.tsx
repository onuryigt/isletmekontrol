/**
 * k4-sadakat: sadakat üyesine doğum günü kutlaması.
 * - BirthdaySettingsCard: programdaki anahtar (varsayılan kapalı), puan/damga, hediye kodu, mesaj, son gönderimler.
 * - MemberBirthdayPanel: üyenin doğum günü (ay/gün), iletişim izni ve kutlama geçmişi.
 * - MemberBirthdaysCard: panoda "bugün doğum günü olan üyeler" ve elle gönderme.
 * Hepsi sadakat yönetme yetkisi ister; sunucu ayrıca denetler.
 */
import { Alert, Box, Button, Card, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert, errorText } from '../../../components/common';
import { SectionCard, type Status, StatusBadge } from '../../../components/ui';
import { t as translate } from '../../../i18n';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import { BIRTHDAY_INVALIDATE, BLOCK_LABEL, type BirthdaySend, type BirthdayTodayItem, daysIn, type Gender, GENDER_LABEL, MONTHS, previewMessage, SEND_STATUS_LABEL, useBirthdaySettings, useBirthdaysToday, useMemberBirthday } from '../../../lib/loyaltyBirthday';
import { useAccountMutation } from '../../../lib/queries';

const STATUS_TONE: Record<BirthdaySend['status'], Status> = { SENT: 'ahead', FAILED: 'critical', PENDING: 'info' };

function unitOf(type: 'STAMP' | 'POINTS' | 'DISCOUNT' | null) {
  return type === 'STAMP' ? translate('damga') : translate('puan');
}

function sendSummary(s: BirthdaySend, type: 'STAMP' | 'POINTS' | 'DISCOUNT' | null) {
  const parts: string[] = [];
  if (s.bonusPoints > 0) parts.push(translate('+{n} {birim}', { n: s.bonusPoints, birim: unitOf(type) }));
  if (s.giftCode) parts.push(translate('hediye kodu {kod}', { kod: s.giftCode }));
  return parts.join(' · ');
}

export function SendBadge({ s }: { s: BirthdaySend }) {
  return <StatusBadge status={STATUS_TONE[s.status]} label={translate(SEND_STATUS_LABEL[s.status])} />;
}

// ---------------------------------------------------------------------------
// Program ayarı
// ---------------------------------------------------------------------------

export function BirthdaySettingsCard({ businessId, canEdit }: { businessId: string; canEdit: boolean }) {
  const q = useBirthdaySettings(businessId);
  const s = q.data;
  if (q.error) return <ErrorAlert error={q.error} />;
  if (!s) return null;
  return <BirthdaySettingsForm key={`${s.businessId}:${s.enabled}:${s.bonus}:${s.giftProductId}:${s.message}`} s={s} canEdit={canEdit} />;
}

function BirthdaySettingsForm({ s, canEdit }: { s: NonNullable<ReturnType<typeof useBirthdaySettings>['data']>; canEdit: boolean }) {
  const [enabled, setEnabled] = useState(s.enabled);
  const [bonus, setBonus] = useState(s.bonus ? String(s.bonus) : '');
  const [gift, setGift] = useState(s.giftProductId ?? '');
  const [message, setMessage] = useState(s.message ?? '');
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, body: object) => api.put('/loyalty/birthday/settings', body), BIRTHDAY_INVALIDATE);
  const discount = s.programType === 'DISCOUNT';
  const ro = !canEdit || !s.programSaved;
  const bonusNum = bonus.trim() ? Number(bonus.trim()) : 0;
  const bonusBad = !Number.isInteger(bonusNum) || bonusNum < 0;
  const submit = () => {
    setSaved(false);
    save.mutate(
      { businessId: s.businessId, enabled, bonus: discount ? 0 : bonusNum, giftProductId: discount ? null : gift || null, message: message.trim() || null },
      { onSuccess: () => setSaved(true) },
    );
  };
  return (
    <SectionCard title={translate('Doğum günü kutlaması')} subtitle={translate('İletişim izni olan üyeye doğum gününde SMS ile kutlama; isteğe bağlı puan ya da hediye kodu. Üye başına yılda bir kez.')}>
      <Stack spacing={2}>
        {!s.programSaved && <Alert severity="info">{translate('Önce sadakat programını kaydedin.')}</Alert>}
        {!s.smsEnabled && <Alert severity="warning">{translate('SMS gönderimi kapalı; kutlama gönderilemez. Platform yöneticisi SMS kanalını açmalı.')}</Alert>}
        <FormControlLabel
          control={<Switch checked={enabled} onChange={(e) => setEnabled(e.target.checked)} disabled={ro} />}
          label={enabled ? translate('Kutlama açık: bugün doğan izinli üyelere 10:00 sonrası gönderilir') : translate('Kutlama kapalı')}
        />
        {!discount && (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField
              size="small"
              label={s.programType === 'STAMP' ? translate('Hediye damga') : translate('Hediye puan (kuruş)')}
              value={bonus}
              onChange={(e) => setBonus(e.target.value.replace(/[^\d]/g, ''))}
              disabled={ro}
              error={bonusBad}
              helperText={translate('Boş ya da 0: puan verilmez.')}
              slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 7 } }}
              sx={{ minWidth: 180 }}
            />
            <TextField select size="small" label={translate('Hediye kodu')} value={gift} onChange={(e) => setGift(e.target.value)} disabled={ro} sx={{ minWidth: 220 }} helperText={s.giftProducts.length ? translate('Kasada okutulan teslim kodu, puan düşmez.') : translate('Hediye kataloğunda ürün yok.')}>
              <MenuItem value="">{translate('Hediye kodu yok')}</MenuItem>
              {s.giftProducts.map((g) => (
                <MenuItem key={g.id} value={g.id}>
                  {g.name}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
        )}
        {discount && <Typography variant="body2" color="text.secondary">{translate('Yüzde indirim programında yalnız kutlama mesajı gider.')}</Typography>}
        <TextField
          size="small"
          label={translate('Mesaj')}
          placeholder={s.defaultMessage}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          disabled={ro}
          helperText={translate('{ad} üyenin adı, {isletme} işletme adı. SMS Türkçe karaktersiz gider; puan ve kod mesajın sonuna eklenir.')}
          slotProps={{ htmlInput: { maxLength: 120 } }}
          fullWidth
        />
        <Typography variant="caption" color="text.secondary">
          {translate('Ön izleme: {metin}', { metin: previewMessage(message, s.defaultMessage, 'Deniz', translate('İşletmeniz')) })}
        </Typography>
        {canEdit && (
          <Box>
            <Button variant="contained" onClick={submit} disabled={ro || bonusBad || save.isPending}>
              {translate('Kutlama ayarını kaydet')}
            </Button>
          </Box>
        )}
        <ErrorAlert error={save.error} />
        {saved && <Alert severity="success">{translate('Kutlama ayarı kaydedildi.')}</Alert>}
        <Typography variant="subtitle2">{translate('Son gönderimler')}</Typography>
        {s.recent.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {translate('Henüz kutlama gönderilmedi.')}
          </Typography>
        ) : (
          <TableContainer>
            <Table size="small" aria-label={translate('Doğum günü gönderimleri')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Zaman')}</TableCell>
                  <TableCell>{translate('Üye')}</TableCell>
                  <TableCell>{translate('Sonuç')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Hediye')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Gönderen')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {s.recent.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.updatedAt)}</TableCell>
                    <TableCell>{r.memberName}</TableCell>
                    <TableCell>
                      <SendBadge s={r} />
                      {r.error && (
                        <Typography variant="caption" color="text.secondary" component="div">
                          {r.error}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{sendSummary(r, s.programType) || '–'}</TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{r.trigger === 'AUTO' ? translate('Otomatik') : r.sentByName}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Stack>
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Üyenin doğum günü ve iletişim izni
// ---------------------------------------------------------------------------

function MemberBirthdayDialog({ memberId, initial, onClose }: { memberId: string; initial: { month: number | null; day: number | null; consent: boolean; year?: number | null; gender?: Gender | null }; onClose(): void }) {
  const [month, setMonth] = useState(initial.month ? String(initial.month) : '');
  const [day, setDay] = useState(initial.day ? String(initial.day) : '');
  const [consent, setConsent] = useState(initial.consent);
  // Eski sunucu bu iki alanı bilmez; alan gelmediyse sorulmaz ve gönderilmez.
  const personal = initial.year !== undefined;
  const [year, setYear] = useState(initial.year ? String(initial.year) : '');
  const [gender, setGender] = useState<Gender | ''>(initial.gender ?? '');
  const yearBad = !!year && !(/^\d{4}$/.test(year) && Number(year) >= 1900 && Number(year) <= new Date().getFullYear());
  const save = useAccountMutation((api, body: object) => api.put(`/loyalty/members/${memberId}/birthday`, body), BIRTHDAY_INVALIDATE);
  const max = month ? daysIn(Number(month)) : 31;
  const half = !!month !== !!day;
  const submit = () =>
    save.mutate({ birthMonth: month ? Number(month) : null, birthDay: day ? Number(day) : null, contactConsent: consent, ...(personal ? { birthYear: year ? Number(year) : null, gender: gender || null } : {}) }, { onSuccess: onClose });
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="member-birthday-title">
      <DialogTitle id="member-birthday-title">{translate('Doğum günü ve iletişim izni')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Stack direction="row" spacing={1.5}>
            <TextField
              select
              size="small"
              label={translate('Ay')}
              value={month}
              onChange={(e) => {
                setMonth(e.target.value);
                if (day && Number(day) > daysIn(Number(e.target.value) || 1)) setDay('');
              }}
              sx={{ flex: 1 }}
            >
              <MenuItem value="">{translate('Belirtilmedi')}</MenuItem>
              {MONTHS.map((m, i) => (
                <MenuItem key={m} value={String(i + 1)}>
                  {translate(m)}
                </MenuItem>
              ))}
            </TextField>
            <TextField select size="small" label={translate('Gün')} value={day} onChange={(e) => setDay(e.target.value)} sx={{ width: 110 }}>
              <MenuItem value="">–</MenuItem>
              {Array.from({ length: max }, (_, i) => (
                <MenuItem key={i + 1} value={String(i + 1)}>
                  {i + 1}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          <Typography variant="caption" color="text.secondary">
            {personal ? translate('Bu bilgilerin hepsi isteğe bağlıdır; üye silinince onlar da silinir.') : translate('Yalnız ay ve gün saklanır; doğum yılı sorulmaz.')}
          </Typography>
          {personal && (
            <Stack direction="row" spacing={1.5}>
              <TextField size="small" label={translate('Doğum yılı')} value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} error={yearBad} helperText={yearBad ? translate('1900 ile bu yıl arasında yazın.') : undefined} sx={{ flex: 1 }} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
              <TextField select size="small" label={translate('Cinsiyet')} value={gender} onChange={(e) => setGender(e.target.value as Gender | '')} sx={{ flex: 1 }} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
                <MenuItem value="">{translate('Belirtilmedi')}</MenuItem>
                {(Object.keys(GENDER_LABEL) as Gender[]).map((g) => <MenuItem key={g} value={g}>{translate(GENDER_LABEL[g])}</MenuItem>)}
              </TextField>
            </Stack>
          )}
          <FormControlLabel
            control={<Checkbox checked={consent} onChange={(e) => setConsent(e.target.checked)} />}
            label={translate('Üye kutlama ve kampanya mesajı almayı kabul etti (iletişim izni)')}
          />
          {half && <Alert severity="warning">{translate('Ay ve gün birlikte seçilir.')}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={half || yearBad || save.isPending}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function MemberBirthdayPanel({ memberId }: { memberId: string }) {
  const q = useMemberBirthday(memberId);
  const [open, setOpen] = useState(false);
  const d = q.data;
  if (q.error) return <ErrorAlert error={q.error} />;
  if (!d) return null;
  const date = d.birthMonth && d.birthDay ? `${d.birthDay} ${translate(MONTHS[d.birthMonth - 1])}${d.birthYear ? ` ${d.birthYear}` : ''}` : translate('belirtilmedi');
  return (
    <Card variant="outlined" sx={{ p: 2 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
        <Box>
          <Typography variant="subtitle2">{translate('Doğum günü: {tarih}', { tarih: date })}</Typography>
          <Typography variant="body2" color="text.secondary">
            {d.contactConsentAt ? translate('İletişim izni {tarih}', { tarih: fmtDate(d.contactConsentAt.slice(0, 10)) }) : translate('İletişim izni yok: kutlama gönderilmez.')}
            {d.contactConsentAt && d.contactConsentSource ? ` · ${d.contactConsentSource === 'MEMBER' ? translate('üye kendi kart ekranından verdi') : translate('panelden kaydedildi')}` : ''}
            {d.optedOut ? ` · ${translate('Üye otomatik bildirimleri kapatmış.')}` : ''}
          </Typography>
        </Box>
        <Button size="small" onClick={() => setOpen(true)}>
          {translate('Doğum günü ve izni düzenle')}
        </Button>
      </Stack>
      {d.sends.length > 0 && (
        <Box component="ul" aria-label={translate('Kutlama geçmişi')} sx={{ m: 0, mt: 1, p: 0 }}>
          {d.sends.map((s) => (
            <Stack key={s.id} component="li" direction="row" spacing={1} alignItems="center" sx={{ listStyle: 'none', py: 0.25, fontSize: 14, flexWrap: 'wrap' }}>
              <span>{s.year}</span>
              <SendBadge s={s} />
              <Typography variant="caption" color="text.secondary">
                {[sendSummary(s, null), s.error].filter(Boolean).join(' · ')}
              </Typography>
            </Stack>
          ))}
        </Box>
      )}
      {open && <MemberBirthdayDialog memberId={memberId} initial={{ month: d.birthMonth, day: d.birthDay, consent: !!d.contactConsentAt, year: d.birthYear, gender: d.gender }} onClose={() => setOpen(false)} />}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Pano: bugün doğum günü olan üyeler
// ---------------------------------------------------------------------------

function SendRow({ x, enabled, smsEnabled, showBusiness }: { x: BirthdayTodayItem; enabled: boolean; smsEnabled: boolean; showBusiness: boolean }) {
  const send = useAccountMutation((api) => api.post<BirthdaySend>(`/loyalty/birthdays/${x.memberId}/send`, {}), BIRTHDAY_INVALIDATE);
  const canSend = enabled && smsEnabled && !x.block && (!x.send || x.send.status === 'FAILED');
  return (
    <Stack component="li" direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ py: 0.5, fontSize: 14, listStyle: 'none' }}>
      <Box sx={{ minWidth: 0 }}>
        {showBusiness && (
          <Typography variant="caption" color="text.secondary" component="div">
            {x.businessName}
          </Typography>
        )}
        <Typography variant="body2" noWrap>
          {x.name}
        </Typography>
        {send.error && (
          <Typography variant="caption" color="error" component="div">
            {errorText(send.error)}
          </Typography>
        )}
      </Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ flex: 'none' }}>
        {x.block ? (
          <Typography variant="caption" color="text.secondary">
            {translate(BLOCK_LABEL[x.block])}
          </Typography>
        ) : x.send ? (
          <SendBadge s={x.send} />
        ) : null}
        {canSend && (
          <Button size="small" variant="outlined" disabled={send.isPending} onClick={() => send.mutate(undefined)} aria-label={translate('{ad} için kutlama gönder', { ad: x.name })}>
            {x.send?.status === 'FAILED' ? translate('Yeniden dene') : translate('Kutla')}
          </Button>
        )}
      </Stack>
    </Stack>
  );
}

export function MemberBirthdaysCard() {
  const q = useBirthdaysToday();
  const d = q.data;
  if (q.error || !d) return null; // Yetkisi yoksa ya da modül kapalıysa kart görünmez.
  if (!d.businesses.length) return null;
  const enabledOf = new Map(d.businesses.map((b) => [b.businessId, b.enabled && b.programActive]));
  const anyEnabled = d.businesses.some((b) => b.enabled && b.programActive);
  const multi = d.businesses.length > 1;
  return (
    <SectionCard title={translate('Bugün doğum günü olan üyeler')} subtitle={translate('Sadakat üyeleri · SMS ile kutlama, yılda bir')} padding={2}>
      {!anyEnabled && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {translate('Kutlama kapalı.')}{' '}
          <RouterLink to="/panel/sadakat/program">{translate('Sadakat programından açın')}</RouterLink>
        </Typography>
      )}
      {anyEnabled && !d.smsEnabled && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {translate('SMS gönderimi kapalı; kutlama gönderilemez.')}
        </Typography>
      )}
      {d.items.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {translate('Bugün doğum günü olan üye yok.')}
        </Typography>
      ) : (
        <Box component="ul" aria-label={translate('Bugün doğum günü olan üyeler')} sx={{ m: 0, p: 0 }}>
          {d.items.map((x) => (
            <SendRow key={x.memberId} x={x} enabled={!!enabledOf.get(x.businessId)} smsEnabled={d.smsEnabled} showBusiness={multi} />
          ))}
        </Box>
      )}
    </SectionCard>
  );
}
