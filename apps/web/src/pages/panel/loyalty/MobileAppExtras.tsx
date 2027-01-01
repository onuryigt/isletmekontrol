/**
 * Müşteri uygulaması paneli ikinci tur sekmeleri: otomatik bildirimler, hediye kataloğu ve
 * kasada teslim kodu, şube bilgisi ve uygulama siparişleri. Değerlendirmeler AppRatings, rapor AppReport dosyasındadır.
 */
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { kurusOf } from '../../../lib/finance';
import { fmtDateTime, fmtMoney, fmtNumber } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { unitLabel, useLoyaltyCurrency } from '../../../lib/loyaltyCurrency';
import { t as translate, tx } from '../../../i18n';
import type { Features } from './appAdmin';
import { AppImageField } from './AppMedia';
import { PushResult } from './PushResult';

const KEYS = ['mobile-catalog', 'mobile-ratings', 'mobile-auto', 'mobile-branches', 'mobile-orders', 'mobile-reports', 'mobile-auto-log'];
const DAYS = [tx('Pazar'), tx('Pazartesi'), tx('Salı'), tx('Çarşamba'), tx('Perşembe'), tx('Cuma'), tx('Cumartesi')];

function useAdmin<T>(key: string, path: string, businessId: string, extra: Record<string, string> = {}) {
  const { api, accountId } = useSession();
  const qs = new URLSearchParams({ businessId, ...extra }).toString();
  return useQuery({ queryKey: [key, accountId, qs], queryFn: () => api.get<T>(`${path}?${qs}`), enabled: !!businessId });
}
const unitOf = (type: string | undefined, n: number, currency?: string) => (type === 'STAMP' ? translate('{n} damga', { n: fmtNumber(n) }) : translate('{tutar} puan', { tutar: fmtMoney(n, currency) }));
const toPoints = (type: string | undefined, v: string) => (type === 'STAMP' ? Math.round(Number(v)) || 0 : (kurusOf(v) ?? 0));
const fromPoints = (type: string | undefined, n: number) => (type === 'STAMP' ? String(n) : (n / 100).toString());

// ---------- Hediye kataloğu ----------

interface Product { id: string; name: string; description: string | null; imageUrl: string | null; points: number; stock: number | null; perMemberLimit: number | null; validDays: number; minVisits: number; sortOrder: number; active: boolean; issued: number; redeemed: number; menuItemId?: string | null }
interface Redemption { id: string; productName: string; points: number; code: string; status: 'ISSUED' | 'REDEEMED' | 'CANCELLED' | 'EXPIRED'; expiresAt: string; closedAt: string | null; closedByName: string | null; memberName: string; createdAt: string }
const RED_LABEL: Record<Redemption['status'], string> = { ISSUED: tx('Açık'), REDEEMED: tx('Teslim edildi'), CANCELLED: tx('İptal (iade)'), EXPIRED: tx('Süresi doldu (iade)') };

function ProductDialog({ businessId, type, initial, onClose }: { businessId: string; type?: string; initial: Product | null; onClose(): void }) {
  const currency = useLoyaltyCurrency();
  const [f, setF] = useState({
    name: initial?.name ?? '', description: initial?.description ?? '', imageUrl: initial?.imageUrl ?? '', points: initial ? fromPoints(type, initial.points) : '',
    stock: initial?.stock?.toString() ?? '', limit: initial?.perMemberLimit?.toString() ?? '', validDays: String(initial?.validDays ?? 30), minVisits: String(initial?.minVisits ?? 0), active: initial?.active ?? true,
    menuItemId: initial?.menuItemId ?? '',
  });
  const items = useAdmin<{ items: { id: string; name: string }[] }>('mobile-menu-items', '/mobile-admin/menu-items', businessId);
  const save = useAccountMutation((api, body: unknown) => (initial ? api.patch(`/mobile-admin/catalog/${initial.id}?businessId=${businessId}`, body) : api.post(`/mobile-admin/catalog?businessId=${businessId}`, body)), KEYS);
  const points = toPoints(type, f.points);
  const body = { name: f.name.trim(), description: f.description.trim() || null, imageUrl: f.imageUrl.trim() || null, points, stock: f.stock === '' ? null : Number(f.stock), perMemberLimit: f.limit === '' ? null : Number(f.limit), validDays: Number(f.validDays) || 30, minVisits: Number(f.minVisits) || 0, active: f.active, menuItemId: f.menuItemId || null };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{initial ? translate('Hediyeyi düzenle') : translate('Yeni hediye')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField required label={translate('Ad')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} slotProps={{ htmlInput: { maxLength: 80 } }} />
          <TextField label={translate('Açıklama')} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} slotProps={{ htmlInput: { maxLength: 300 } }} />
          <TextField label={translate('Görsel bağlantısı (https)')} value={f.imageUrl} onChange={(e) => setF({ ...f, imageUrl: e.target.value })} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField required label={type === 'STAMP' ? translate('Damga') : unitLabel(translate('Puan (TL)'), currency)} value={f.points} onChange={(e) => setF({ ...f, points: e.target.value })} inputMode="decimal" />
            <TextField label={translate('Stok (boş: sınırsız)')} value={f.stock} onChange={(e) => setF({ ...f, stock: e.target.value })} inputMode="numeric" />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label={translate('Üye başına en çok')} value={f.limit} onChange={(e) => setF({ ...f, limit: e.target.value })} inputMode="numeric" />
            <TextField label={translate('Kod geçerliliği (gün)')} value={f.validDays} onChange={(e) => setF({ ...f, validDays: e.target.value })} inputMode="numeric" />
            <TextField label={translate('En az ziyaret')} value={f.minVisits} onChange={(e) => setF({ ...f, minVisits: e.target.value })} inputMode="numeric" helperText={translate('Sadık üyeye özel hediye')} />
          </Stack>
          <TextField select label={translate('Satış ekranı ürünü')} value={f.menuItemId} onChange={(e) => setF({ ...f, menuItemId: e.target.value })} helperText={translate('Kasiyer kodu adisyonda girince bu ürün ikram (0 TL) olarak eklenir. Boşsa kod yalnız panelden teslim edilir.')} slotProps={{ htmlInput: { 'data-tour': 'k-mobil-hediye-urun' } }}>
            <MenuItem value="">{translate('Bağlı değil')}</MenuItem>
            {(items.data?.items ?? []).map((i) => <MenuItem key={i.id} value={i.id}>{i.name}</MenuItem>)}
          </TextField>
          <FormControlLabel control={<Switch checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />} label={translate('Katalogda göster')} />
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={!body.name || points <= 0 || save.isPending} onClick={() => save.mutate(body, { onSuccess: onClose })}>{translate('Kaydet')}</Button>
      </DialogActions>
    </Dialog>
  );
}

export function CatalogTab({ businessId, type }: { businessId: string; type?: string }) {
  const currency = useLoyaltyCurrency();
  const q = useAdmin<{ products: Product[]; redemptions: Redemption[] }>('mobile-catalog', '/mobile-admin/catalog', businessId);
  const [edit, setEdit] = useState<Product | null | 'new'>(null);
  const [code, setCode] = useState('');
  const redeem = useAccountMutation((api, c: string) => api.post<{ productName: string; memberName: string }>('/mobile-admin/redeem', { businessId, code: c }), KEYS);
  const remove = useAccountMutation((api, id: string) => api.delete(`/mobile-admin/catalog/${id}?businessId=${businessId}`), KEYS);
  if (type === 'DISCOUNT') return <Alert severity="info">{translate('İndirim programında hediye kataloğu yok; puan ya da damga programında açılır.')}</Alert>;
  return (
    <Stack spacing={2}>
      <SectionCard title={translate('Kasada teslim kodu')} subtitle={translate('Müşteri uygulamada aldığı hediyenin 6 haneli kodunu gösterir; kodu yazıp teslim edin. Süresi dolan kodun puanı üyeye kendiliğinden iade edilir.')}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} data-tour="k-mobil-teslim">
          <TextField label={translate('Teslim kodu')} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" slotProps={{ htmlInput: { style: { fontSize: 24, letterSpacing: 6 } } }} />
          <Button variant="contained" disabled={code.length !== 6 || redeem.isPending} onClick={() => redeem.mutate(code, { onSuccess: () => setCode('') })}>{translate('Teslim et')}</Button>
        </Stack>
        {redeem.data && <Alert severity="success" sx={{ mt: 1 }}>{translate('{urun} teslim edildi · {uye}', { urun: redeem.data.productName, uye: redeem.data.memberName })}</Alert>}
        <ErrorAlert error={redeem.error} />
      </SectionCard>
      <SectionCard title={translate('Hediye kataloğu')} subtitle={translate('Üyeler puanla alır; stok, üye başına sınır ve ziyaret eşiği koyabilirsiniz.')} action={<Button variant="contained" onClick={() => setEdit('new')}>{translate('Hediye ekle')}</Button>}>
        <Box data-tour="k-mobil-katalog">
          {q.isPending ? <Loading /> : <ErrorAlert error={q.error ?? remove.error} />}
          {q.data && (q.data.products.length === 0 ? <EmptyState title={translate('Katalog boş')} text={translate('İlk hediyeyi ekleyin (ör. bedava kahve).')} /> : (
            <ResponsiveTable label={translate('Hediye kataloğu')} rows={q.data.products} rowKey={(r) => r.id} card={(r) => ({ title: r.name, subtitle: r.description ?? undefined, amount: unitOf(type, r.points, currency), badge: <StatusBadge status={r.active ? 'ontrack' : 'locked'} label={r.active ? translate('Yayında') : translate('Kapalı|anahtar')} />, fields: [{ label: translate('Stok'), value: r.stock ?? 'Sınırsız' }, { label: translate('Açık / teslim'), value: `${r.issued} / ${r.redeemed}` }, r.minVisits > 0 && { label: translate('Ziyaret eşiği'), value: r.minVisits }], actions: <><Button size="small" onClick={() => setEdit(r)}>{translate('Düzenle')}</Button><Button size="small" color="error" onClick={() => remove.mutate(r.id)}>{translate('Kaldır')}</Button></> })}>
              <Table size="small" aria-label={translate('Hediye kataloğu')}>
                <TableHead><TableRow><TableCell>{translate('Hediye')}</TableCell><TableCell align="right">{translate('Bedel')}</TableCell><TableCell align="right">{translate('Stok')}</TableCell><TableCell align="right">{translate('Açık|durum')}</TableCell><TableCell align="right">{translate('Teslim|hediye')}</TableCell><TableCell>{translate('Durum')}</TableCell><TableCell align="right">{translate('İşlem|eylem')}</TableCell></TableRow></TableHead>
                <TableBody>{q.data.products.map((r) => <TableRow key={r.id}><TableCell>{r.name}{r.minVisits > 0 ? translate(' · {n}+ ziyaret', { n: fmtNumber(r.minVisits) }) : ''}</TableCell><TableCell align="right">{unitOf(type, r.points, currency)}</TableCell><TableCell align="right">{r.stock ?? '∞'}</TableCell><TableCell align="right">{r.issued}</TableCell><TableCell align="right">{r.redeemed}</TableCell><TableCell>{r.active ? translate('Yayında') : translate('Kapalı|anahtar')}</TableCell><TableCell align="right"><Button size="small" onClick={() => setEdit(r)}>{translate('Düzenle')}</Button><Button size="small" color="error" onClick={() => remove.mutate(r.id)}>{translate('Kaldır')}</Button></TableCell></TableRow>)}</TableBody>
              </Table>
            </ResponsiveTable>
          ))}
        </Box>
      </SectionCard>
      {q.data && q.data.redemptions.length > 0 && (
        <ResponsiveTable label={translate('Hediye kodları')} rows={q.data.redemptions} rowKey={(r) => r.id} card={(r) => ({ title: `${r.productName} · ${r.memberName}`, subtitle: fmtDateTime(r.createdAt), amount: unitOf(type, r.points, currency), badge: <StatusBadge status={r.status === 'REDEEMED' ? 'ahead' : r.status === 'ISSUED' ? 'info' : 'behind'} label={translate(RED_LABEL[r.status])} />, fields: [{ label: translate('Kod'), value: r.code }, { label: translate('Son gün'), value: fmtDateTime(r.expiresAt) }, !!r.closedByName && { label: translate('Kapatan'), value: r.closedByName }] })}>
          <Table size="small" aria-label={translate('Hediye kodları')}>
            <TableHead><TableRow><TableCell>{translate('Zaman')}</TableCell><TableCell>{translate('Üye')}</TableCell><TableCell>{translate('Hediye')}</TableCell><TableCell>{translate('Kod')}</TableCell><TableCell>{translate('Durum')}</TableCell><TableCell>{translate('Son gün')}</TableCell></TableRow></TableHead>
            <TableBody>{q.data.redemptions.map((r) => <TableRow key={r.id}><TableCell>{fmtDateTime(r.createdAt)}</TableCell><TableCell>{r.memberName}</TableCell><TableCell>{r.productName}</TableCell><TableCell>{r.code}</TableCell><TableCell>{translate(RED_LABEL[r.status])}{r.closedByName ? ` · ${r.closedByName}` : ''}</TableCell><TableCell>{fmtDateTime(r.expiresAt)}</TableCell></TableRow>)}</TableBody>
          </Table>
        </ResponsiveTable>
      )}
      {edit && <ProductDialog businessId={businessId} type={type} initial={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </Stack>
  );
}

// ---------- Otomatik bildirimler ----------

type AutoKind = 'WELCOME' | 'BIRTHDAY' | 'INACTIVE' | 'EXPIRING';
interface AutoRule { id: string | null; kind: AutoKind; active: boolean; days: number; title: string; body: string; bonusPoints: number; sendHour: number; lastRunOn: string | null; sent30: number }
const AUTO_LABEL: Record<AutoKind, { title: string; days: string; hint: string }> = {
  WELCOME: { title: tx('Hoş geldin'), days: tx('Kaç gün içinde'), hint: tx('Kural açıldıktan sonra üye olana, bildirimi açınca bir kez gider. Eski üyelere gitmez.') },
  BIRTHDAY: { title: tx('Doğum günü'), days: '', hint: tx('Üyenin uygulamaya girdiği doğum gününde gider; isterseniz karta hediye puan da yazılır.') },
  INACTIVE: { title: tx('Şu kadar gündür gelmeyen'), days: tx('Gün'), hint: tx('Son ziyaretinden bu kadar gün geçen üyeye bir kez gider.') },
  EXPIRING: { title: tx('Puanı sona erecek'), days: tx('Kaç gün kala'), hint: tx('Puanı süre dolumuyla silinecek üyeye önceden hatırlatır.') },
};

function AutoRuleCard({ businessId, type, rule, expiryDays, results }: { businessId: string; type?: string; rule: AutoRule; expiryDays: number | null; results: boolean }) {
  const [result, setResult] = useState(false);
  const currency = useLoyaltyCurrency();
  const [f, setF] = useState({ active: rule.active, days: String(rule.days), title: rule.title, body: rule.body, bonus: fromPoints(type, rule.bonusPoints), hour: rule.sendHour });
  const save = useAccountMutation((api, body: unknown) => api.put(`/mobile-admin/auto-rules/${rule.kind}?businessId=${businessId}`, body), KEYS);
  const l = AUTO_LABEL[rule.kind];
  return (
    <SectionCard title={translate(l.title)} subtitle={translate('{aciklama} Son 30 günde {n} bildirim.', { aciklama: translate(l.hint), n: fmtNumber(rule.sent30) })}>
      <Stack spacing={1.5}>
        {rule.kind === 'EXPIRING' && !expiryDays && <Alert severity="warning">{translate('Programda puan süresi tanımlı değil; bu kural için önce sadakat ayarlarından süre girin.')}</Alert>}
        <FormControlLabel control={<Switch checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />} label={translate('Açık|anahtar')} />
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          {rule.kind !== 'BIRTHDAY' && <TextField label={translate(l.days)} helperText={rule.kind === 'WELCOME' ? translate('Üyelikten sonra en çok 30 gün') : undefined} error={rule.kind === 'WELCOME' && Number(f.days) > 30} value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} inputMode="numeric" />}
          <TextField select label={translate('Gönderim saati')} value={f.hour} onChange={(e) => setF({ ...f, hour: Number(e.target.value) })} sx={{ minWidth: 140 }}>
            {Array.from({ length: 14 }, (_, i) => i + 8).map((h) => <MenuItem key={h} value={h}>{String(h).padStart(2, '0')}:00</MenuItem>)}
          </TextField>
          {rule.kind === 'BIRTHDAY' && type !== 'DISCOUNT' && <TextField label={type === 'STAMP' ? translate('Hediye damga') : unitLabel(translate('Hediye puan (TL)'), currency)} value={f.bonus} onChange={(e) => setF({ ...f, bonus: e.target.value })} inputMode="decimal" />}
        </Stack>
        <TextField label={translate('Başlık')} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} helperText={translate('{ad} üyenin adıyla değişir')} slotProps={{ htmlInput: { maxLength: 80 } }} />
        <TextField label={translate('Metin')} multiline minRows={2} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} slotProps={{ htmlInput: { maxLength: 200 } }} />
        {save.isSuccess && <Alert severity="success">{translate('Kaydedildi.')}</Alert>}
        <ErrorAlert error={save.error} />
        <Box><Button variant="contained" disabled={!f.title.trim() || !f.body.trim() || (rule.kind === 'WELCOME' && Number(f.days) > 30) || save.isPending} onClick={() => save.mutate({ active: f.active, days: Number(f.days) || 1, title: f.title, body: f.body, bonusPoints: rule.kind === 'BIRTHDAY' ? toPoints(type, f.bonus) : 0, sendHour: f.hour })}>{translate('Kaydet')}</Button></Box>
        {results && rule.id && (result ? <PushResult businessId={businessId} path={`/mobile-admin/auto-rules/${rule.kind}/result`} />
          : <Box><Button sx={{ minHeight: 44 }} onClick={() => setResult(true)}>{translate('Sonucunu göster')}</Button></Box>)}
      </Stack>
    </SectionCard>
  );
}

export function AutoRulesTab({ businessId, type, loyalty = false }: { businessId: string; type?: string; /** Üye harcamasını görebilir. */ loyalty?: boolean }) {
  const q = useAdmin<{ expiryDays: number | null; weeklyCap: number; results?: boolean; items: AutoRule[]; welcome?: AutoRule }>('mobile-auto', '/mobile-admin/auto-rules', businessId);
  const log = useAdmin<{ items: { id: string; memberName: string; ruleKind: string | null; status: string; openedAt: string | null; createdAt: string }[] }>('mobile-auto-log', '/mobile-admin/deliveries', businessId, { kind: 'AUTO' });
  if (q.isPending) return <Loading />;
  if (!q.data) return <ErrorAlert error={q.error} />;
  return (
    <Stack spacing={2} data-tour="k-mobil-otomatik">
      <Alert severity="info">{translate('Kurallar her gün işletmenin saatiyle seçtiğiniz saatte bir kez çalışır (21:00\'den sonra gönderilmez). Aynı üyeye haftada en çok {n} otomatik bildirim gider; üye uygulamadan kapatabilir.', { n: fmtNumber(q.data.weeklyCap) })}</Alert>
      {[...(q.data.welcome ? [q.data.welcome] : []), ...q.data.items].map((r) => <AutoRuleCard key={r.kind} businessId={businessId} type={type} rule={r} expiryDays={q.data.expiryDays} results={loyalty && !!q.data.results} />)}
      {log.data && log.data.items.length > 0 && (
        <ResponsiveTable label={translate('Otomatik gönderim kaydı')} rows={log.data.items} rowKey={(r) => r.id} card={(r) => ({ title: r.memberName, subtitle: fmtDateTime(r.createdAt), fields: [{ label: translate('Kural'), value: r.ruleKind ? translate(AUTO_LABEL[r.ruleKind as AutoKind]?.title ?? r.ruleKind) : '–' }, { label: translate('Açıldı'), value: r.openedAt ? fmtDateTime(r.openedAt) : '–' }] })}>
          <Table size="small" aria-label={translate('Otomatik gönderim kaydı')}>
            <TableHead><TableRow><TableCell>{translate('Zaman')}</TableCell><TableCell>{translate('Üye')}</TableCell><TableCell>{translate('Kural')}</TableCell><TableCell>{translate('Açıldı')}</TableCell></TableRow></TableHead>
            <TableBody>{log.data.items.map((r) => <TableRow key={r.id}><TableCell>{fmtDateTime(r.createdAt)}</TableCell><TableCell>{r.memberName}</TableCell><TableCell>{r.ruleKind ? translate(AUTO_LABEL[r.ruleKind as AutoKind]?.title ?? r.ruleKind) : '–'}</TableCell><TableCell>{r.openedAt ? fmtDateTime(r.openedAt) : '–'}</TableCell></TableRow>)}</TableBody>
          </Table>
        </ResponsiveTable>
      )}
    </Stack>
  );
}

// ---------- Şubeler ----------

interface BranchRow { id: string; name: string; address: string | null; hours: { day: number; open: string; close: string }[]; phone: string | null; note: string | null; visible: boolean; directionsUrl: string | null; appName?: string | null; appAddress?: string | null; imageUrl?: string | null; reviewUrl?: string | null }

function BranchDialog({ businessId, branch, features, onClose }: { businessId: string; branch: BranchRow; features?: Features; onClose(): void }) {
  const [app, setApp] = useState({ appName: branch.appName ?? '', appAddress: branch.appAddress ?? '', imageUrl: branch.imageUrl ?? '', reviewUrl: branch.reviewUrl ?? '' });
  const [uploading, setUploading] = useState(false);
  const [days, setDays] = useState(() => DAYS.map((_, d) => { const h = branch.hours.find((x) => x.day === d); return { on: !!h, open: h?.open ?? '09:00', close: h?.close ?? '22:00' }; }));
  const [phone, setPhone] = useState(branch.phone ?? '');
  const [note, setNote] = useState(branch.note ?? '');
  const [visible, setVisible] = useState(branch.visible);
  const save = useAccountMutation((api, body: unknown) => api.put(`/mobile-admin/branches/${branch.id}?businessId=${businessId}`, body), KEYS);
  const hours = days.flatMap((d, day) => (d.on ? [{ day, open: d.open, close: d.close }] : []));
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{branch.name}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ mt: 1 }}>
          {DAYS.map((name, d) => (
            <Stack key={name} direction="row" spacing={1} alignItems="center">
              <FormControlLabel sx={{ minWidth: 130 }} control={<Checkbox checked={days[d]!.on} onChange={(e) => setDays(days.map((x, i) => (i === d ? { ...x, on: e.target.checked } : x)))} />} label={translate(name)} />
              <TextField size="small" type="time" label={translate('Açılış')} disabled={!days[d]!.on} value={days[d]!.open} onChange={(e) => setDays(days.map((x, i) => (i === d ? { ...x, open: e.target.value } : x)))} />
              <TextField size="small" type="time" label={translate('Kapanış')} disabled={!days[d]!.on} value={days[d]!.close} onChange={(e) => setDays(days.map((x, i) => (i === d ? { ...x, close: e.target.value } : x)))} />
            </Stack>
          ))}
          <Typography variant="caption" color="text.secondary">{translate('Gece yarısını geçen kapanış (ör. 18:00-02:00) olduğu gibi girilir.')}</Typography>
          {features?.branchInfo && (
            <>
              <TextField label={translate('Uygulamadaki adı')} placeholder={branch.name} value={app.appName} onChange={(e) => setApp({ ...app, appName: e.target.value })} helperText={translate('Boşsa şubenin kendi adı görünür.')} slotProps={{ htmlInput: { maxLength: 80 }, inputLabel: { shrink: true } }} />
              <TextField label={translate('Uygulamadaki adresi')} placeholder={branch.address ?? undefined} value={app.appAddress} onChange={(e) => setApp({ ...app, appAddress: e.target.value })} helperText={translate('Boşsa şubenin kendi adresi görünür.')} slotProps={{ htmlInput: { maxLength: 300 }, inputLabel: { shrink: true } }} />
              <AppImageField upload={!!features.files} businessId={businessId} onBusy={setUploading} label={translate('Şube fotoğrafı')} value={app.imageUrl} onChange={(v) => setApp((x) => ({ ...x, imageUrl: v }))} />
              <TextField label={translate('Google yorum bağlantısı')} placeholder="https://g.page/…" value={app.reviewUrl} onChange={(e) => setApp({ ...app, reviewUrl: e.target.value })} helperText={translate('Yazarsanız uygulamada "Yorum yaz" düğmesi çıkar. Yalnız Google adresi olur.')} slotProps={{ htmlInput: { maxLength: 1000 } }} />
            </>
          )}
          <TextField label={translate('Telefon')} value={phone} onChange={(e) => setPhone(e.target.value)} />
          <TextField label={translate('Not (ör. otopark var)')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
          <FormControlLabel control={<Switch checked={visible} onChange={(e) => setVisible(e.target.checked)} />} label={translate('Uygulamada göster')} />
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>{translate('Vazgeç')}</Button><Button variant="contained" disabled={save.isPending || uploading} onClick={() => save.mutate({ hours, phone: phone || null, note: note || null, visible, ...(features?.branchInfo ? Object.fromEntries(Object.entries(app).map(([k, v]) => [k, v.trim() || null])) : {}) }, { onSuccess: onClose })}>{translate('Kaydet')}</Button></DialogActions>
    </Dialog>
  );
}

export function BranchesTab({ businessId, features }: { businessId: string; features?: Features }) {
  const q = useAdmin<{ items: BranchRow[] }>('mobile-branches', '/mobile-admin/branches', businessId);
  const [edit, setEdit] = useState<BranchRow | null>(null);
  if (q.isPending) return <Loading />;
  if (!q.data) return <ErrorAlert error={q.error} />;
  const hoursText = (r: BranchRow) => (r.hours.length ? r.hours.map((h) => `${translate(DAYS[h.day]!).slice(0, 3)} ${h.open}-${h.close}`).join(', ') : translate('Saat girilmedi'));
  return (
    <Stack spacing={2} data-tour="k-mobil-subeler">
      <Alert severity="info">{translate('Uygulamada şube listesi adres, çalışma saati, “şu an açık mı / kaç dakika sonra kapanıyor”, yol tarifi ve telefonla görünür. Adres ve konum şube ayarlarından gelir.')}</Alert>
      <ResponsiveTable label={translate('Şubeler')} rows={q.data.items} rowKey={(r) => r.id} card={(r) => ({ title: r.appName ?? r.name, subtitle: r.appAddress ?? r.address ?? translate('Adres yok'), badge: <StatusBadge status={r.visible ? 'ontrack' : 'locked'} label={r.visible ? translate('Görünür') : translate('Gizli')} />, fields: [{ label: translate('Saatler'), value: hoursText(r) }, !!r.phone && { label: translate('Telefon'), value: r.phone }], actions: <Button size="small" onClick={() => setEdit(r)}>{translate('Düzenle')}</Button> })}>
        <Table size="small" aria-label={translate('Şubeler')}>
          <TableHead><TableRow><TableCell>{translate('Şube')}</TableCell><TableCell>{translate('Adres')}</TableCell><TableCell>{translate('Saatler')}</TableCell><TableCell>{translate('Telefon')}</TableCell><TableCell>{translate('Görünür')}</TableCell><TableCell align="right">{translate('İşlem')}</TableCell></TableRow></TableHead>
          <TableBody>{q.data.items.map((r) => <TableRow key={r.id}><TableCell>{r.appName ?? r.name}{r.appName && r.appName !== r.name ? ` (${r.name})` : ''}</TableCell><TableCell>{r.appAddress ?? r.address ?? '–'}</TableCell><TableCell>{hoursText(r)}</TableCell><TableCell>{r.phone ?? '–'}</TableCell><TableCell>{r.visible ? translate('Evet') : translate('Hayır')}</TableCell><TableCell align="right"><Button size="small" onClick={() => setEdit(r)}>{translate('Düzenle')}</Button></TableCell></TableRow>)}</TableBody>
        </Table>
      </ResponsiveTable>
      {edit && <BranchDialog businessId={businessId} branch={edit} features={features} onClose={() => setEdit(null)} />}
    </Stack>
  );
}

// ---------- Uygulama siparişleri ----------

interface OrderRow { id: string; memberName: string; branchName: string; ticketNumber: number | null; ticketStatus: string | null; total: number | null; payMode: 'CASHIER' | 'APP'; cardLinked: boolean; createdAt: string }

export function OrdersTab({ businessId }: { businessId: string }) {
  const currency = useLoyaltyCurrency();
  const q = useAdmin<{ items: OrderRow[] }>('mobile-orders', '/mobile-admin/orders', businessId);
  if (q.isPending) return <Loading />;
  if (!q.data) return <ErrorAlert error={q.error} />;
  return (
    <Stack spacing={2}>
      <Alert severity="info">{translate('Uygulamadan verilen masa siparişleri mevcut QR menü akışından geçer (gelen kutusu, mutfak, adisyon aynı). Üyenin kartı adisyona kendiliğinden yazılır; puan hesap kapanınca işler.')}</Alert>
      {q.data.items.length === 0 ? <EmptyState title={translate('Uygulama siparişi yok')} /> : (
        <ResponsiveTable label={translate('Uygulama siparişleri')} rows={q.data.items} rowKey={(r) => r.id} card={(r) => ({ title: r.memberName, subtitle: `${fmtDateTime(r.createdAt)} · ${r.branchName}`, amount: r.total !== null ? fmtMoney(r.total, currency) : undefined, fields: [{ label: translate('Adisyon'), value: r.ticketNumber ?? '–' }, { label: translate('Ödeme'), value: r.payMode === 'APP' ? translate('Uygulamadan') : translate('Kasada') }, { label: translate('Kart'), value: r.cardLinked ? 'Bağlı' : 'Bağlanamadı' }] })}>
          <Table size="small" aria-label={translate('Uygulama siparişleri')}>
            <TableHead><TableRow><TableCell>{translate('Zaman')}</TableCell><TableCell>{translate('Üye')}</TableCell><TableCell>{translate('Şube')}</TableCell><TableCell>{translate('Adisyon')}</TableCell><TableCell align="right">{translate('Tutar')}</TableCell><TableCell>{translate('Ödeme')}</TableCell><TableCell>{translate('Kart')}</TableCell></TableRow></TableHead>
            <TableBody>{q.data.items.map((r) => <TableRow key={r.id}><TableCell>{fmtDateTime(r.createdAt)}</TableCell><TableCell>{r.memberName}</TableCell><TableCell>{r.branchName}</TableCell><TableCell>{r.ticketNumber ?? '–'}</TableCell><TableCell align="right">{r.total !== null ? fmtMoney(r.total, currency) : '–'}</TableCell><TableCell>{r.payMode === 'APP' ? translate('Uygulamadan') : translate('Kasada')}</TableCell><TableCell>{r.cardLinked ? translate('Bağlı') : translate('Bağlanamadı')}</TableCell></TableRow>)}</TableBody>
          </Table>
        </ResponsiveTable>
      )}
    </Stack>
  );
}
