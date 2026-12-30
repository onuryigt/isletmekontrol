/** API anahtarının veri izinleri ve anahtar yenileme (docs/sozlesme/dis-olay-bildirimi.md, 4 ve 5). */
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormGroup,
  FormHelperText,
  FormLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import type { ApiKeyList, ApiKeyScope, CreatedApiKey, DataApiKey } from '../../../api/types';
import { ErrorAlert } from '../../../components/common';
import { t as translate, tx } from '../../../i18n';
import { dayEdge } from '../../../lib/apiAccess';
import { fmtDateTime } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { useAccountMutation, useOnce } from '../../../lib/queries';
import { answerLost } from '../../../lib/safePost';
import { useAccess } from '../../../lib/session';

interface Group {
  key: string;
  label: string;
  /** Yalnız okuma ve yazma anahtarına verilir. */
  write?: boolean;
  hint?: string;
  /** Sunucunun bu izni tanıdığını söyleyen bayrak. */
  flag: keyof Pick<ApiKeyList, 'acceptsDataGroups' | 'acceptsCatalogGroups' | 'acceptsOrderGroups' | 'acceptsTicketCancel' | 'acceptsPurchases' | 'acceptsStaffWrite' | 'acceptsPosActivity' | 'acceptsTransfers'>;
  /** Bu izin olmadan işe yaramaz. */
  needs?: string;
}

const GROUPS: Group[] = [
  { key: 'SALES', label: tx('Satışlar'), flag: 'acceptsDataGroups' },
  { key: 'STAFF', label: tx('Personel, vardiya ve giriş-çıkış'), flag: 'acceptsDataGroups' },
  { key: 'STOCK', label: tx('Stok bakiyeleri'), flag: 'acceptsDataGroups' },
  { key: 'CATALOG', label: tx('Ürün ve fiyatları okur'), flag: 'acceptsCatalogGroups' },
  { key: 'PURCHASES', label: tx('Satın alma siparişlerini okur, durumunu yazar'), hint: tx('Tedarikçi adı ve alış fiyatları bu programa açılır. Durum yazmak için okuma ve yazma yetkisi gerekir.'), flag: 'acceptsPurchases' },
  { key: 'TRANSFERS', label: tx('Depo transferlerini okur, teslim alır'), hint: tx('Teslim alma stoğu değiştirir ve sizin yetkinizle çalışır. Teslim almak ve e-irsaliye numarası yazmak için okuma ve yazma yetkisi gerekir.'), flag: 'acceptsTransfers' },
  { key: 'POS_ACTIVITY', label: tx('Kasa ve adisyon hareketlerini okur'), hint: tx('İşi yapan personelin adı da görülür.'), flag: 'acceptsPosActivity' },
  { key: 'CATALOG_WRITE', label: tx('Ürün, seçenek ve fiyat yazar'), hint: tx('Şube seçerseniz yalnız o şubenin fiyatını ve satış durumunu yazar.'), write: true, flag: 'acceptsCatalogGroups' },
  { key: 'CUSTOMERS_WRITE', label: tx('Müşteri açar ve bulur'), write: true, flag: 'acceptsOrderGroups' },
  { key: 'ORDERS_WRITE', label: tx('Paket siparişi açar'), write: true, flag: 'acceptsOrderGroups' },
  { key: 'TICKETS_WRITE', label: tx('Adisyon açar, ürün ve not ekler'), write: true, flag: 'acceptsOrderGroups' },
  { key: 'TICKETS_PAY', label: tx('Adisyonu öder ve kapatır'), hint: tx('Dış programın bildirdiği nakit ve kart satışa ve gün sonuna yazılır.'), write: true, flag: 'acceptsOrderGroups', needs: 'TICKETS_WRITE' },
  { key: 'TICKETS_CANCEL', label: tx('Adisyonu iptal eder'), hint: tx('Yalnız ödemesi alınmamış adisyonu.'), write: true, flag: 'acceptsTicketCancel', needs: 'TICKETS_WRITE' },
  { key: 'STAFF_WRITE', label: tx('Kasa personeli ekler ve günceller'), hint: tx('Anahtar sizin yetkinizle çalışır; yetkiniz alınırsa yazma durur.'), write: true, flag: 'acceptsStaffWrite' },
];

/** Şubeye kayıt açan izinler. */
const ORDER_WRITES = ['ORDERS_WRITE', 'TICKETS_WRITE', 'TICKETS_PAY', 'TICKETS_CANCEL'];

/** Listede anahtarın izinleri; eski sunucuda ve POS okuma anahtarında boş. */
export function groupsText(k: Pick<DataApiKey, 'scope' | 'dataGroups'>): string {
  if (k.scope === 'POS_READ' || k.dataGroups === undefined) return '';
  if (!k.dataGroups) return translate('Satış, personel ve stok');
  return k.dataGroups.map((g) => { const x = GROUPS.find((y) => y.key === g); return x ? translate(x.label) : g; }).join(', ');
}

/** Seçim gönderilebilir hâle getirilir: yazma yetkisi kalktıysa yazma izinleri düşer. `null`: hazır küme, alan gönderilmez. */
export function sentGroups(picked: string[] | null, scope: ApiKeyScope): string[] | null {
  if (!picked || scope === 'POS_READ') return null;
  return GROUPS.filter((g) => picked.includes(g.key) && (!g.write || scope === 'READ_WRITE')).map((g) => g.key);
}

/** `allBranches`: anahtar şubeyle sınırlanmadı; sipariş ve adisyon yazma izninde uyarılır. */
export function GroupsField({ list, scope, value, onChange, allBranches }: { list: ApiKeyList; scope: ApiKeyScope; value: string[] | null; onChange(v: string[] | null): void; allBranches: boolean }) {
  const { data: access } = useAccess();
  if (!list.acceptsDataGroups || scope === 'POS_READ') return null;
  const shown = GROUPS.filter((g) => list[g.flag] && (!g.write || scope === 'READ_WRITE'));
  const sent = sentGroups(value, scope) ?? [];
  const mayStaff = can(access, 'MEMBER_MANAGE') && can(access, 'POS_MANAGE');
  const toggle = (g: Group) => {
    const v = value ?? [];
    if (!v.includes(g.key)) onChange([...v, g.key, ...(g.needs && !v.includes(g.needs) ? [g.needs] : [])]);
    else onChange(v.filter((x) => x !== g.key && GROUPS.find((y) => y.key === x)?.needs !== g.key));
  };
  return (
    <FormControl component="fieldset" error={!!value && !sent.length}>
      <FormLabel component="legend">{translate('Hangi verilere erişsin?')}</FormLabel>
      <RadioGroup value={value ? 'pick' : 'base'} onChange={(e) => onChange(e.target.value === 'pick' ? [] : null)}>
        <FormControlLabel value="base" control={<Radio />} label={translate('Satış, personel ve stok')} />
        <FormControlLabel value="pick" control={<Radio />} label={translate('Kendim seçeyim')} />
      </RadioGroup>
      {value && (
        <FormGroup sx={{ pl: { xs: 0, sm: 4 } }}>
          {shown.map((g) => {
            const closed = g.key === 'STAFF_WRITE' && !mayStaff;
            const hint = closed ? tx('Bu izni yalnız kişileri ve satış ekranını yönetebilen biri verebilir.') : g.hint;
            return <FormControlLabel
              key={g.key}
              sx={{ alignItems: 'flex-start', '& .MuiFormControlLabel-label': { pt: 1 } }}
              control={<Checkbox checked={value.includes(g.key)} disabled={closed} onChange={() => toggle(g)} />}
              label={<>
                {translate(g.label)}
                {hint && <Typography variant="caption" color="text.secondary" component="span" sx={{ display: 'block' }}>{translate(hint)}</Typography>}
              </>}
            />;
          })}
          {!sent.length && <FormHelperText>{translate('En az bir veri seçin.')}</FormHelperText>}
        </FormGroup>
      )}
      {allBranches && sent.some((k) => ORDER_WRITES.includes(k)) && <Alert severity="warning" sx={{ mt: 1 }}>{translate('Şube seçmezseniz bu anahtar bütün şubelere sipariş ve adisyon yazabilir.')}</Alert>}
    </FormControl>
  );
}

/** Alanın değeri: `keep` dokunulmadı, `now` hemen engeller, sayı o kadar gün izler. */
export type Monitor = 'keep' | 'now' | '7' | '14' | '30';
export const monitorBody = (v: Monitor): { monitorDays?: number | null } => (v === 'keep' ? {} : { monitorDays: v === 'now' ? null : Number(v) });

/** İzin dışı okuma ve dolan tavan engellensin mi, önce yalnız kayda mı düşsün. */
export function MonitorField({ list, until, value, onChange }: { list?: ApiKeyList; until?: string | null; value: Monitor; onChange(v: Monitor): void }) {
  if (!list?.acceptsMonitoring) return null;
  const watching = value === 'keep' ? !!until : value !== 'now';
  return (
    <TextField
      select
      label={translate('İzin dışı istek gelince')}
      value={!until && value === 'now' ? 'keep' : value}
      onChange={(e) => onChange(e.target.value as Monitor)}
      helperText={watching
        ? translate('Kapalı veriyi okuyan ve günlük tavanı aşan istek geçer, Kullanım bölümünde nedeniyle görünür. Yazma istekleri ve şube sınırı izleme sırasında da engellenir. Süre bitince engelleme kendiliğinden başlar.')
        : translate('Yeni sınırların programı bozup bozmayacağını görmek için önce yalnız izleyebilirsiniz.')}
    >
      <MenuItem value="keep">{until ? translate('{tarih} anına kadar yalnız izle', { tarih: fmtDateTime(until) }) : translate('Hemen engelle')}</MenuItem>
      {until && <MenuItem value="now">{translate('Hemen engelle')}</MenuItem>}
      {(['7', '14', '30'] as const).map((n) => <MenuItem key={n} value={n}>{translate('{n} gün yalnız izle', { n })}</MenuItem>)}
    </TextField>
  );
}

const CLOSE_HOURS = [24, 72, 168, 720, 0];

export function RotateKeyDialog({ apiKey, onClose, onDone }: { apiKey: DataApiKey; onClose(): void; onDone(k: CreatedApiKey, oldClosesAt: string): void }) {
  const [hours, setHours] = useState(24);
  const [expiry, setExpiry] = useState<'same' | 'none' | 'day'>('same');
  const [day, setDay] = useState('');
  const until = expiry === 'day' ? dayEdge(day, 'end') : null;
  const rotate = useAccountMutation<void, CreatedApiKey & { old: { closesAt: string } }>(
    (a) => a.post(`/api-access/keys/${apiKey.id}/rotate`, { closeOldAt: new Date(Date.now() + hours * 3_600_000 - (hours === 720 ? 60_000 : 0)).toISOString(), ...(expiry === 'same' ? {} : { expiresAt: until }) }),
    ['api-keys', 'api-usage', 'api-requests'],
  );
  const rotateOnce = useOnce(rotate);
  const unsure = !!rotate.error && answerLost(rotate.error);
  return (
    <Dialog open onClose={() => !rotate.isPending && onClose()} maxWidth="xs" fullWidth>
      <DialogTitle>{translate('Anahtarı yenile')}</DialogTitle>
      <DialogContent>
        {unsure
          ? <Alert severity="warning">{translate('Yanıt alınamadı, anahtar yenilenmiş olabilir. Yeni anahtar bir daha gösterilemez: listede yeni satır varsa onu iptal edip yeni bir anahtar oluşturun.')}</Alert>
          : <ErrorAlert error={rotate.error} />}
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">{translate('"{ad}" ile aynı yetki, şube ve sınırlarla yeni bir anahtar açılır. Seçtiğiniz süre boyunca ikisi de çalışır; bu sürede programa yeni anahtarı girin.', { ad: apiKey.name })}</Typography>
          <TextField select label={translate('Eski anahtar ne zaman kapansın?')} value={hours} onChange={(e) => setHours(Number(e.target.value))}>
            {CLOSE_HOURS.map((h) => (
              <MenuItem key={h} value={h}>{h === 0 ? translate('Hemen') : h < 48 ? translate('{n} saat sonra', { n: h }) : translate('{n} gün sonra', { n: h / 24 })}</MenuItem>
            ))}
          </TextField>
          {hours === 0 && <Alert severity="warning">{translate('Yeni anahtar girilene kadar programın istekleri reddedilir.')}</Alert>}
          <TextField select label={translate('Yeni anahtarın son kullanma tarihi')} value={expiry} onChange={(e) => setExpiry(e.target.value as typeof expiry)}>
            <MenuItem value="same">{apiKey.expiresAt ? translate('Eskisiyle aynı: {tarih}', { tarih: fmtDateTime(apiKey.expiresAt) }) : translate('Eskisiyle aynı: süresiz')}</MenuItem>
            {apiKey.expiresAt && <MenuItem value="none">{translate('Süresiz')}</MenuItem>}
            <MenuItem value="day">{translate('Tarih seç')}</MenuItem>
          </TextField>
          {expiry === 'day' && <TextField type="date" label={translate('Son kullanma günü')} value={day} onChange={(e) => setDay(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={rotate.isPending}>{unsure ? translate('Kapat') : translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={rotate.isPending || unsure || (expiry === 'day' && !until)} onClick={() => rotateOnce(undefined, (r) => onDone(r, r.old.closesAt))}>{translate('Yenile|anahtar')}</Button>
      </DialogActions>
    </Dialog>
  );
}
