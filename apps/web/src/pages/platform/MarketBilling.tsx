import { Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  Stack, Switch, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError } from '../../api/client';
import { ErrorAlert, Loading } from '../../components/common';
import { marketPath } from './marketPricing';
import { usePlatform, usePlatformQuery } from './platformApi';

type Seller = {
  name: string; taxId: string; taxOffice: string; address: string; district: string; city: string; email: string; website: string;
  postalCode: string | null; phone: string | null; mersisNo: string | null; tradeRegistryNo: string | null;
};
type Provider = { provider: string; enabled: boolean; testMode: boolean };
type Settings = {
  revision: number; updatedAt: string | null; source: 'panel' | 'environment' | 'missing'; seller: Seller | null;
  readiness?: { legalDraft: boolean; terminal: 'none' | 'fake'; fiscal: 'none' | 'fake' };
  payments: Provider; invoices: Provider; renewalMinutes: number; jobsMinutes: number; checkoutOpen: boolean;
};
const path = marketPath + '/billing';
const sources = { panel: 'Panel', environment: 'Sunucu ayarı', missing: 'Eksik' };
const fields: { key: keyof Seller; label: string; min?: number; max: number; pattern?: RegExp; hint?: string }[] = [
  { key: 'name', label: 'Ticari unvan', min: 2, max: 200 },
  { key: 'taxId', label: 'VKN veya TCKN', min: 10, max: 11, pattern: /^\d{10,11}$/, hint: '10 veya 11 rakam' },
  { key: 'taxOffice', label: 'Vergi dairesi', min: 2, max: 120 },
  { key: 'address', label: 'Açık adres', min: 5, max: 500 },
  { key: 'city', label: 'İl', min: 2, max: 120 },
  { key: 'district', label: 'İlçe', min: 2, max: 120 },
  { key: 'email', label: 'Fatura e-postası', min: 3, max: 254, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  { key: 'website', label: 'Web sitesi', min: 8, max: 255, pattern: /^https?:\/\/\S+$/i, hint: 'https:// ile başlayan adres' },
  { key: 'postalCode', label: 'Posta kodu', max: 5, pattern: /^\d{5}$/, hint: '5 rakam' },
  { key: 'phone', label: 'Telefon', max: 25, pattern: /^[+\d ()-]{7,25}$/ },
  { key: 'mersisNo', label: 'MERSİS numarası', max: 16, pattern: /^\d{16}$/, hint: '16 rakam' },
  { key: 'tradeRegistryNo', label: 'Ticaret sicil numarası', max: 60 },
];

function channel(label: string, p: Provider) {
  return <Chip size="small" variant="outlined" color={!p.enabled ? 'warning' : p.testMode ? 'info' : 'default'}
    label={label + ' · ' + p.provider + ' · ' + (!p.enabled ? 'Kapalı' : p.testMode ? 'Test' : 'Canlı ayar · işlem doğrulanmadı')} />;
}

function ReleaseChecks({ data }: { data: Settings }) {
  const checks = data.readiness;
  if (!checks) return <Alert severity="warning">Satış kontrolleri alınamadı. Raporu yenileyin.</Alert>;
  const tasks = [
    !data.checkoutOpen && 'Yeni abonelik kabulü kapalı.',
    checks.legalDraft && 'Kullanım koşulları ve KVKK aydınlatma metni taslak. Yayımdan önce hukuk incelemesi gerekiyor.',
    (!data.payments.enabled || data.payments.testMode) && 'Gerçek abonelik tahsilatı bağlı değil.',
    !data.seller && 'Fatura kesmeden önce satıcı bilgilerini tamamlayın.',
    (!data.invoices.enabled || data.invoices.testMode) && 'Otomatik resmî fatura gönderimi yok. Manuel düzenleme sürecini doğrulayın.',
    !data.renewalMinutes && 'Otomatik yenileme kontrolü kapalı.',
    !data.jobsMinutes && 'Fatura ve bildirim işlerinin zamanlayıcısını kontrol edin.',
  ].filter((task): task is string => typeof task === 'string');
  return <Box component="details" sx={{ bgcolor:'action.hover', borderRadius:2, px:2, py:1 }}>
    <Typography component="summary" sx={{ cursor:'pointer', fontWeight:700, py:1 }}>
      Satış öncesi kontroller · {tasks.length ? tasks.length + ' abonelik konusu açık' : 'İşlem doğrulaması gerekli'}
    </Typography>
    {tasks.length > 0 && <Box component="ul" sx={{ mt:1, pl:2.5 }}>
      {tasks.map(task => <Typography key={task} component="li" variant="body2" sx={{ mb:0.75 }}>{task}</Typography>)}
    </Box>}
    <Typography variant="body2" fontWeight={700}>Şube kasası</Typography>
    <Typography variant="body2" sx={{ mt:0.5, mb:1 }}>
      Kart terminali · {checks.terminal === 'fake' ? 'Simülasyon' : 'Entegre sürücü yok'}.
      {' '}ÖKC · {checks.fiscal === 'fake' ? 'Simülasyon' : 'Entegre sürücü yok'}.
      {' '}Hesaplar bölümünde şubenin kasa raporunu açın. Fiziksel çıktıyı, iade ve banka sonuçlarını gün sonuyla karşılaştırın.
    </Typography>
    <Typography variant="caption" color="text.secondary">
      Ayarlar canlı işlem kanıtı sağlamaz. Bu kontrol para çekmez ve cihazlara komut göndermez.
    </Typography>
  </Box>;
}

export function MarketBilling() {
  const query = usePlatformQuery<Settings>(['market-billing'], path);
  const [editing, edit] = useState<Settings | null>(null);
  const [notice, setNotice] = useState('');
  if (query.isPending) return <Loading rows={1} />;
  if (!query.data) return <ErrorAlert error={query.error} />;
  const data = query.data;
  return <Card variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
    <Stack gap={1.5}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
        <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          <Typography component="h2" variant="h6">Tahsilat ve faturalama</Typography>
          <Typography variant="body2" color="text.secondary">
            {data.seller?.name ?? 'Satıcı bilgileri tanımlanmamış'} · {sources[data.source]}
          </Typography>
        </Box>
        <Stack direction="row" flexWrap="wrap" gap={1}>
          <Button disabled={query.isFetching} onClick={() => void query.refetch()}>Durumu yenile</Button>
          <Button variant="outlined" disabled={query.isError || query.isPaused || query.isFetching} onClick={() => { edit(data); setNotice(''); }}>Fatura ve satış ayarları</Button>
        </Stack>
      </Stack>
      <Stack direction="row" flexWrap="wrap" gap={1}>
        <Chip size="small" color={data.checkoutOpen ? 'default' : 'warning'}
          label={'Yeni abonelik · ' + (data.checkoutOpen ? 'Açık' : 'Kapalı')} />
        {channel('Ödeme', data.payments)}{channel('Fatura', data.invoices)}
      </Stack>
      <Typography variant="caption" color="text.secondary">
        Yenileme kontrolü {data.renewalMinutes ? data.renewalMinutes + " dk" : "kapalı"} · İşlem kuyruğu {data.jobsMinutes ? data.jobsMinutes + " dk" : "kapalı"} · Sağlayıcı bağlantıları sunucudan yönetilir.
      </Typography>
      {query.isError || query.isPaused
        ? <Alert severity="warning">Güncel durum doğrulanamadı. Yeniden kontrol edin.</Alert>
        : <ReleaseChecks data={data} />}
      {notice && <Alert severity="success" onClose={() => setNotice('')}>{notice}</Alert>}
      <ErrorAlert error={query.error} />
    </Stack>
    {editing && <BillingDialog initial={editing} stale={data.revision !== editing.revision} refresh={() => void query.refetch()}
      close={() => edit(null)} saved={() => { edit(null); setNotice('Fatura ve satış ayarları kaydedildi.'); }} />}
  </Card>;
}

function BillingDialog({ initial, stale, refresh, close, saved }: {
  initial: Settings; stale: boolean; refresh(): void; close(): void; saved(): void;
}) {
  const client = usePlatform();
  const cache = useQueryClient();
  const [checkoutOpen, setCheckoutOpen] = useState(initial.checkoutOpen);
  const [override, setOverride] = useState(initial.source === 'panel');
  const [values, setValues] = useState<Partial<Seller>>(initial.seller ?? {});
  const [reason, setReason] = useState('');
  const [review, setReview] = useState(false);
  const changes: string[] = [];
  const seller: Partial<Seller> = {};
  const invalid = new Set<string>();
  if (checkoutOpen !== initial.checkoutOpen) changes.push('Yeni abonelikler ' + (checkoutOpen ? 'açılacak.' : 'kapatılacak.'));
  if (override !== (initial.source === 'panel')) changes.push(override ? 'Paneldeki satıcı bilgileri kullanılacak.' :
    'Paneldeki satıcı kaydı kaldırılacak. Sunucuda satıcı bilgileri yoksa faturalar düzenlenemeyebilir.');
  if (override) for (const f of fields) {
    const value = values[f.key]?.trim() ?? '';
    if (value.length < (f.min ?? 0) || value.length > f.max || (value && f.pattern && !f.pattern.test(value))) invalid.add(f.key);
    Object.assign(seller, { [f.key]: value || null });
    if (value !== (initial.seller?.[f.key] ?? '')) changes.push(f.label + ' • ' + (value || 'Kaldırılacak'));
  }
  const save = useMutation({
    retry: false,
    mutationFn: () => client.put<Settings>(path, { revision: initial.revision, checkoutOpen, seller: override ? seller : null, reason: reason.trim() }),
    onSuccess: async result => {
      await cache.cancelQueries({ queryKey: ['platform', 'market-billing'] });
      cache.setQueryData(['platform', 'market-billing'], result);
      void cache.invalidateQueries({ queryKey: ['billing'] });
      saved();
    },
    onError: error => { if (error instanceof ApiError && error.status === 409) refresh(); },
  });
  const conflict = stale || (save.error instanceof ApiError && save.error.status === 409);
  const blocked = conflict || save.isPending || !!invalid.size || !changes.length || reason.trim().length < 12;
  return <Dialog open fullWidth maxWidth="sm" onClose={() => { if (!save.isPending) close(); }}>
    <DialogTitle>{review ? 'Yayımlanacak ayarlar' : 'Fatura ve satış ayarları'}</DialogTitle>
    <DialogContent dividers>
      <Stack gap={2}>
        <Alert severity="info">Satıcı bilgileri yeni faturalarda kullanılır. Yeni abonelikleri kapatmak mevcut aboneliklerin yenilemelerini ve paket değişikliklerini durdurmaz.</Alert>
        {review ? <>
          {changes.map(line => <Typography key={line} sx={{ overflowWrap: 'anywhere' }}>{line}</Typography>)}
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>Gerekçe • {reason}</Typography>
        </> : <>
          <FormControlLabel control={<Switch checked={checkoutOpen} onChange={e => setCheckoutOpen(e.target.checked)} />} label="Yeni abonelik kabul et" />
          <FormControlLabel control={<Switch checked={override} onChange={e => setOverride(e.target.checked)} />} label="Satıcı bilgilerini bu panelden yönet" />
          {(override || initial.source === 'environment') && <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2,minmax(0,1fr))' }, gap: 2 }}>
            {fields.map(f => <TextField key={f.key} size="small" disabled={!override} required={!!f.min} label={f.label}
              sx={{ gridColumn: f.key === 'name' || f.key === 'address' ? '1 / -1' : undefined }}
              slotProps={{ htmlInput: { maxLength: f.max } }} value={values[f.key] ?? ''} multiline={f.key === 'address'}
              onChange={e => setValues({ ...values, [f.key]: e.target.value })} helperText={f.hint}
              error={!!values[f.key] && invalid.has(f.key)} />)}
          </Box>}
          {override && !!invalid.size && <Typography variant="body2" color="error">
            Kontrol edin • {fields.filter(f => invalid.has(f.key)).map(f => f.label).join(', ')}
          </Typography>}
          <TextField label="Ayar değişikliği gerekçesi" multiline minRows={2} value={reason} onChange={e => setReason(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 300 } }} helperText="İşlem kaydı için en az 12 karakter yazın." />
        </>}
        {conflict && <Alert severity="warning">Ayarlar değişti. Pencereyi kapatıp güncel bilgileri kontrol edin.</Alert>}
        <ErrorAlert error={save.error} />
      </Stack>
    </DialogContent>
    <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
      <Button disabled={save.isPending} onClick={close}>Vazgeç</Button>
      {review && <Button disabled={save.isPending} onClick={() => setReview(false)}>Geri dön</Button>}
      <Button variant="contained" disabled={blocked} onClick={() => review ? save.mutate() : setReview(true)}>
        {review ? 'Ayarları yayımla' : 'Ayarları incele'}
      </Button>
    </DialogActions>
  </Dialog>;
}
