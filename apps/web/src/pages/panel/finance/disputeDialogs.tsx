/**
 * Fatura itirazı pencereleri: açma (kalem ya da tutar seçerek), ayrıntı
 * (kanıt ve yazışma) ve sonuçlandırma. Sözleşme:
 * docs/sozlesme/merkez-faturasina-itiraz.md. Eski sunucuda (`acceptsLines`
 * yok) yalnız gerekçe ve tutar vardır.
 */
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, Link, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { t } from '../../../i18n';
import { fmtDateTime, fmtMoney, fmtNumber } from '../../../lib/format';
import { invoicePath } from '../../../lib/ledger';
import { ambiguousQuantityHint, readQuantity } from '../../../lib/numberInput';
import { DISPUTE_BADGE, DISPUTE_STATUS_LABEL, type DisputeSettlement, type InvoiceDispute, kurusInput, parseKurus, RELATIONS_INVALIDATE, type Returnable, useInvoiceDisputes, useRelMutation, useReturnable } from '../../../lib/partyRelations';
import { CaseFiles } from './CaseFiles';

const qtyText = (n: number, unit: string) => `${fmtNumber(n, 3)} ${unit}`;

interface Pick {
  on: boolean;
  /** Miktar mı fiyat mı: ikisinden yalnız biri gönderilir. */
  by: 'quantity' | 'amount';
  value: string;
}
type Line = Returnable['lines'][number];
const EMPTY: Pick = { on: false, by: 'quantity', value: '' };

/** Kalemin gövdesi ya da hata; boş değer kalemin kalanıdır. */
function lineBody(l: Line, p: Pick): { body: { lineId: string; quantity?: number; amount?: number }; amount: number } | { error: string } {
  const whole = { body: { lineId: l.lineId }, amount: l.remainingTotal };
  if (!p.value.trim()) return whole;
  if (p.by === 'amount') {
    const amount = parseKurus(p.value);
    if (!amount || amount < 0 || amount > l.remainingTotal) return { error: t('{urun}: 0 ile {tutar} arasında bir tutar yazın.', { urun: l.productName, tutar: fmtMoney(l.remainingTotal) }) };
    return { body: { lineId: l.lineId, amount }, amount };
  }
  const quantity = readQuantity(p.value, 3);
  if (!quantity || quantity > l.remainingQuantity) return { error: ambiguousQuantityHint(p.value) ?? t('{urun}: en çok {miktar} yazabilirsiniz.', { urun: l.productName, miktar: qtyText(l.remainingQuantity, l.unit) }) };
  return { body: { lineId: l.lineId, quantity }, amount: Math.round((l.remainingTotal * quantity) / l.remainingQuantity) };
}

function LinePicker({ line, pick, onChange }: { line: Line; pick: Pick; onChange(p: Pick): void }) {
  const byQty = pick.by === 'quantity' && line.remainingQuantity > 0;
  return (
    <Box sx={{ borderBottom: 1, borderColor: 'divider', py: 0.5 }}>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Checkbox checked={pick.on} onChange={(e) => onChange({ ...pick, on: e.target.checked })} slotProps={{ input: { 'aria-label': line.productName } }} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
            {line.productName}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {qtyText(line.remainingQuantity, line.unit)} · {fmtMoney(line.remainingTotal)}
          </Typography>
        </Box>
      </Stack>
      {pick.on && (
        <Stack direction="row" spacing={1} sx={{ pl: { xs: 0, sm: 6 }, py: 1 }}>
          <TextField select size="small" label={t('Neye itiraz')} value={byQty ? 'quantity' : 'amount'} onChange={(e) => onChange({ ...pick, by: e.target.value as Pick['by'], value: '' })} sx={{ width: 140 }}>
            {line.remainingQuantity > 0 && <MenuItem value="quantity">{t('Miktar')}</MenuItem>}
            <MenuItem value="amount">{t('Tutar')}</MenuItem>
          </TextField>
          <TextField
            size="small"
            sx={{ flex: 1 }}
            label={byQty ? t('Miktar ({birim})', { birim: line.unit }) : t('Tutar (TL, KDV dahil)')}
            value={pick.value}
            onChange={(e) => onChange({ ...pick, by: byQty ? 'quantity' : 'amount', value: e.target.value })}
            helperText={t('Boş bırakılırsa kalanın tamamı')}
            slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': byQty ? t('{urun}: itiraz edilen miktar', { urun: line.productName }) : t('{urun}: itiraz edilen tutar', { urun: line.productName }) } }}
          />
        </Stack>
      )}
    </Box>
  );
}

/** Yeni itiraz penceresi. `invoices` verilirse fatura seçilir; verilmezse `invoiceId` sabittir. */
export function DisputeDialog(props: { invoiceId?: string; invoiceTotal?: number; internal?: boolean; invoices?: { id: string; label: string; total: number }[]; onClose(): void }) {
  const [invoiceId, setInvoiceId] = useState(props.invoiceId ?? '');
  const info = useInvoiceDisputes(invoiceId);
  const rich = !!info.data?.acceptsLines;
  const [scope, setScope] = useState<'lines' | 'amount'>('lines');
  const byLines = rich && scope === 'lines';
  const left = useReturnable(invoiceId, rich);
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const total = (props.internal ? left.data?.remainingTotal : undefined) ?? props.invoiceTotal ?? props.invoices?.find((i) => i.id === invoiceId)?.total ?? 0;
  const [raisedBy, setRaisedBy] = useState<'US' | 'PARTY'>(props.internal ? 'US' : 'PARTY');
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useRelMutation((api, body: object) => api.post<InvoiceDispute>(`/finance/invoices/${invoiceId}/disputes`, body));
  const chosen = info.data?.reasons?.find((r) => r.code === code);
  const noteNeeded = !rich || !!chosen?.needsNote;
  const lines = (left.data?.lines ?? []).filter((l) => l.remainingTotal > 0);
  const picked = lines.filter((l) => picks[l.lineId]?.on).map((l) => lineBody(l, picks[l.lineId]));
  const pickedTotal = picked.reduce((a, p) => a + ('error' in p ? 0 : p.amount), 0);

  const submit = () => {
    if (!invoiceId) return setError(t('Faturayı seçin.'));
    if (info.data && !info.data.canDispute) return setError(t('Bu faturaya itiraz açma yetkiniz yok.'));
    if (info.data?.open) return setError(t('Bu faturada açık bir itiraz var; önce onu sonuçlandırın.'));
    if (rich && !code) return setError(t('İtiraz sebebini seçin.'));
    const note = reason.trim();
    if ((noteNeeded || note) && note.length < 3) return setError(t('Gerekçeyi yazın.'));
    const head = { raisedBy, ...(rich ? { reasonCode: code } : {}), ...(note ? { reason: note } : {}) };
    if (byLines) {
      if (!picked.length) return setError(t('En az bir kalem seçin.'));
      const bad = picked.find((p) => 'error' in p);
      if (bad && 'error' in bad) return setError(bad.error);
      setError(null);
      return save.mutate({ ...head, lines: picked.map((p) => ('body' in p ? p.body : null)) }, { onSuccess: props.onClose });
    }
    const kurus = amount.trim() ? parseKurus(amount) : total;
    if (!kurus || kurus <= 0) return setError(t('İtiraz edilen tutarı girin.'));
    if (total && kurus > total) return setError(t('İtiraz edilen tutar fatura toplamını aşamaz.'));
    setError(null);
    save.mutate({ ...head, amount: kurus }, { onSuccess: props.onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : props.onClose} fullWidth maxWidth={rich ? 'sm' : 'xs'} aria-labelledby="dispute-title">
      <DialogTitle id="dispute-title">{t('Faturaya itiraz')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {props.invoices && (
            <TextField
              select
              size="small"
              label={t('Fatura')}
              value={invoiceId}
              onChange={(e) => {
                setInvoiceId(e.target.value);
                setPicks({});
                setError(null);
              }}
              required
            >
              {props.invoices.map((i) => (
                <MenuItem key={i.id} value={i.id}>
                  {i.label}
                </MenuItem>
              ))}
            </TextField>
          )}
          {!props.internal && (
            <TextField select size="small" label={t('İtiraz eden')} value={raisedBy} onChange={(e) => setRaisedBy(e.target.value as 'US' | 'PARTY')}>
              <MenuItem value="PARTY">{t('Karşı taraf')}</MenuItem>
              <MenuItem value="US">{t('Biz')}</MenuItem>
            </TextField>
          )}
          {rich && (
            <TextField select size="small" label={t('Sebep')} value={code} onChange={(e) => setCode(e.target.value)} required>
              {(info.data?.reasons ?? []).map((r) => (
                <MenuItem key={r.code} value={r.code}>
                  {r.label}
                </MenuItem>
              ))}
            </TextField>
          )}
          {props.internal && chosen?.needsFile && <Alert severity="info">{t('Bu sebep için fotoğraf ya da belge gerekir. İtirazı kaydettikten sonra ayrıntısından dosya ekleyin; dosya olmadan kabul edilemez.')}</Alert>}
          <TextField size="small" label={noteNeeded ? t('Gerekçe') : t('Açıklama')} value={reason} onChange={(e) => setReason(e.target.value)} required={noteNeeded} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          {rich && (
            <TextField select size="small" label={t('İtirazın kapsamı')} value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
              <MenuItem value="lines">{t('Seçilen kalemler')}</MenuItem>
              <MenuItem value="amount">{t('Faturanın tamamı ya da bir tutar')}</MenuItem>
            </TextField>
          )}
          {byLines ? (
            <Box role="group" aria-label={t('İtiraz edilen kalemler')}>
              {left.isPending && <Loading rows={2} />}
              <ErrorAlert error={left.error} onRetry={() => void left.refetch()} />
              {left.data && lines.length === 0 && <Typography color="text.secondary">{t('Bu faturada itiraz edilebilecek kalem kalmadı.')}</Typography>}
              {lines.map((l) => (
                <LinePicker key={l.lineId} line={l} pick={picks[l.lineId] ?? EMPTY} onChange={(p) => setPicks((x) => ({ ...x, [l.lineId]: p }))} />
              ))}
              {picked.length > 0 && (
                <Typography variant="body2" sx={{ mt: 1, fontWeight: 600 }} role="status">
                  {t('İtiraz edilen: yaklaşık {tutar}', { tutar: fmtMoney(pickedTotal) })}
                </Typography>
              )}
            </Box>
          ) : (
            <TextField
              size="small"
              label={t('İtiraz edilen tutar (TL)')}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              helperText={total ? t('Boş bırakılırsa faturanın tamamı ({tutar})', { tutar: fmtMoney(total) }) : undefined}
              placeholder={total ? kurusInput(total) : undefined}
              slotProps={{ htmlInput: { inputMode: 'decimal' } }}
            />
          )}
          {error && <Alert severity="warning">{error}</Alert>}
          <ErrorAlert error={info.error ?? save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending || (!!invoiceId && info.isPending)}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function ResolveDialog({ dispute, onClose }: { dispute: InvoiceDispute; onClose(): void }) {
  const [outcome, setOutcome] = useState<'ACCEPTED' | 'REJECTED'>('ACCEPTED');
  const [note, setNote] = useState('');
  const rich = !!dispute.lines;
  const lines = dispute.lines ?? [];
  const internal = !!dispute.internal;
  const [settlement, setSettlement] = useState<DisputeSettlement>(internal ? 'PRICE_DIFFERENCE' : 'NONE');
  const [accepted, setAccepted] = useState<Record<string, { on: boolean; value: string }>>(() => Object.fromEntries(lines.map((l) => [l.lineId, { on: true, value: kurusInput(l.amount) }])));
  const [amount, setAmount] = useState(kurusInput(dispute.amount));
  const [documentNo, setDocumentNo] = useState('');
  const [documentDate, setDocumentDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = useRelMutation((api, body: object) => api.post<InvoiceDispute>(`/finance/invoice-disputes/${dispute.id}/resolve`, body));
  const accepting = outcome === 'ACCEPTED';
  // İade, kabul edilen kalemlerin itirazdaki miktarıyla açılır; yalnız tutara itirazda yoktur.
  const canReturn = !internal && lines.length > 0 && lines.every((l) => l.quantity !== null);
  const returning = settlement === 'RETURN';
  const needsDoc = accepting && rich && !internal && settlement !== 'NONE';
  const blocked = accepting && !!dispute.evidenceMissing;

  const submit = () => {
    const base = { outcome, note: note.trim() };
    if (!accepting || !rich) return run.mutate(base, { onSuccess: onClose });
    const part: { amount?: number; lines?: { lineId: string; amount: number }[] } = {};
    if (lines.length) {
      const rows = lines.filter((l) => accepted[l.lineId].on).map((l) => ({ l, amount: returning ? l.amount : parseKurus(accepted[l.lineId].value) }));
      if (!rows.length) return setError(t('En az bir kalem seçin.'));
      const bad = rows.find((r) => !r.amount || r.amount < 0 || r.amount > r.l.amount);
      if (bad) return setError(t('{urun}: 0 ile {tutar} arasında bir tutar yazın.', { urun: bad.l.productName, tutar: fmtMoney(bad.l.amount) }));
      part.lines = rows.map((r) => ({ lineId: r.l.lineId, amount: r.amount! }));
    } else {
      const v = parseKurus(amount);
      if (!v || v < 0 || v > dispute.amount) return setError(t('Kabul edilen tutar 0 ile {tutar} arasında olmalı.', { tutar: fmtMoney(dispute.amount) }));
      part.amount = v;
    }
    if (needsDoc && !documentNo.trim()) return setError(t('Belge numarasını yazın.'));
    setError(null);
    run.mutate({ ...base, settlement, ...part, ...(needsDoc ? { documentNo: documentNo.trim(), ...(documentDate ? { documentDate } : {}) } : {}) }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={run.isPending ? undefined : onClose} fullWidth maxWidth={rich ? 'sm' : 'xs'} aria-labelledby="resolve-title">
      <DialogTitle id="resolve-title">{t('İtirazı sonuçlandır')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">
            {dispute.invoice ? `${dispute.invoice.kindLabel} ${dispute.invoice.documentNo} · ` : ''}{t('itiraz edilen {tutar}', { tutar: fmtMoney(dispute.amount) })}: {dispute.reason}
          </Typography>
          <TextField select size="small" label={t('Sonuç')} value={outcome} onChange={(e) => setOutcome(e.target.value as 'ACCEPTED' | 'REJECTED')}>
            <MenuItem value="ACCEPTED">{t('Kabul edildi')}</MenuItem>
            <MenuItem value="REJECTED">{t('Reddedildi')}</MenuItem>
          </TextField>
          {blocked && <Alert severity="warning">{t('Bu sebep için kanıt dosyası gerekir. Şube dosyayı ekleyene kadar itiraz kabul edilemez.')}</Alert>}
          {accepting && rich && (
            <>
              {lines.length > 0 ? (
                <Box role="group" aria-label={t('Kabul edilen kalemler')}>
                  {lines.map((l) => {
                    const a = accepted[l.lineId];
                    const put = (patch: Partial<typeof a>) => setAccepted((x) => ({ ...x, [l.lineId]: { ...a, ...patch } }));
                    return (
                      <Stack key={l.lineId} direction="row" spacing={1} alignItems="center" sx={{ py: 0.5, flexWrap: { xs: 'wrap', sm: 'nowrap' } }}>
                        <Checkbox checked={a.on} onChange={(e) => put({ on: e.target.checked })} slotProps={{ input: { 'aria-label': l.productName } }} />
                        <Box sx={{ flex: 1, minWidth: 120 }}>
                          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                            {l.productName}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {l.quantity === null ? '' : `${qtyText(l.quantity, l.unit)} · `}
                            {fmtMoney(l.amount)}
                          </Typography>
                        </Box>
                        {a.on && !returning && (
                          <TextField size="small" label={t('Kabul edilen (TL)')} value={a.value} onChange={(e) => put({ value: e.target.value })} sx={{ width: 150 }} slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': t('{urun}: kabul edilen tutar', { urun: l.productName }) } }} />
                        )}
                      </Stack>
                    );
                  })}
                </Box>
              ) : (
                <TextField size="small" label={t('Kabul edilen tutar (TL)')} value={amount} onChange={(e) => setAmount(e.target.value)} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
              )}
              <TextField select size="small" label={t('Açılacak belge')} value={settlement} onChange={(e) => setSettlement(e.target.value as DisputeSettlement)}>
                <MenuItem value="PRICE_DIFFERENCE">{t('Fark faturası')}</MenuItem>
                {canReturn && <MenuItem value="RETURN">{t('İade faturası')}</MenuItem>}
                <MenuItem value="NONE">{t('Belge açma')}</MenuItem>
              </TextField>
              {needsDoc && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <TextField size="small" label={t('Belge no')} value={documentNo} onChange={(e) => setDocumentNo(e.target.value)} required sx={{ flex: 1 }} slotProps={{ htmlInput: { maxLength: 60 } }} />
                  <TextField size="small" type="date" label={t('Belge tarihi')} value={documentDate} onChange={(e) => setDocumentDate(e.target.value)} helperText={t('Boş bırakılırsa bugün')} slotProps={{ inputLabel: { shrink: true } }} />
                </Stack>
              )}
            </>
          )}
          {accepting && !blocked && (
            <Alert severity="info">
              {rich && internal && settlement === 'PRICE_DIFFERENCE'
                ? t('Fark faturası iki tarafa birlikte ve onaylı kesilir; ücret faturasında şubenin merkeze borcu düşer.')
                : needsDoc
                  ? t('Belge taslak olarak açılır; onaylanınca bakiyeye işler.')
                  : t('Kabul, bakiyeyi kendiliğinden değiştirmez: kabul edilen tutar için iade faturası ya da fark belgesi düzenleyin.')}
            </Alert>
          )}
          <TextField size="small" label={t('Çözüm notu')} value={note} onChange={(e) => setNote(e.target.value)} required multiline minRows={2} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          {error && <Alert severity="warning">{error}</Alert>}
          <ErrorAlert error={run.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={run.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={note.trim().length < 3 || run.isPending || blocked} onClick={submit}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** İtirazın kalemleri, kanıt dosyaları, iki şubenin yazışması ve sonucu. */
export function DisputeDetailDialog({ dispute: d, onClose }: { dispute: InvoiceDispute; onClose(): void }) {
  const [body, setBody] = useState('');
  const send = useRelMutation((api, text: string) => api.post(`/finance/invoice-disputes/${d.id}/messages`, { body: text }));
  const open = d.status === 'OPEN';
  const files = d.files ?? [];
  const messages = d.messages ?? [];
  const writable = open && (d.internal ? !!d.canReply : true);
  return (
    <Dialog open onClose={send.isPending ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="dispute-detail-title">
      <DialogTitle id="dispute-detail-title">{t('{no} itirazı', { no: d.invoice?.documentNo ?? '' })}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
            <StatusBadge status={DISPUTE_BADGE[d.status]} label={t(DISPUTE_STATUS_LABEL[d.status])} />
            <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(d.amount)}</Typography>
            <Typography variant="body2" color="text.secondary">
              {d.createdByName} · {fmtDateTime(d.createdAt)}
            </Typography>
          </Stack>
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
            {[d.reasonLabel, d.reason].filter((x, i, a) => x && a.indexOf(x) === i).join(' · ')}
          </Typography>
          {(d.lines ?? []).map((l) => (
            <Stack key={l.lineId} direction="row" justifyContent="space-between" spacing={2}>
              <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                {l.productName}
                {l.quantity === null ? '' : ` · ${qtyText(l.quantity, l.unit)}`}
              </Typography>
              <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {fmtMoney(l.amount)}
              </Typography>
            </Stack>
          ))}
          {!open && (
            <Alert severity={d.status === 'ACCEPTED' ? 'success' : 'info'}>
              {d.resolutionNote} ({d.resolvedByName})
              {d.status === 'ACCEPTED' && d.acceptedAmount != null && <div>{t('Kabul edilen: {tutar}', { tutar: fmtMoney(d.acceptedAmount) })}</div>}
              {d.settlementInvoiceId && (
                <div>
                  <Link component={RouterLink} to={invoicePath(d.settlementInvoiceId)} onClick={onClose}>
                    {d.internal ? t('Şubeye kesilen fark belgesi') : t('Açılan belgeyi gör')}
                  </Link>
                </div>
              )}
              {d.counterSettlementInvoiceId && (
                <div>
                  <Link component={RouterLink} to={invoicePath(d.counterSettlementInvoiceId)} onClick={onClose}>
                    {t('Merkezdeki karşılığı')}
                  </Link>
                </div>
              )}
              {d.followUp && <div>{t('İade ya da fark belgesi gerekir')}</div>}
            </Alert>
          )}
          <Box>
            <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
              {t('Kanıt dosyaları')}
            </Typography>
            {d.evidenceMissing && <Alert severity="warning" sx={{ mb: 1 }}>{t('Bu sebep için fotoğraf ya da belge ekleyin; dosya olmadan itiraz kabul edilemez.')}</Alert>}
            {files.length === 0 && !d.evidenceMissing && (
              <Typography variant="body2" color="text.secondary">
                {t('Dosya eklenmemiş.')}
              </Typography>
            )}
            <CaseFiles files={files} base={`/finance/invoice-disputes/${d.id}/files`} canAdd={writable} canRemove={writable} invalidate={RELATIONS_INVALIDATE} />
          </Box>
          {d.internal && (
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                {t('Yazışma')}
              </Typography>
              {messages.length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  {t('Henüz mesaj yok.')}
                </Typography>
              )}
              <Stack spacing={1} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
                {messages.map((m) => (
                  <Box component="li" key={m.id} sx={{ bgcolor: 'action.hover', borderRadius: 2, p: 1.25, alignSelf: m.side === 'RAISER' ? 'flex-start' : 'flex-end', maxWidth: '90%' }}>
                    <Typography variant="caption" color="text.secondary">
                      {m.byName} · {m.side === 'RAISER' ? t('İtiraz eden şube') : t('Faturayı kesen')} · {fmtDateTime(m.createdAt)}
                    </Typography>
                    <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                      {m.body}
                    </Typography>
                  </Box>
                ))}
              </Stack>
              {d.canReply && (
                <Stack direction="row" spacing={1} alignItems="flex-end" sx={{ mt: 1 }}>
                  <TextField size="small" fullWidth multiline maxRows={5} label={t('Mesaj')} value={body} onChange={(e) => setBody(e.target.value)} slotProps={{ htmlInput: { maxLength: 1000 } }} />
                  <Button variant="outlined" disabled={!body.trim() || send.isPending} onClick={() => send.mutate(body.trim(), { onSuccess: () => setBody('') })}>
                    {t('Gönder')}
                  </Button>
                </Stack>
              )}
              <ErrorAlert error={send.error} />
            </Box>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={send.isPending}>{t('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}
