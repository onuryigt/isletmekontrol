/**
 * Personel indirimleri (POS-5, Kardo /staff-discounts): her personelin
 * biriken (kalan) puanı ve günlük puanı. Günlük puan satır içinde
 * değiştirilir; "Puan yükle" ile artı ya da eksi puan açıklamayla yazılır.
 * Personel kendi puanını telefonda (/m/puanim) görür.
 */
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { type FormEvent, useEffect, useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatTile } from '../../../components/ui';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { useAccess } from '../../../lib/session';
import { POS_PATHS } from '../../../lib/posPanel';
import { dailyLeft, pointsOf, spendable, STAFF_POINTS_INVALIDATE, type StaffPointItem, type StaffWallet, useStaffPointItems, useStaffWallets } from '../../../lib/posPayments';
import { useAccountMutation } from '../../../lib/queries';
import { useSafePost } from '../../../lib/safePost';
import { BusinessPicker, NoUnits, usePosBusiness } from './common';
import { t as translate, currentLocale } from '../../../i18n';
import { mark, richText } from './richText';

const numeric = { fontVariantNumeric: 'tabular-nums' } as const;
const fmtPts = (n: number) => n.toLocaleString(currentLocale());

export function PosStaffWalletsPage() {
  const { units, businessId, setBusinessId } = usePosBusiness();
  const { data: access } = useAccess();
  const wallets = useStaffWallets(businessId);
  const products = useStaffPointItems(businessId, '', '');
  const drinks = products.data?.items.filter((i) => i.active !== false && i.staffAllowed && (i.staffPoints ?? 0) > 0) ?? [];
  const [granting, setGranting] = useState<StaffWallet | null>(null);

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  const rows = wallets.data?.items ?? [];
  const total = rows.reduce((a, w) => a + Math.max(0, w.balance), 0);

  return (
    <>
      <PageHeader
        title={translate('Personel indirimleri')}
        subtitle={translate('Personelin puanla ücretsiz ürün alma hakkı: her gün yenilenen günlük puan ve yüklenen (biriken) puan. Önce günlük puan, sonra biriken puan harcanır.')}
      />
      {!businessId ? (
        <NoUnits />
      ) : (
        <>
          <Stack direction="row" spacing={1.5} sx={{ mb: 2 }}>
            <BusinessPicker businesses={units.businesses} value={businessId} onChange={setBusinessId} />
          </Stack>
          {can(access, 'BONUS_MANAGE') && <Alert severity="info" sx={{ mb: 2 }}>
            {translate('Personel primi, planda seçilen ciroya ulaşılan kademenin yüzdesi uygulanarak hesaplanır. Günlük hak ve sadakat puanı bu oranı değiştirmez.')}{' '}
            <RouterLink to="/panel/prim">{translate('Prim yüzdesi ve hedefler')}</RouterLink>
          </Alert>}
          <ErrorAlert error={wallets.error} />
          {wallets.isPending ? (
            <Loading label={translate('Personel puanları yükleniyor')} />
          ) : rows.length === 0 ? (
            <EmptyState title={translate('Personel yok')} text={translate('Bu işletmede satış ekranı kullanan personel olunca burada listelenir.')} />
          ) : (
            <>
              <Grid container spacing={2} sx={{ mb: 2 }} data-tour="f-personel-indirim-ozet">
                <Grid size={{ xs: 6, md: 3 }}>
                  <StatTile label={translate('Personel')} value={String(rows.length)} note={translate('{n} kişide günlük puan var', { n: rows.filter((w) => w.dailyPoints > 0).length })} />
                </Grid>
                <Grid size={{ xs: 6, md: 3 }}>
                  <StatTile label={translate('Biriken puan')} value={fmtPts(total)} note={translate('Yüklenen puanların kalanı')} />
                </Grid>
              </Grid>
              <SectionCard padding={0}>
                <TableContainer>
                  <Table size="small" aria-label={translate('Personel puanları')}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{translate('Personel')}</TableCell>
                        <TableCell align="right">{translate('Kalan puan')}</TableCell>
                        <TableCell>{translate('Günlük ücretsiz ürün')}</TableCell>
                        <TableCell>{translate('Günlük puan')}</TableCell>
                        <TableCell align="right">{translate('Bugün kalan')}</TableCell>
                        <TableCell align="right">{translate('Harcanabilir')}</TableCell>
                        <TableCell>{translate('Aylık limit')}</TableCell>
                        <TableCell align="right">{translate('İşlem|eylem')}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {rows.map((w) => (
                        <WalletRow drinks={drinks} key={w.membershipId} businessId={businessId} w={w} onGrant={() => setGranting(w)} />
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </SectionCard>
            </>
          )}
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            {richText(translate('Hangi ürünün kaç puan olduğu {puanlar} sayfasında; "personel ek ücretli seçeneği puanla alamaz" ayarı {kurallar} bölümünde.', { puanlar: mark('puanlar'), kurallar: mark('kurallar') }), {
              puanlar: <RouterLink to={POS_PATHS.staffPoints}>{translate('Personel ürün puanları')}</RouterLink>,
              kurallar: <RouterLink to={`${POS_PATHS.opsRules}?sekme=odeme`}>{translate('İşlem kuralları › Ödeme')}</RouterLink>,
            })}
          </Typography>
        </>
      )}
      {granting && businessId && <GrantDialog businessId={businessId} w={granting} onClose={() => setGranting(null)} />}
    </>
  );
}

function WalletRow({ businessId, w, onGrant, drinks }: { drinks: StaffPointItem[]; businessId: string; w: StaffWallet; onGrant(): void }) {
  const [text, setText] = useState(String(w.dailyPoints));
  const [problem, setProblem] = useState<string | null>(null);
  const save = useAccountMutation((api, dailyPoints: number) => api.put(`/pos-admin/staff-points/wallets/${w.membershipId}`, { businessId, dailyPoints }), STAFF_POINTS_INVALIDATE);
  const drink = useAccountMutation((api, id: string) => api.put('/pos-admin/staff-points/wallets/' + w.membershipId, { businessId, dailyPoints: w.dailyPoints, drinkItemId: id || null }), STAFF_POINTS_INVALIDATE);
  const [limit, setLimit] = useState(String(w.freeItemLimit ?? 1));
  useEffect(() => setLimit(String(w.freeItemLimit ?? 1)), [w.freeItemLimit]);
  const valid = /^\d{1,3}$/.test(limit) && Number(limit) <= 100;
  const updateLimit = useAccountMutation((api, freeItemLimit: number) => api.put('/pos-admin/staff-points/wallets/' + w.membershipId, { businessId, dailyPoints: w.dailyPoints, freeItemLimit }), STAFF_POINTS_INVALIDATE);
  const hintId = useId();
  useEffect(() => setText(String(w.dailyPoints)), [w.dailyPoints]);
  const commit = () => {
    const v = pointsOf(text);
    if (v === undefined) return setProblem(translate('0 ile 100.000 arasında tam sayı.'));
    setProblem(null);
    const n = v ?? 0;
    if (n !== w.dailyPoints) save.mutate(n);
  };
  return (
    <TableRow>
      <TableCell>
        <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{w.name}</Typography>
        {w.updatedByName && w.updatedAt && (
          <Typography variant="body2" color="text.secondary" sx={{ fontSize: 12 }}>
            {translate('Son değişiklik: {kisi}, {tarih}', { kisi: w.updatedByName, tarih: fmtDateTime(w.updatedAt) })}
          </Typography>
        )}
      </TableCell>
      <TableCell align="right" sx={numeric}>
        {fmtPts(w.balance)}
      </TableCell>
      <TableCell>
        <TextField size="small" select label={w.freeItemLimit === undefined ? translate('İçecek') : translate('Ürün')} sx={{ minWidth: 160 }} value={drinks.some((d) => d.id === w.drinkItemId) ? w.drinkItemId : ''}
          onChange={(e) => drink.mutate(e.target.value)} disabled={drink.isPending || save.isPending || updateLimit.isPending}
          helperText={drink.error ? translate('Kaydedilemedi') : w.drinkItemId ? w.drinkUsed ? translate('Hak kalmadı') : translate('Bugün kalan ') + (w.freeItemLeft ?? 1) : undefined}>
          <MenuItem value="">{translate('Hak yok')}</MenuItem>
          {drinks.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
        </TextField>
        {w.drinkItemId && <TextField size="small" label={translate('Ücretsiz adet')} value={limit} sx={{ mt: 1, width: 160 }}
          disabled={updateLimit.isPending || save.isPending || drink.isPending} error={!valid || updateLimit.isError}
          helperText={updateLimit.isError ? translate('Kaydedilemedi') : translate('0–100 · Günlük sınır')}
          onChange={(e) => setLimit(e.target.value)} onBlur={() => {
            if (valid && Number(limit) !== w.freeItemLimit) updateLimit.mutate(Number(limit));
          }} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />}
      </TableCell>
      <TableCell>
        <TextField
          size="small"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            }
          }}
          error={!!problem || !!save.error}
          disabled={save.isPending || drink.isPending || updateLimit.isPending}
          helperText={problem ?? (save.error ? translate('Kaydedilemedi.') : undefined)}
          slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 6, 'aria-label': translate('{name} günlük puanı', { name: w.name }), 'aria-describedby': hintId } }}
          sx={{ width: 110 }}
        />
        <span id={hintId} hidden>
          {translate('Her gün yenilenir; kullanılmayan günlük puan ertesi güne geçmez.')}
        </span>
      </TableCell>
      <TableCell align="right" sx={numeric}>
        {fmtPts(dailyLeft(w))}
      </TableCell>
      <TableCell align="right" sx={{ ...numeric, fontWeight: 600 }}>
        {fmtPts(spendable(w))}
      </TableCell>
      <TableCell>
        <MonthlyLimitField businessId={businessId} w={w} />
      </TableCell>
      <TableCell align="right">
        <Button size="small" onClick={onGrant} aria-label={translate('{name}: puan yükle', { name: w.name })}>
          {translate('Puan yükle')}
        </Button>
      </TableCell>
    </TableRow>
  );
}

/** "1.500" / "1.500,50" TL → TL; boş → null (sınır yok); geçersiz → undefined. */
export function parseLimit(text: string): number | null | undefined {
  let s = text.trim().replace(/\s|₺|TL/gi, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return undefined;
  const n = Number(s);
  return n <= 1_000_000 ? n : undefined;
}

/** Bu ayki kullanım satırı ve uyarı düzeyi. */
export function limitNote(w: Pick<StaffWallet, 'monthlyLimit' | 'monthUsed' | 'monthLeft' | 'monthPct' | 'monthLevel'>): { text: string; level: 'none' | 'ok' | 'near' | 'full' } {
  const used = w.monthUsed ?? 0;
  if (w.monthlyLimit === null || w.monthlyLimit === undefined) return { text: used ? translate('Bu ay {tutar}, sınır yok', { tutar: fmtMoney(used) }) : translate('Sınır yok'), level: 'none' };
  const text = translate('Bu ay {kullanilan} / {sinir} · kalan {kalan}', { kullanilan: fmtMoney(used), sinir: fmtMoney(w.monthlyLimit), kalan: fmtMoney(w.monthLeft ?? 0) });
  return { text, level: w.monthLevel === 'FULL' ? 'full' : w.monthLevel === 'NEAR' ? 'near' : 'ok' };
}

function MonthlyLimitField({ businessId, w }: { businessId: string; w: StaffWallet }) {
  const shown = w.monthlyLimit ? (w.monthlyLimit / 100).toLocaleString(currentLocale(), { maximumFractionDigits: 2 }) : '';
  const [text, setText] = useState(shown);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setText(shown), [shown]);
  const save = useAccountMutation((api, monthlyLimit: number | null) => api.put(`/pos-admin/staff-points/wallets/${w.membershipId}`, { businessId, dailyPoints: w.dailyPoints, monthlyLimit }), STAFF_POINTS_INVALIDATE);
  const note = limitNote(w);
  const commit = () => {
    const v = parseLimit(text);
    if (v === undefined) return setProblem(translate('TL olarak girin (en çok 1.000.000); boş: sınır yok.'));
    setProblem(null);
    const cur = w.monthlyLimit === null || w.monthlyLimit === undefined ? null : w.monthlyLimit / 100;
    if (v !== cur) save.mutate(v);
  };
  return (
    <Stack spacing={0.5} sx={{ minWidth: 170 }}>
      <TextField
        size="small"
        label={translate('Aylık limit (TL)')}
        placeholder={translate('Sınır yok')}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
        }}
        error={!!problem || !!save.error}
        helperText={problem ?? (save.error ? translate('Kaydedilemedi.') : undefined)}
        disabled={save.isPending}
        slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': translate('{name} aylık indirim limiti', { name: w.name }) } }}
      />
      {note.level === 'full' || note.level === 'near' ? (
        <Alert severity={note.level === 'full' ? 'error' : 'warning'} sx={{ py: 0, fontSize: 12 }}>
          {note.level === 'full' ? translate('Limit doldu: satış ekranı bu ay puanla ödemeyi reddeder.') : translate('Limitin %{sayi}\'i kullanıldı.', { sayi: (w.monthPct ?? 0).toLocaleString(currentLocale()) })} {note.text}
        </Alert>
      ) : (
        <Typography variant="caption" color="text.secondary">
          {note.text}
        </Typography>
      )}
    </Stack>
  );
}

function GrantDialog({ businessId, w, onClose }: { businessId: string; w: StaffWallet; onClose(): void }) {
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const safe = useSafePost();
  const grant = useAccountMutation((api, body: { businessId: string; points: number; note: string }) => safe.post(api, `/pos-admin/staff-points/wallets/${w.membershipId}/grant`, body), STAFF_POINTS_INVALIDATE);
  const titleId = useId();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim().replace(/^\+/, '').replace(/[−–]/, '-');
    if (!/^-?\d{1,6}$/.test(t) || Number(t) === 0) return setProblem(translate('Puanı sıfırdan farklı tam sayı olarak yazın (düşmek için eksi: -50).'));
    const points = Number(t);
    if (points < 0 && !safe.uncertain() && w.balance + points < 0) return setProblem(translate('En çok {fmtPts} puan düşülebilir.', { fmtPts: fmtPts(Math.max(0, w.balance)) }));
    if (!note.trim()) return setProblem(translate('Açıklama yazın (ör. ay sonu yüklemesi).'));
    setProblem(null);
    grant.mutate({ businessId, points, note: note.trim() }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby={titleId}>
      <form onSubmit={submit} noValidate>
        <DialogTitle id={titleId}>{translate('Puan yükle: {kisi}', { kisi: w.name })}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {translate('Şu an kalan {puan} puan. Yüklenen puan günlük puan bitince harcanır ve gün geçince silinmez.', { puan: fmtPts(w.balance) })}
          </Typography>
          <Stack spacing={2}>
            <TextField label={translate('Puan')} value={text} onChange={(e) => setText(e.target.value)} autoFocus required helperText={translate('Eksi yazarak puan düşebilirsiniz.')} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 8 } }} />
            <TextField label={translate('Açıklama')} value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} required />
            {problem && (
              <Alert severity="error" role="alert">
                {problem}
              </Alert>
            )}
            <ErrorAlert error={grant.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={grant.isPending}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
