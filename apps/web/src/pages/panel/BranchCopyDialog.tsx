import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Stack,
  Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';

import { ApiError } from '../../api/client';
import type { Branch } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { t, tx } from '../../i18n';
import { fmtNumber } from '../../lib/format';
import { can } from '../../lib/permissions';
import { pinRemovedText, retryIfBusy } from '../../lib/pinBusy';
import { POS_PATHS } from '../../lib/posPanel';
import { useAccountMutation, useAccountQuery } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { BranchError, branchBody, validateBranch, type BranchForm } from './BranchesPage';
import { BranchFields } from './BranchFields';

const PARTS = ['FLOOR', 'STATIONS', 'PRICES', 'HOURS', 'RECEIPTS', 'DELIVERY', 'DEVICES'] as const;
type Part = (typeof PARTS)[number];
type Counts = { areas: number; tables: number; stations: number; prices: number; channelPrices: number; routes?: number; optionPrices?: number; priceLists?: number; workingDays?: number; specialDays?: number; receipts?: number; receiptsSkipped?: number; deliveryZones?: number; deliverySettings?: number; printers?: number; terminals?: number; drawers?: number; printersWithoutAddress?: number };
type Person = { membershipId: string; name: string | null; roleName?: string };

export interface BranchCopyPreview {
  source: { id: string; name: string; businessId: string };
  copies: Counts;
  shared: { stations: number; profiles: number };
  scheduledPrices: number;
  /** Eski sunucu son bölümleri bilmez; anahtarı olmayan bölüm gösterilmez ve gönderilmez. */
  canCopy: Partial<Record<Part, boolean>>;
  capacity: { active: number; limit: number | null; full: boolean };
  members: (Person & { canCopy: boolean; reason: string | null; message: string | null })[];
}

export interface BranchCopyResult {
  branch: { id: string; name: string };
  copied: Counts;
  shared: { stations: number; profiles: number };
  scheduledPrices: number;
  stations: { from: string; id: string; name: string }[];
  members: { added: (Person & { pinRemoved?: boolean })[]; skipped: (Person & { reason: string; message: string | null })[] };
}

const PART_LABEL: Record<Part, string> = { FLOOR: tx('Salon bölümleri ve masalar'), STATIONS: tx('Şubeye özel istasyonlar'), PRICES: tx('Şube fiyatları'), HOURS: tx('Çalışma saatleri ve özel günler'), RECEIPTS: tx('Şubeye özel fiş tasarımları'), DELIVERY: tx('Paket servis ayarları ve bölgeleri'), DEVICES: tx('Yazıcılar, kasalar ve cihazlar') };
/** Bir istekte en çok bu kadar kişi eklenir. */
const MAX_MEMBERS = 200;

/** Bölümün sayıları, "Masa: 24" biçiminde: çoğul eki her dilde doğru kalır. */
function counts(part: Part, c: Counts): string {
  const rows: Record<Part, [string, number | undefined][]> = {
    FLOOR: [[t('Bölüm'), c.areas], [t('Masa'), c.tables]],
    STATIONS: [[t('İstasyon'), c.stations], [t('Yönlendirme'), c.routes]],
    PRICES: [[t('Ürün fiyatı'), c.prices], [t('Kanal fiyatı'), c.channelPrices], [t('Seçenek fiyatı'), c.optionPrices], [t('Fiyat listesi'), c.priceLists]],
    HOURS: [[t('Gün'), c.workingDays], [t('Özel gün'), c.specialDays]],
    RECEIPTS: [[t('Tasarım'), c.receipts]],
    DELIVERY: [[t('Teslimat bölgesi'), c.deliveryZones]],
    DEVICES: [[t('Yazıcı'), c.printers], [t('Kasa'), c.drawers], [t('Cihaz'), c.terminals]],
  };
  return rows[part].filter(([, n]) => n !== undefined).map(([label, n]) => `${label}: ${fmtNumber(n!)}`).join(' · ');
}

const moved = (part: Part, c: Counts) => {
  const total = (...n: (number | undefined)[]) => n.reduce<number>((a, x) => a + (x ?? 0), 0);
  return { FLOOR: total(c.areas, c.tables), STATIONS: c.stations, PRICES: total(c.prices, c.channelPrices, c.optionPrices, c.priceLists), HOURS: total(c.workingDays, c.specialDays),
    RECEIPTS: total(c.receipts, c.receiptsSkipped), DELIVERY: total(c.deliveryZones, c.deliverySettings), DEVICES: total(c.printers, c.terminals, c.drawers) }[part] > 0;
};

/** Bir şubenin salonunu, istasyonlarını, fiyatlarını ve seçilen kişileri yeni bir şubeye taşır. */
export function BranchCopyDialog({ source, owner, onClose }: { source: Branch; owner: boolean; onClose(): void }) {
  const cache = useQueryClient();
  const form = useAccountQuery<BranchCopyPreview>('branch-copy', `/branches/${source.id}/copy`, true, [source.id]);
  const data = form.data;
  const [f, setF] = useState<BranchForm>({ businessId: source.businessId, name: '', address: '', city: '', district: '', latitude: '', longitude: '', geofenceRadiusM: source.geofenceRadiusM?.toString() ?? '100' });
  const [off, setOff] = useState<Part[]>([]);
  const [people, setPeople] = useState<string[]>([]);
  const [touched, setTouched] = useState(false);
  const [lost, setLost] = useState(false);
  const errors = validateBranch(f);
  const parts = PARTS.filter((p) => data?.canCopy[p] && !off.includes(p));
  const save = useAccountMutation<void, BranchCopyResult>(
    (api) => {
      const { businessId: _, ...branch } = branchBody(f, false) as ReturnType<typeof branchBody> & { businessId?: string };
      return api.post(`/branches/${source.id}/copy`, { ...branch, parts, memberIds: people });
    },
    ['branches', 'access', 'members', 'billing'],
  );
  const busy = save.isPending;
  const close = () => !busy && onClose();
  const send = () =>
    save.mutate(undefined, {
      onError: (e) => {
        // Yanıt kaybolduysa şube açılmış olabilir; liste her durumda gerçeği gösterir.
        if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) setLost(true);
        void cache.invalidateQueries({ queryKey: ['branches'] });
        if (e instanceof ApiError && ['BRANCH_LIMIT', 'BRANCH_COPY_FORBIDDEN', 'MEMBER_CHANGED'].includes(e.code ?? '')) void form.refetch();
      },
    });

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(errors).length || busy || !data) return;
    send();
  }

  if (save.data) return <CopyResult result={save.data} parts={parts} onClose={onClose} />;

  const selectable = data?.members.filter((m) => m.canCopy).slice(0, MAX_MEMBERS) ?? [];
  const all = selectable.length > 0 && selectable.every((m) => people.includes(m.membershipId));
  const nameTaken = save.error instanceof ApiError && save.error.code === 'BRANCH_NAME_TAKEN';
  return (
    <Dialog open onClose={close} fullWidth maxWidth="sm" aria-labelledby="sube-kopya-baslik">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="sube-kopya-baslik">{t('{sube} şubesini kopyala', { sube: source.name })}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={form.error} />
          {form.isPending ? (
            <Loading />
          ) : (
            data && (
              <Stack spacing={2} sx={{ pt: 1 }}>
                {data.capacity.full && (
                  <Alert
                    severity="warning"
                    action={owner ? <Button color="inherit" size="small" component={Link} to="/panel/abonelik">{t('Aboneliğe git')}</Button> : undefined}
                  >
                    {t('Şube sınırı dolu ({acik}/{sinir}). Yeni şube açılamaz.', { acik: data.capacity.active, sinir: data.capacity.limit ?? '' })}
                  </Alert>
                )}
                <BranchFields f={f} setF={setF} error={(k) => (touched ? errors[k] : undefined)} places disabled={busy} />

                <Box component="fieldset" sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
                  <Typography component="legend" variant="subtitle1" fontWeight={700}>{t('Taşınacaklar')}</Typography>
                  {PARTS.filter((p) => p in data.canCopy).map((p) => {
                    const allowed = data.canCopy[p];
                    return (
                      <Box key={p} sx={{ py: 0.5 }}>
                        <FormControlLabel
                          label={t(PART_LABEL[p])}
                          control={<Checkbox checked={parts.includes(p)} disabled={!allowed || busy} onChange={(_, on) => setOff((cur) => (on ? cur.filter((x) => x !== p) : [...cur, p]))} />}
                        />
                        <Typography variant="body2" color="text.secondary" sx={{ paddingInlineStart: 4 }}>
                          {allowed ? counts(p, data.copies) : p === 'HOURS' ? t('Bunu taşımak için şubeyi düzenleme yetkisi gerekir.') : t('Bunu taşımak için satış ekranını yönetme yetkisi gerekir.')}
                        </Typography>
                      </Box>
                    );
                  })}
                  {data.shared.stations + data.shared.profiles > 0 && (
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                      {t('İşletme geneli istasyonlar ve cihaz profilleri yeni şubede kendiliğinden geçerlidir.')}
                    </Typography>
                  )}
                  {data.scheduledPrices > 0 && parts.includes('PRICES') && (
                    <Alert severity="info" sx={{ mt: 1 }}>{t('İleri tarihli fiyat değişiklikleri taşınmaz: {n}', { n: fmtNumber(data.scheduledPrices) })}</Alert>
                  )}
                </Box>

                {data.members.length > 0 && (
                  <Box component="fieldset" sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
                    <Typography component="legend" variant="subtitle1" fontWeight={700}>{t('Yeni şubede de çalışacak kişiler')}</Typography>
                    <Typography variant="body2" color="text.secondary">{t('Seçtikleriniz aynı rolle yeni şubeye eklenir, eski şubesinde de kalır.')}</Typography>
                    {selectable.length > 1 && (
                      <FormControlLabel
                        label={t('Tümünü seç')}
                        control={<Checkbox checked={all} indeterminate={!all && people.length > 0} disabled={busy} onChange={() => setPeople(all ? [] : selectable.map((m) => m.membershipId))} />}
                      />
                    )}
                    {data.members.map((m) => {
                      const on = people.includes(m.membershipId);
                      return (
                        <Box key={m.membershipId}>
                          <FormControlLabel
                            label={[m.name, m.roleName].filter(Boolean).join(' · ')}
                            control={
                              <Checkbox
                                checked={on}
                                disabled={!m.canCopy || busy || (!on && people.length >= MAX_MEMBERS)}
                                onChange={() => setPeople((cur) => (on ? cur.filter((id) => id !== m.membershipId) : [...cur, m.membershipId]))}
                              />
                            }
                          />
                          {!m.canCopy && m.message && <Typography variant="body2" color="text.secondary" sx={{ paddingInlineStart: 4 }}>{m.message}</Typography>}
                        </Box>
                      );
                    })}
                  </Box>
                )}
                <Typography variant="body2" color="text.secondary">
                  {parts.includes('DEVICES')
                    ? t('Kuryeler, platform bağlantıları ve QR menü taşınmaz. Yeni şubede ağ yazıcılarının adresini yazar, cihazları eşleştirirsiniz. {sube} değişmez.', { sube: source.name })
                    : 'DELIVERY' in data.canCopy
                    ? t('Yazıcılar, kasalar, cihazlar, kuryeler, platform bağlantıları ve QR menü taşınmaz. {sube} değişmez.', { sube: source.name })
                    : t('Yazıcılar, kasalar, cihazlar, çalışma saatleri ve paket servis ayarları taşınmaz. {sube} değişmez.', { sube: source.name })}
                </Typography>
              </Stack>
            )
          )}
          {save.error && (
            <Box sx={{ mt: 2 }} role="presentation">
              {retryIfBusy(save.error, send) ? <ErrorAlert error={save.error} onRetry={send} /> : <BranchError error={save.error} owner={owner} />}
              {lost && <Alert severity="warning">{nameTaken ? t('Önceki denemeniz şubeyi açmış olabilir. Pencereyi kapatıp şube listesine bakın.') : t('Yanıt alınamadı, şube açılmış olabilir. Yeniden denemeden önce şube listesine bakın.')}</Alert>}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={close} disabled={busy}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={busy || !data || data.capacity.full}>{busy ? t('Kopyalanıyor') : t('Şubeyi aç')}</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function CopyResult({ result, parts, onClose }: { result: BranchCopyResult; parts: Part[]; onClose(): void }) {
  const { added, skipped } = result.members;
  const pos = can(useAccess().data, 'POS_MANAGE');
  const devices = moved('DEVICES', result.copied);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="sube-kopya-sonuc">
      <DialogTitle id="sube-kopya-sonuc">{t('{sube} şubesi açıldı', { sube: result.branch.name })}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          {parts.filter((p) => moved(p, result.copied)).map((p) => (
            <Box key={p}>
              <Typography fontWeight={700}>{t(PART_LABEL[p])}</Typography>
              <Typography variant="body2" color="text.secondary">{counts(p, result.copied)}</Typography>
              {p === 'RECEIPTS' && !!result.copied.receiptsSkipped && <Typography variant="body2">{t('İstasyonu taşınmadığı için atlanan tasarım: {n}', { n: fmtNumber(result.copied.receiptsSkipped) })}</Typography>}
              {p === 'STATIONS' && result.stations.map((s) => <Typography key={s.id} variant="body2">{t('{eski} yeni şubede "{yeni}" adını aldı.', { eski: s.from, yeni: s.name })}</Typography>)}
            </Box>
          ))}
          {result.scheduledPrices > 0 && parts.includes('PRICES') && <Alert severity="info">{t('İleri tarihli fiyat değişiklikleri taşınmadı: {n}', { n: fmtNumber(result.scheduledPrices) })}</Alert>}
          {added.length > 0 && (
            <Box>
              <Typography fontWeight={700}>{t('Eklenen kişiler')}</Typography>
              {added.map((m) => <Typography key={m.membershipId} variant="body2">{[m.name, m.roleName].filter(Boolean).join(' · ')}</Typography>)}
            </Box>
          )}
          {added.filter((m) => m.pinRemoved).map((m) => <Alert key={m.membershipId} severity="warning">{pinRemovedText(m.name ?? '')}</Alert>)}
          {skipped.length > 0 && (
            <Alert severity="warning">
              <Typography variant="body2" fontWeight={700}>{t('Eklenemeyen kişiler')}</Typography>
              {skipped.map((m) => <Typography key={m.membershipId} variant="body2">{[m.name, m.message].filter(Boolean).join(': ')}</Typography>)}
            </Alert>
          )}
          {!!result.copied.printersWithoutAddress && <Alert severity="info">{t('Adresi yazılacak ağ yazıcısı: {n}. Adres yazılana kadar bu yazıcılar basmaz.', { n: fmtNumber(result.copied.printersWithoutAddress) })}</Alert>}
          {pos && <Typography variant="body2">{devices ? t('Sırada cihazları yeni şubede eşleştirmek var.') : t('Sırada yeni şubenin yazıcılarını ve kasalarını eklemek var.')}</Typography>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        {pos && <Button component={Link} to="/panel/satis-ekrani/yazicilar">{devices ? t('Yazıcılara git') : t('Yazıcıları ekle')}</Button>}
        {pos && <Button component={Link} to={POS_PATHS.terminals}>{devices ? t('Cihazları eşleştir') : t('Kasaları ekle')}</Button>}
        <Button variant="contained" onClick={onClose}>{t('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}
