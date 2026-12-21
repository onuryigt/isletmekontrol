/**
 * Adisyon düzeltme: satılmış kalemin ürününü değiştirme. Ürün arama/seçme,
 * sunucudan önizleme (eski tutar, yeni tutar, fark; adisyon toplamı ve ödeme
 * sonucu; stok etkisi), "tutarı koru" seçeneği, zorunlu gerekçe ve onay.
 * Hesabın tamamı sunucudadır; ekran yalnız sunucunun önizlemesini gösterir.
 */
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
  List,
  ListItemButton,
  ListItemText,
  MenuItem,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useId, useState } from 'react';

import { ErrorAlert, Loading } from '../../components/common';
import { dsOf } from '../../design/ds';
import { fmtMoney } from '../../lib/format';
import {
  CHANGE_REASONS,
  type ChangeCandidates,
  changeOutcomeText,
  type ChangePreview,
  changeStockText,
  POS_ADMIN_TICKET_INVALIDATE,
} from '../../lib/posPayments';
import { useAccountMutation } from '../../lib/queries';
import { useSession } from '../../lib/session';

const numeric = { fontVariantNumeric: 'tabular-nums' } as const;
const signed = (k: number) => (k > 0 ? `+${fmtMoney(k)}` : k < 0 ? `−${fmtMoney(-k)}` : fmtMoney(0));

export interface ChangeTarget {
  ticketId: string;
  lineId: string;
  name: string;
  quantity: number;
  amount: number;
}

/** Yazarken her harfte istek atılmasın. */
function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const h = setTimeout(() => setV(value), ms);
    return () => clearTimeout(h);
  }, [value, ms]);
  return v;
}

export function PosLineProductDialog({ target, onClose }: { target: ChangeTarget; onClose(): void }) {
  const { api, accountId } = useSession();
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [picked, setPicked] = useState<string | null>(null);
  const [keepPrice, setKeepPrice] = useState(false);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const titleId = useId();
  const listId = useId();
  const base = `/pos-admin/tickets/${target.ticketId}/lines/${target.lineId}`;

  const candidates = useQuery({
    queryKey: ['pos-admin-change-candidates', accountId, target.lineId, q],
    queryFn: () => api.get<ChangeCandidates>(`${base}/products${q ? `?q=${encodeURIComponent(q)}` : ''}`),
    enabled: !!accountId,
  });
  const preview = useQuery({
    queryKey: ['pos-admin-change-preview', accountId, target.lineId, picked, keepPrice],
    queryFn: () => api.post<ChangePreview>(`${base}/change-product/preview`, { menuItemId: picked, keepPrice }),
    enabled: !!accountId && !!picked,
    retry: false,
  });
  const save = useAccountMutation((a, body: Record<string, unknown>) => a.post(`${base}/change-product`, body), POS_ADMIN_TICKET_INVALIDATE);

  const p = preview.data;
  const outcome = p ? changeOutcomeText(p) : null;
  const blocked = !p || preview.isFetching || p.ticket.outcome === 'BLOCKED' || !p.allowed;
  const items = candidates.data?.items ?? [];
  const pickedName = items.find((i) => i.menuItemId === picked)?.name ?? p?.to.name ?? null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!picked) return setProblem('Yeni ürünü seçin.');
    if (!reason) return setProblem('Gerekçe seçin.');
    if (reason === 'Diğer' && !note.trim()) return setProblem('"Diğer" seçince açıklama yazın.');
    if (blocked) return setProblem('Önizleme bu değişime izin vermiyor.');
    setProblem(null);
    save.mutate({ menuItemId: picked, keepPrice, reason, reasonNote: note.trim() || null }, { onSuccess: onClose });
  };

  return (
    <Dialog open onClose={onClose} fullScreen={narrow} maxWidth="sm" fullWidth aria-labelledby={titleId}>
      <form onSubmit={submit} noValidate>
        <DialogTitle id={titleId}>Ürünü değiştir</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontWeight: 600 }}>
            {target.name} · {target.quantity.toLocaleString('tr-TR')} adet · {fmtMoney(target.amount)}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Adet korunur; yeni ürün şube fiyatıyla yazılır. Stok düşümü satış kaydıyla birlikte düzelir.
          </Typography>
          <Stack spacing={2}>
            <TextField
              label="Ürün ara"
              value={search}
              onChange={(e) => setSearch(e.target.value.slice(0, 60))}
              slotProps={{ htmlInput: { 'aria-controls': listId, autoComplete: 'off' } }}
              helperText="Ad ya da kodla arayın."
            />
            {candidates.isPending ? (
              <Loading label="Ürünler yükleniyor" rows={2} />
            ) : candidates.error ? (
              <ErrorAlert error={candidates.error} />
            ) : items.length === 0 ? (
              <Typography variant="body2" color="text.secondary" role="status">
                {q ? `"${q}" ile eşleşen satışa açık ürün yok.` : 'Bu kalemin yerine geçebilecek satışa açık ürün yok.'}
              </Typography>
            ) : (
              <List id={listId} aria-label="Ürünler" dense sx={(t) => ({ maxHeight: narrow ? 260 : 220, overflow: 'auto', border: `1px solid ${dsOf(t).line}`, borderRadius: 2, p: 0 })}>
                {items.map((i) => (
                  <ListItemButton
                    key={i.menuItemId}
                    selected={picked === i.menuItemId}
                    aria-pressed={picked === i.menuItemId}
                    disabled={i.needsSelection}
                    onClick={() => {
                      setPicked(i.menuItemId);
                      setProblem(null);
                    }}
                  >
                    <ListItemText
                      primary={i.name}
                      secondary={i.needsSelection ? 'Boy ya da menü seçimi ister; satış ekranından değiştirin.' : [i.categoryName, i.code].filter(Boolean).join(' · ') || null}
                    />
                    <Typography component="span" sx={{ ml: 1, fontSize: 14, whiteSpace: 'nowrap', ...numeric }}>
                      {fmtMoney(i.unitPrice)}
                    </Typography>
                  </ListItemButton>
                ))}
              </List>
            )}

            <FormControlLabel
              control={<Checkbox checked={keepPrice} onChange={(e) => setKeepPrice(e.target.checked)} />}
              label="Kalemin tutarını koru (fiyat farkı yazılmaz)"
            />

            {picked && (
              <Box component="section" aria-label="Önizleme" aria-live="polite">
                {preview.isFetching && !p ? (
                  <Loading label="Önizleme hesaplanıyor" rows={2} />
                ) : preview.error ? (
                  <ErrorAlert error={preview.error} />
                ) : p ? (
                  <Stack spacing={1.25}>
                    <Typography component="h3" sx={{ fontSize: 15, fontWeight: 600 }}>
                      {p.from.name} → {pickedName}
                    </Typography>
                    <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)' }, gap: 1.5, m: 0 }}>
                      <Fact label="Eski tutar" value={fmtMoney(p.from.amount)} />
                      <Fact label="Yeni tutar" value={fmtMoney(p.to.amount)} />
                      <Fact label="Kalem farkı" value={signed(p.lineDiff)} strong={p.lineDiff !== 0} />
                      <Fact label="Adisyon toplamı" value={`${fmtMoney(p.ticket.totalBefore)} → ${fmtMoney(p.ticket.totalAfter)}`} />
                      <Fact label="Alınan ödeme" value={fmtMoney(p.ticket.paid + p.ticket.pending)} />
                      <Fact label="Ödeme farkı" value={signed(p.ticket.balanceAfter)} strong={p.ticket.balanceAfter !== 0} />
                    </Box>
                    {p.keepPrice && p.to.listUnitPrice !== p.to.unitPrice && (
                      <Typography variant="body2" color="text.secondary">
                        {pickedName} liste fiyatı {fmtMoney(p.to.listUnitPrice)}; kalem {fmtMoney(p.to.unitPrice)} birim fiyatla yazılır ve fiyat değişikliği olarak işaretlenir.
                      </Typography>
                    )}
                    {outcome && <Alert severity={outcome.severity}>{outcome.text}</Alert>}
                    {!p.allowed && <Alert severity="warning">Toplamı artıran değişim için fiyat artırma yetkisi gerekir. "Kalemin tutarını koru"yu seçin ya da yetkili birine yaptırın.</Alert>}
                    <Typography variant="body2" color="text.secondary">
                      Stok: {changeStockText(p)}
                    </Typography>
                  </Stack>
                ) : null}
              </Box>
            )}

            <TextField select label="Gerekçe" value={reason} onChange={(e) => setReason(e.target.value)} required>
              {CHANGE_REASONS.map((r) => (
                <MenuItem key={r} value={r}>
                  {r}
                </MenuItem>
              ))}
            </TextField>
            <TextField label="Açıklama" value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} multiline minRows={2} required={reason === 'Diğer'} helperText="Olay günlüğüne ve işlem kaydına yazılır." />
            {problem && (
              <Alert severity="error" role="alert">
                {problem}
              </Alert>
            )}
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !picked || blocked}>
            {save.isPending ? 'Değiştiriliyor…' : 'Ürünü değiştir'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function Fact({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography component="dt" sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary' }}>
        {label}
      </Typography>
      <Typography component="dd" sx={{ m: 0, fontSize: 14, fontWeight: strong ? 700 : 400, ...numeric }}>
        {value}
      </Typography>
    </Box>
  );
}
