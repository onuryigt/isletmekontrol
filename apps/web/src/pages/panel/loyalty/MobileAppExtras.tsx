/**
 * Müşteri uygulaması paneli ikinci tur sekmeleri: otomatik bildirimler, hediye kataloğu ve
 * kasada teslim kodu, değerlendirmeler, şube bilgisi, uygulama siparişleri ve raporlar.
 */
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, MenuItem, Rating, Stack, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { kurusOf } from '../../../lib/finance';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';

const KEYS = ['mobile-catalog', 'mobile-ratings', 'mobile-auto', 'mobile-branches', 'mobile-orders', 'mobile-reports', 'mobile-auto-log'];
const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];

function useAdmin<T>(key: string, path: string, businessId: string, extra: Record<string, string> = {}) {
  const { api, accountId } = useSession();
  const qs = new URLSearchParams({ businessId, ...extra }).toString();
  return useQuery({ queryKey: [key, accountId, qs], queryFn: () => api.get<T>(`${path}?${qs}`), enabled: !!businessId });
}
const unitOf = (type: string | undefined, n: number) => (type === 'STAMP' ? `${n} damga` : fmtMoney(n) + ' puan');
const toPoints = (type: string | undefined, v: string) => (type === 'STAMP' ? Math.round(Number(v)) || 0 : (kurusOf(v) ?? 0));
const fromPoints = (type: string | undefined, n: number) => (type === 'STAMP' ? String(n) : (n / 100).toString());

// ---------- Hediye kataloğu ----------

interface Product { id: string; name: string; description: string | null; imageUrl: string | null; points: number; stock: number | null; perMemberLimit: number | null; validDays: number; minVisits: number; sortOrder: number; active: boolean; issued: number; redeemed: number; menuItemId?: string | null }
interface Redemption { id: string; productName: string; points: number; code: string; status: 'ISSUED' | 'REDEEMED' | 'CANCELLED' | 'EXPIRED'; expiresAt: string; closedAt: string | null; closedByName: string | null; memberName: string; createdAt: string }
const RED_LABEL: Record<Redemption['status'], string> = { ISSUED: 'Açık', REDEEMED: 'Teslim edildi', CANCELLED: 'İptal (iade)', EXPIRED: 'Süresi doldu (iade)' };

function ProductDialog({ businessId, type, initial, onClose }: { businessId: string; type?: string; initial: Product | null; onClose(): void }) {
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
      <DialogTitle>{initial ? 'Hediyeyi düzenle' : 'Yeni hediye'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField required label="Ad" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} slotProps={{ htmlInput: { maxLength: 80 } }} />
          <TextField label="Açıklama" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} slotProps={{ htmlInput: { maxLength: 300 } }} />
          <TextField label="Görsel bağlantısı (https)" value={f.imageUrl} onChange={(e) => setF({ ...f, imageUrl: e.target.value })} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField required label={type === 'STAMP' ? 'Damga' : 'Puan (TL)'} value={f.points} onChange={(e) => setF({ ...f, points: e.target.value })} inputMode="decimal" />
            <TextField label="Stok (boş: sınırsız)" value={f.stock} onChange={(e) => setF({ ...f, stock: e.target.value })} inputMode="numeric" />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label="Üye başına en çok" value={f.limit} onChange={(e) => setF({ ...f, limit: e.target.value })} inputMode="numeric" />
            <TextField label="Kod geçerliliği (gün)" value={f.validDays} onChange={(e) => setF({ ...f, validDays: e.target.value })} inputMode="numeric" />
            <TextField label="En az ziyaret" value={f.minVisits} onChange={(e) => setF({ ...f, minVisits: e.target.value })} inputMode="numeric" helperText="Sadık üyeye özel hediye" />
          </Stack>
          <TextField select label="Satış ekranı ürünü" value={f.menuItemId} onChange={(e) => setF({ ...f, menuItemId: e.target.value })} helperText="Kasiyer kodu adisyonda girince bu ürün ikram (0 TL) olarak eklenir. Boşsa kod yalnız panelden teslim edilir." slotProps={{ htmlInput: { 'data-tour': 'k-mobil-hediye-urun' } }}>
            <MenuItem value="">Bağlı değil</MenuItem>
            {(items.data?.items ?? []).map((i) => <MenuItem key={i.id} value={i.id}>{i.name}</MenuItem>)}
          </TextField>
          <FormControlLabel control={<Switch checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />} label="Katalogda göster" />
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={!body.name || points <= 0 || save.isPending} onClick={() => save.mutate(body, { onSuccess: onClose })}>Kaydet</Button>
      </DialogActions>
    </Dialog>
  );
}

export function CatalogTab({ businessId, type }: { businessId: string; type?: string }) {
  const q = useAdmin<{ products: Product[]; redemptions: Redemption[] }>('mobile-catalog', '/mobile-admin/catalog', businessId);
  const [edit, setEdit] = useState<Product | null | 'new'>(null);
  const [code, setCode] = useState('');
  const redeem = useAccountMutation((api, c: string) => api.post<{ productName: string; memberName: string }>('/mobile-admin/redeem', { businessId, code: c }), KEYS);
  const remove = useAccountMutation((api, id: string) => api.delete(`/mobile-admin/catalog/${id}?businessId=${businessId}`), KEYS);
  if (type === 'DISCOUNT') return <Alert severity="info">İndirim programında hediye kataloğu yok; puan ya da damga programında açılır.</Alert>;
  return (
    <Stack spacing={2}>
      <SectionCard title="Kasada teslim kodu" subtitle="Müşteri uygulamada aldığı hediyenin 6 haneli kodunu gösterir; kodu yazıp teslim edin. Süresi dolan kodun puanı üyeye kendiliğinden iade edilir.">
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} data-tour="k-mobil-teslim">
          <TextField label="Teslim kodu" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" slotProps={{ htmlInput: { style: { fontSize: 24, letterSpacing: 6 } } }} />
          <Button variant="contained" disabled={code.length !== 6 || redeem.isPending} onClick={() => redeem.mutate(code, { onSuccess: () => setCode('') })}>Teslim et</Button>
        </Stack>
        {redeem.data && <Alert severity="success" sx={{ mt: 1 }}>{redeem.data.productName} teslim edildi · {redeem.data.memberName}</Alert>}
        <ErrorAlert error={redeem.error} />
      </SectionCard>
      <SectionCard title="Hediye kataloğu" subtitle="Üyeler puanla alır; stok, üye başına sınır ve ziyaret eşiği koyabilirsiniz." action={<Button variant="contained" onClick={() => setEdit('new')}>Hediye ekle</Button>}>
        <Box data-tour="k-mobil-katalog">
          {q.isPending ? <Loading /> : <ErrorAlert error={q.error ?? remove.error} />}
          {q.data && (q.data.products.length === 0 ? <EmptyState title="Katalog boş" text="İlk hediyeyi ekleyin (ör. bedava kahve)." /> : (
            <ResponsiveTable label="Hediye kataloğu" rows={q.data.products} rowKey={(r) => r.id} card={(r) => ({ title: r.name, subtitle: r.description ?? undefined, amount: unitOf(type, r.points), badge: <StatusBadge status={r.active ? 'ontrack' : 'locked'} label={r.active ? 'Yayında' : 'Kapalı'} />, fields: [{ label: 'Stok', value: r.stock ?? 'Sınırsız' }, { label: 'Açık / teslim', value: `${r.issued} / ${r.redeemed}` }, r.minVisits > 0 && { label: 'Ziyaret eşiği', value: r.minVisits }], actions: <><Button size="small" onClick={() => setEdit(r)}>Düzenle</Button><Button size="small" color="error" onClick={() => remove.mutate(r.id)}>Kaldır</Button></> })}>
              <Table size="small" aria-label="Hediye kataloğu">
                <TableHead><TableRow><TableCell>Hediye</TableCell><TableCell align="right">Bedel</TableCell><TableCell align="right">Stok</TableCell><TableCell align="right">Açık</TableCell><TableCell align="right">Teslim</TableCell><TableCell>Durum</TableCell><TableCell align="right">İşlem</TableCell></TableRow></TableHead>
                <TableBody>{q.data.products.map((r) => <TableRow key={r.id}><TableCell>{r.name}{r.minVisits > 0 ? ` · ${r.minVisits}+ ziyaret` : ''}</TableCell><TableCell align="right">{unitOf(type, r.points)}</TableCell><TableCell align="right">{r.stock ?? '∞'}</TableCell><TableCell align="right">{r.issued}</TableCell><TableCell align="right">{r.redeemed}</TableCell><TableCell>{r.active ? 'Yayında' : 'Kapalı'}</TableCell><TableCell align="right"><Button size="small" onClick={() => setEdit(r)}>Düzenle</Button><Button size="small" color="error" onClick={() => remove.mutate(r.id)}>Kaldır</Button></TableCell></TableRow>)}</TableBody>
              </Table>
            </ResponsiveTable>
          ))}
        </Box>
      </SectionCard>
      {q.data && q.data.redemptions.length > 0 && (
        <ResponsiveTable label="Hediye kodları" rows={q.data.redemptions} rowKey={(r) => r.id} card={(r) => ({ title: `${r.productName} · ${r.memberName}`, subtitle: fmtDateTime(r.createdAt), amount: unitOf(type, r.points), badge: <StatusBadge status={r.status === 'REDEEMED' ? 'ahead' : r.status === 'ISSUED' ? 'info' : 'behind'} label={RED_LABEL[r.status]} />, fields: [{ label: 'Kod', value: r.code }, { label: 'Son gün', value: fmtDateTime(r.expiresAt) }, !!r.closedByName && { label: 'Kapatan', value: r.closedByName }] })}>
          <Table size="small" aria-label="Hediye kodları">
            <TableHead><TableRow><TableCell>Zaman</TableCell><TableCell>Üye</TableCell><TableCell>Hediye</TableCell><TableCell>Kod</TableCell><TableCell>Durum</TableCell><TableCell>Son gün</TableCell></TableRow></TableHead>
            <TableBody>{q.data.redemptions.map((r) => <TableRow key={r.id}><TableCell>{fmtDateTime(r.createdAt)}</TableCell><TableCell>{r.memberName}</TableCell><TableCell>{r.productName}</TableCell><TableCell>{r.code}</TableCell><TableCell>{RED_LABEL[r.status]}{r.closedByName ? ` · ${r.closedByName}` : ''}</TableCell><TableCell>{fmtDateTime(r.expiresAt)}</TableCell></TableRow>)}</TableBody>
          </Table>
        </ResponsiveTable>
      )}
      {edit && <ProductDialog businessId={businessId} type={type} initial={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </Stack>
  );
}

// ---------- Değerlendirmeler ----------

interface RatingRow { id: string; kind: 'VISIT' | 'ORDER'; stars: number; comment: string | null; reply: string | null; repliedAt: string | null; repliedByName: string | null; memberName: string; branchName: string | null; createdAt: string }

export function RatingsTab({ businessId }: { businessId: string }) {
  const q = useAdmin<{ average: number | null; count: number; items: RatingRow[] }>('mobile-ratings', '/mobile-admin/ratings', businessId);
  const [reply, setReply] = useState<RatingRow | null>(null);
  const [text, setText] = useState('');
  const [low, setLow] = useState(false);
  const send = useAccountMutation((api, v: { id: string; reply: string }) => api.post<{ notified: boolean }>(`/mobile-admin/ratings/${v.id}/reply`, { businessId, reply: v.reply }), KEYS);
  if (q.isPending) return <Loading />;
  if (!q.data) return <ErrorAlert error={q.error} />;
  const rows = q.data.items.filter((r) => !low || r.stars <= 2);
  return (
    <Stack spacing={2} data-tour="k-mobil-degerlendirme">
      <Grid container spacing={2}>
        <Grid size={{ xs: 6 }}><StatTile label="Ortalama" value={q.data.average === null ? '–' : q.data.average.toFixed(1)} /></Grid>
        <Grid size={{ xs: 6 }}><StatTile label="Değerlendirme" value={String(q.data.count)} /></Grid>
      </Grid>
      <FormControlLabel control={<Checkbox checked={low} onChange={(e) => setLow(e.target.checked)} />} label="Yalnız 1-2 yıldız" />
      {send.data && <Alert severity="success">Yanıt kaydedildi{send.data.notified ? ' ve üyenin telefonuna bildirim gitti.' : '; üyenin bildirimi kapalı, uygulamada görecek.'}</Alert>}
      {rows.length === 0 ? <EmptyState title="Değerlendirme yok" text="Üyeler ziyaretlerini ve uygulama siparişlerini uygulamada yıldızla değerlendirir." /> : (
        <ResponsiveTable label="Değerlendirmeler" rows={rows} rowKey={(r) => r.id} card={(r) => ({ title: r.memberName, subtitle: `${fmtDateTime(r.createdAt)} · ${r.kind === 'ORDER' ? 'Uygulama siparişi' : 'Ziyaret'}${r.branchName ? ` · ${r.branchName}` : ''}`, badge: <StatusBadge status={r.stars <= 2 ? 'critical' : r.stars >= 4 ? 'ahead' : 'info'} label={`${r.stars} yıldız`} />, fields: [!!r.comment && { label: 'Yorum', value: r.comment }, !!r.reply && { label: 'Yanıt', value: r.reply }], actions: <Button size="small" onClick={() => { setReply(r); setText(r.reply ?? ''); }}>{r.reply ? 'Yanıtı değiştir' : 'Yanıtla'}</Button> })}>
          <Table size="small" aria-label="Değerlendirmeler">
            <TableHead><TableRow><TableCell>Zaman</TableCell><TableCell>Üye</TableCell><TableCell>Puan</TableCell><TableCell>Yorum</TableCell><TableCell>Yanıt</TableCell><TableCell align="right">İşlem</TableCell></TableRow></TableHead>
            <TableBody>{rows.map((r) => <TableRow key={r.id}><TableCell>{fmtDateTime(r.createdAt)}</TableCell><TableCell>{r.memberName}</TableCell><TableCell><Rating value={r.stars} readOnly size="small" /></TableCell><TableCell>{r.comment ?? ''}</TableCell><TableCell>{r.reply ?? ''}</TableCell><TableCell align="right"><Button size="small" onClick={() => { setReply(r); setText(r.reply ?? ''); }}>{r.reply ? 'Yanıtı değiştir' : 'Yanıtla'}</Button></TableCell></TableRow>)}</TableBody>
          </Table>
        </ResponsiveTable>
      )}
      <ErrorAlert error={send.error} />
      {reply && (
        <Dialog open onClose={() => setReply(null)} fullWidth maxWidth="sm">
          <DialogTitle>Yanıt · {reply.memberName}</DialogTitle>
          <DialogContent><TextField fullWidth multiline minRows={3} sx={{ mt: 1 }} label="Yanıt (üyenin telefonuna bildirim olarak gider)" value={text} onChange={(e) => setText(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} /></DialogContent>
          <DialogActions><Button onClick={() => setReply(null)}>Vazgeç</Button><Button variant="contained" disabled={!text.trim() || send.isPending} onClick={() => send.mutate({ id: reply.id, reply: text }, { onSuccess: () => setReply(null) })}>Gönder</Button></DialogActions>
        </Dialog>
      )}
    </Stack>
  );
}

// ---------- Otomatik bildirimler ----------

type AutoKind = 'BIRTHDAY' | 'INACTIVE' | 'EXPIRING';
interface AutoRule { id: string | null; kind: AutoKind; active: boolean; days: number; title: string; body: string; bonusPoints: number; sendHour: number; lastRunOn: string | null; sent30: number }
const AUTO_LABEL: Record<AutoKind, { title: string; days: string; hint: string }> = {
  BIRTHDAY: { title: 'Doğum günü', days: '', hint: 'Üyenin uygulamaya girdiği doğum gününde gider; isterseniz karta hediye puan da yazılır.' },
  INACTIVE: { title: 'Şu kadar gündür gelmeyen', days: 'Gün', hint: 'Son ziyaretinden bu kadar gün geçen üyeye bir kez gider.' },
  EXPIRING: { title: 'Puanı sona erecek', days: 'Kaç gün kala', hint: 'Puanı süre dolumuyla silinecek üyeye önceden hatırlatır.' },
};

function AutoRuleCard({ businessId, type, rule, expiryDays }: { businessId: string; type?: string; rule: AutoRule; expiryDays: number | null }) {
  const [f, setF] = useState({ active: rule.active, days: String(rule.days), title: rule.title, body: rule.body, bonus: fromPoints(type, rule.bonusPoints), hour: rule.sendHour });
  const save = useAccountMutation((api, body: unknown) => api.put(`/mobile-admin/auto-rules/${rule.kind}?businessId=${businessId}`, body), KEYS);
  const l = AUTO_LABEL[rule.kind];
  return (
    <SectionCard title={l.title} subtitle={`${l.hint} Son 30 günde ${rule.sent30} bildirim.`}>
      <Stack spacing={1.5}>
        {rule.kind === 'EXPIRING' && !expiryDays && <Alert severity="warning">Programda puan süresi tanımlı değil; bu kural için önce sadakat ayarlarından süre girin.</Alert>}
        <FormControlLabel control={<Switch checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />} label="Açık" />
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          {rule.kind !== 'BIRTHDAY' && <TextField label={l.days} value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} inputMode="numeric" />}
          <TextField select label="Gönderim saati" value={f.hour} onChange={(e) => setF({ ...f, hour: Number(e.target.value) })} sx={{ minWidth: 140 }}>
            {Array.from({ length: 14 }, (_, i) => i + 8).map((h) => <MenuItem key={h} value={h}>{String(h).padStart(2, '0')}:00</MenuItem>)}
          </TextField>
          {rule.kind === 'BIRTHDAY' && type !== 'DISCOUNT' && <TextField label={type === 'STAMP' ? 'Hediye damga' : 'Hediye puan (TL)'} value={f.bonus} onChange={(e) => setF({ ...f, bonus: e.target.value })} inputMode="decimal" />}
        </Stack>
        <TextField label="Başlık" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} helperText="{ad} üyenin adıyla değişir" slotProps={{ htmlInput: { maxLength: 80 } }} />
        <TextField label="Metin" multiline minRows={2} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} slotProps={{ htmlInput: { maxLength: 200 } }} />
        {save.isSuccess && <Alert severity="success">Kaydedildi.</Alert>}
        <ErrorAlert error={save.error} />
        <Box><Button variant="contained" disabled={!f.title.trim() || !f.body.trim() || save.isPending} onClick={() => save.mutate({ active: f.active, days: Number(f.days) || 1, title: f.title, body: f.body, bonusPoints: rule.kind === 'BIRTHDAY' ? toPoints(type, f.bonus) : 0, sendHour: f.hour })}>Kaydet</Button></Box>
      </Stack>
    </SectionCard>
  );
}

export function AutoRulesTab({ businessId, type }: { businessId: string; type?: string }) {
  const q = useAdmin<{ expiryDays: number | null; weeklyCap: number; items: AutoRule[] }>('mobile-auto', '/mobile-admin/auto-rules', businessId);
  const log = useAdmin<{ items: { id: string; memberName: string; ruleKind: string | null; status: string; openedAt: string | null; createdAt: string }[] }>('mobile-auto-log', '/mobile-admin/deliveries', businessId, { kind: 'AUTO' });
  if (q.isPending) return <Loading />;
  if (!q.data) return <ErrorAlert error={q.error} />;
  return (
    <Stack spacing={2} data-tour="k-mobil-otomatik">
      <Alert severity="info">Kurallar her gün işletmenin saatiyle seçtiğiniz saatte bir kez çalışır (21:00'den sonra gönderilmez). Aynı üyeye haftada en çok {q.data.weeklyCap} otomatik bildirim gider; üye uygulamadan kapatabilir.</Alert>
      {q.data.items.map((r) => <AutoRuleCard key={r.kind} businessId={businessId} type={type} rule={r} expiryDays={q.data.expiryDays} />)}
      {log.data && log.data.items.length > 0 && (
        <ResponsiveTable label="Otomatik gönderim kaydı" rows={log.data.items} rowKey={(r) => r.id} card={(r) => ({ title: r.memberName, subtitle: fmtDateTime(r.createdAt), fields: [{ label: 'Kural', value: r.ruleKind ? AUTO_LABEL[r.ruleKind as AutoKind]?.title ?? r.ruleKind : '–' }, { label: 'Açıldı', value: r.openedAt ? fmtDateTime(r.openedAt) : '–' }] })}>
          <Table size="small" aria-label="Otomatik gönderim kaydı">
            <TableHead><TableRow><TableCell>Zaman</TableCell><TableCell>Üye</TableCell><TableCell>Kural</TableCell><TableCell>Açıldı</TableCell></TableRow></TableHead>
            <TableBody>{log.data.items.map((r) => <TableRow key={r.id}><TableCell>{fmtDateTime(r.createdAt)}</TableCell><TableCell>{r.memberName}</TableCell><TableCell>{r.ruleKind ? AUTO_LABEL[r.ruleKind as AutoKind]?.title ?? r.ruleKind : '–'}</TableCell><TableCell>{r.openedAt ? fmtDateTime(r.openedAt) : '–'}</TableCell></TableRow>)}</TableBody>
          </Table>
        </ResponsiveTable>
      )}
    </Stack>
  );
}

// ---------- Şubeler ----------

interface BranchRow { id: string; name: string; address: string | null; hours: { day: number; open: string; close: string }[]; phone: string | null; note: string | null; visible: boolean; directionsUrl: string | null }

function BranchDialog({ businessId, branch, onClose }: { businessId: string; branch: BranchRow; onClose(): void }) {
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
              <FormControlLabel sx={{ minWidth: 130 }} control={<Checkbox checked={days[d]!.on} onChange={(e) => setDays(days.map((x, i) => (i === d ? { ...x, on: e.target.checked } : x)))} />} label={name} />
              <TextField size="small" type="time" label="Açılış" disabled={!days[d]!.on} value={days[d]!.open} onChange={(e) => setDays(days.map((x, i) => (i === d ? { ...x, open: e.target.value } : x)))} />
              <TextField size="small" type="time" label="Kapanış" disabled={!days[d]!.on} value={days[d]!.close} onChange={(e) => setDays(days.map((x, i) => (i === d ? { ...x, close: e.target.value } : x)))} />
            </Stack>
          ))}
          <Typography variant="caption" color="text.secondary">Gece yarısını geçen kapanış (ör. 18:00-02:00) olduğu gibi girilir.</Typography>
          <TextField label="Telefon" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <TextField label="Not (ör. otopark var)" value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
          <FormControlLabel control={<Switch checked={visible} onChange={(e) => setVisible(e.target.checked)} />} label="Uygulamada göster" />
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Vazgeç</Button><Button variant="contained" disabled={save.isPending} onClick={() => save.mutate({ hours, phone: phone || null, note: note || null, visible }, { onSuccess: onClose })}>Kaydet</Button></DialogActions>
    </Dialog>
  );
}

export function BranchesTab({ businessId }: { businessId: string }) {
  const q = useAdmin<{ items: BranchRow[] }>('mobile-branches', '/mobile-admin/branches', businessId);
  const [edit, setEdit] = useState<BranchRow | null>(null);
  if (q.isPending) return <Loading />;
  if (!q.data) return <ErrorAlert error={q.error} />;
  const hoursText = (r: BranchRow) => (r.hours.length ? r.hours.map((h) => `${DAYS[h.day]!.slice(0, 3)} ${h.open}-${h.close}`).join(', ') : 'Saat girilmedi');
  return (
    <Stack spacing={2} data-tour="k-mobil-subeler">
      <Alert severity="info">Uygulamada şube listesi adres, çalışma saati, “şu an açık mı / kaç dakika sonra kapanıyor”, yol tarifi ve telefonla görünür. Adres ve konum şube ayarlarından gelir.</Alert>
      <ResponsiveTable label="Şubeler" rows={q.data.items} rowKey={(r) => r.id} card={(r) => ({ title: r.name, subtitle: r.address ?? 'Adres yok', badge: <StatusBadge status={r.visible ? 'ontrack' : 'locked'} label={r.visible ? 'Görünür' : 'Gizli'} />, fields: [{ label: 'Saatler', value: hoursText(r) }, !!r.phone && { label: 'Telefon', value: r.phone }], actions: <Button size="small" onClick={() => setEdit(r)}>Düzenle</Button> })}>
        <Table size="small" aria-label="Şubeler">
          <TableHead><TableRow><TableCell>Şube</TableCell><TableCell>Adres</TableCell><TableCell>Saatler</TableCell><TableCell>Telefon</TableCell><TableCell>Görünür</TableCell><TableCell align="right">İşlem</TableCell></TableRow></TableHead>
          <TableBody>{q.data.items.map((r) => <TableRow key={r.id}><TableCell>{r.name}</TableCell><TableCell>{r.address ?? '–'}</TableCell><TableCell>{hoursText(r)}</TableCell><TableCell>{r.phone ?? '–'}</TableCell><TableCell>{r.visible ? 'Evet' : 'Hayır'}</TableCell><TableCell align="right"><Button size="small" onClick={() => setEdit(r)}>Düzenle</Button></TableCell></TableRow>)}</TableBody>
        </Table>
      </ResponsiveTable>
      {edit && <BranchDialog businessId={businessId} branch={edit} onClose={() => setEdit(null)} />}
    </Stack>
  );
}

// ---------- Uygulama siparişleri ----------

interface OrderRow { id: string; memberName: string; branchName: string; ticketNumber: number | null; ticketStatus: string | null; total: number | null; payMode: 'CASHIER' | 'APP'; cardLinked: boolean; createdAt: string }

export function OrdersTab({ businessId }: { businessId: string }) {
  const q = useAdmin<{ items: OrderRow[] }>('mobile-orders', '/mobile-admin/orders', businessId);
  if (q.isPending) return <Loading />;
  if (!q.data) return <ErrorAlert error={q.error} />;
  return (
    <Stack spacing={2}>
      <Alert severity="info">Uygulamadan verilen masa siparişleri mevcut QR menü akışından geçer (gelen kutusu, mutfak, adisyon aynı). Üyenin kartı adisyona kendiliğinden yazılır; puan hesap kapanınca işler.</Alert>
      {q.data.items.length === 0 ? <EmptyState title="Uygulama siparişi yok" /> : (
        <ResponsiveTable label="Uygulama siparişleri" rows={q.data.items} rowKey={(r) => r.id} card={(r) => ({ title: r.memberName, subtitle: `${fmtDateTime(r.createdAt)} · ${r.branchName}`, amount: r.total !== null ? fmtMoney(r.total) : undefined, fields: [{ label: 'Adisyon', value: r.ticketNumber ?? '–' }, { label: 'Ödeme', value: r.payMode === 'APP' ? 'Uygulamadan' : 'Kasada' }, { label: 'Kart', value: r.cardLinked ? 'Bağlı' : 'Bağlanamadı' }] })}>
          <Table size="small" aria-label="Uygulama siparişleri">
            <TableHead><TableRow><TableCell>Zaman</TableCell><TableCell>Üye</TableCell><TableCell>Şube</TableCell><TableCell>Adisyon</TableCell><TableCell align="right">Tutar</TableCell><TableCell>Ödeme</TableCell><TableCell>Kart</TableCell></TableRow></TableHead>
            <TableBody>{q.data.items.map((r) => <TableRow key={r.id}><TableCell>{fmtDateTime(r.createdAt)}</TableCell><TableCell>{r.memberName}</TableCell><TableCell>{r.branchName}</TableCell><TableCell>{r.ticketNumber ?? '–'}</TableCell><TableCell align="right">{r.total !== null ? fmtMoney(r.total) : '–'}</TableCell><TableCell>{r.payMode === 'APP' ? 'Uygulamadan' : 'Kasada'}</TableCell><TableCell>{r.cardLinked ? 'Bağlı' : 'Bağlanamadı'}</TableCell></TableRow>)}</TableBody>
          </Table>
        </ResponsiveTable>
      )}
    </Stack>
  );
}

// ---------- Raporlar ----------

interface Period { activeMembers: number; installs: number; notificationsSent: number; notificationsOpened: number; openRate: number | null; storyViews: number; inAppOrders: number; inAppOrderTotal: number; giftsRedeemed: number; ratingAvg: number | null; ratings: number }
interface Report { days: number; current: Period; previous: Period; devices: number; daily: { day: string; activeMembers: number; storyViews: number; inAppOrders: number }[]; topContents: { id: string; title: string; kind: string | null; views: number }[] }

const change = (cur: number, prev: number) => (prev === 0 ? (cur === 0 ? '±0' : 'yeni') : `${cur >= prev ? '+' : ''}${Math.round(((cur - prev) / prev) * 100)}%`);

export function ReportsTab({ businessId }: { businessId: string }) {
  const [days, setDays] = useState(30);
  const q = useAdmin<Report>('mobile-reports', '/mobile-admin/reports', businessId, { days: String(days) });
  const tiles = (r: Report) => [
    { label: 'Etkin üye', value: String(r.current.activeMembers), delta: change(r.current.activeMembers, r.previous.activeMembers), note: 'önceki döneme göre' },
    { label: 'Yeni kurulum', value: String(r.current.installs), delta: change(r.current.installs, r.previous.installs), note: 'önceki döneme göre' },
    { label: 'Bildirim açılma', value: r.current.openRate === null ? '–' : `%${Math.round(r.current.openRate * 100)}`, delta: `${r.current.notificationsOpened}/${r.current.notificationsSent}`, note: 'açıldı / gönderildi' },
    { label: 'Hikâye görüntülenme', value: String(r.current.storyViews), delta: change(r.current.storyViews, r.previous.storyViews), note: 'önceki döneme göre' },
    { label: 'Uygulama siparişi', value: String(r.current.inAppOrders), delta: change(r.current.inAppOrders, r.previous.inAppOrders), note: fmtMoney(r.current.inAppOrderTotal) },
    { label: 'Teslim edilen hediye', value: String(r.current.giftsRedeemed), delta: change(r.current.giftsRedeemed, r.previous.giftsRedeemed), note: 'önceki döneme göre' },
    { label: 'Ortalama puan', value: r.current.ratingAvg === null ? '–' : r.current.ratingAvg.toFixed(1), delta: '', note: `${r.current.ratings} değerlendirme` },
    { label: 'Bildirimi açık cihaz', value: String(r.devices), delta: '', note: 'şu an' },
  ];
  return (
    <Stack spacing={2} data-tour="k-mobil-rapor">
      <ToggleButtonGroup exclusive size="small" value={days} onChange={(_, v) => v && setDays(v)} aria-label="Dönem">
        <ToggleButton value={7}>7 gün</ToggleButton>
        <ToggleButton value={30}>30 gün</ToggleButton>
        <ToggleButton value={90}>90 gün</ToggleButton>
      </ToggleButtonGroup>
      {q.isPending ? <Loading /> : <ErrorAlert error={q.error} />}
      {q.data && (() => {
        const r = q.data;
        const max = Math.max(1, ...r.daily.map((d) => d.activeMembers));
        return (
          <>
            <Grid container spacing={2}>
              {tiles(r).map((t) => <Grid key={t.label} size={{ xs: 6, md: 3 }}><StatTile label={t.label} value={t.value} change={t.delta} note={t.note} /></Grid>)}
            </Grid>
            <SectionCard title="Günlük seyir" subtitle="Etkin üye (çubuk), hikâye görüntülenmesi ve uygulama siparişi">
              <ResponsiveTable label="Günlük seyir" rows={[...r.daily].reverse()} rowKey={(d) => d.day} card={(d) => ({ title: d.day, fields: [{ label: 'Etkin üye', value: d.activeMembers }, { label: 'Görüntülenme', value: d.storyViews }, { label: 'Sipariş', value: d.inAppOrders }] })}>
                <Table size="small" aria-label="Günlük seyir">
                  <TableHead><TableRow><TableCell>Gün</TableCell><TableCell>Etkin üye</TableCell><TableCell align="right">Görüntülenme</TableCell><TableCell align="right">Sipariş</TableCell></TableRow></TableHead>
                  <TableBody>{[...r.daily].reverse().map((d) => (
                    <TableRow key={d.day}>
                      <TableCell>{d.day}</TableCell>
                      <TableCell><Stack direction="row" spacing={1} alignItems="center"><Box sx={{ height: 8, width: `${(d.activeMembers / max) * 160}px`, minWidth: 2, bgcolor: 'primary.main', borderRadius: 1 }} /><span>{d.activeMembers}</span></Stack></TableCell>
                      <TableCell align="right">{d.storyViews}</TableCell>
                      <TableCell align="right">{d.inAppOrders}</TableCell>
                    </TableRow>
                  ))}</TableBody>
                </Table>
              </ResponsiveTable>
            </SectionCard>
            {r.topContents.length > 0 && (
              <SectionCard title="En çok izlenen içerik">
                {r.topContents.map((c) => <Typography key={c.id} variant="body2">{c.title} · {c.views} görüntülenme</Typography>)}
              </SectionCard>
            )}
          </>
        );
      })()}
    </Stack>
  );
}
