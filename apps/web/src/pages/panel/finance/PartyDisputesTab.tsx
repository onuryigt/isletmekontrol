/**
 * Fatura itirazları: cari sayfasında "İtirazlar" sekmesi ve fatura
 * ayrıntısına takılabilen `InvoiceDisputePanel`. Kabul edilen itiraz bakiyeyi
 * kendiliğinden değiştirmez; iade ya da fark belgesi gerektiği hatırlatılır.
 */
import { Alert, Box, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { type PartyDetail, useInvoices } from '../../../lib/ledger';
import { DISPUTE_BADGE, type InvoiceDispute, kurusInput, parseKurus, useInvoiceDisputes, usePartyDisputes, useRelMutation } from '../../../lib/partyRelations';
import { t } from '../../../i18n';

const NUM = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } as const;

/** Yeni itiraz penceresi. `invoices` verilirse fatura seçilir; verilmezse `invoiceId` sabittir. */
export function DisputeDialog(props: { invoiceId?: string; invoiceTotal?: number; invoices?: { id: string; label: string; total: number }[]; onClose(): void }) {
  const [invoiceId, setInvoiceId] = useState(props.invoiceId ?? '');
  const total = props.invoiceTotal ?? props.invoices?.find((i) => i.id === invoiceId)?.total ?? 0;
  const [raisedBy, setRaisedBy] = useState<'US' | 'PARTY'>('PARTY');
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useRelMutation((api, body: object) => api.post<InvoiceDispute>(`/finance/invoices/${invoiceId}/disputes`, body));
  const submit = () => {
    if (!invoiceId) return setError(t('Faturayı seçin.'));
    if (reason.trim().length < 3) return setError(t('Gerekçeyi yazın.'));
    const kurus = amount.trim() ? parseKurus(amount) : total;
    if (!kurus || kurus <= 0) return setError(t('İtiraz edilen tutarı girin.'));
    if (total && kurus > total) return setError(t('İtiraz edilen tutar fatura toplamını aşamaz.'));
    setError(null);
    save.mutate({ raisedBy, reason: reason.trim(), amount: kurus }, { onSuccess: props.onClose });
  };
  return (
    <Dialog open onClose={props.onClose} fullWidth maxWidth="xs" aria-labelledby="dispute-title">
      <DialogTitle id="dispute-title">{t('Faturaya itiraz')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {props.invoices && (
            <TextField select size="small" label={t('Fatura')} value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} required>
              {props.invoices.map((i) => (
                <MenuItem key={i.id} value={i.id}>
                  {i.label}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField select size="small" label={t('İtiraz eden')} value={raisedBy} onChange={(e) => setRaisedBy(e.target.value as 'US' | 'PARTY')}>
            <MenuItem value="PARTY">{t('Karşı taraf')}</MenuItem>
            <MenuItem value="US">{t('Biz')}</MenuItem>
          </TextField>
          <TextField size="small" label={t('Gerekçe')} value={reason} onChange={(e) => setReason(e.target.value)} required multiline minRows={2} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          <TextField
            size="small"
            label={t('İtiraz edilen tutar (TL)')}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            helperText={total ? t('Boş bırakılırsa faturanın tamamı ({tutar})', { tutar: fmtMoney(total) }) : undefined}
            placeholder={total ? kurusInput(total) : undefined}
            slotProps={{ htmlInput: { inputMode: 'decimal' } }}
          />
          {error && <Alert severity="warning">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function ResolveDialog({ dispute, onClose }: { dispute: InvoiceDispute; onClose(): void }) {
  const [outcome, setOutcome] = useState<'ACCEPTED' | 'REJECTED'>('ACCEPTED');
  const [note, setNote] = useState('');
  const run = useRelMutation((api, body: object) => api.post<InvoiceDispute>(`/finance/invoice-disputes/${dispute.id}/resolve`, body));
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="resolve-title">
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
          {outcome === 'ACCEPTED' && <Alert severity="info">{t('Kabul, bakiyeyi kendiliğinden değiştirmez: kabul edilen tutar için iade faturası ya da fark belgesi düzenleyin.')}</Alert>}
          <TextField size="small" label={t('Çözüm notu')} value={note} onChange={(e) => setNote(e.target.value)} required multiline minRows={2} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          <ErrorAlert error={run.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={note.trim().length < 3 || run.isPending} onClick={() => run.mutate({ outcome, note: note.trim() }, { onSuccess: onClose })}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** İtiraz tablosu (cari sekmesi ve itirazlı fatura listesi). */
export function DisputeTable({ items, showParty, canResolve, onResolve, onOpenInvoice }: { items: InvoiceDispute[]; showParty?: boolean; canResolve?: boolean; onResolve?(d: InvoiceDispute): void; onOpenInvoice?(id: string): void }) {
  return (
    <TableContainer component={Card}>
      <Table size="small" aria-label={t('Fatura itirazları')}>
        <TableHead>
          <TableRow>
            <TableCell>{t('Fatura')}</TableCell>
            {showParty && <TableCell>{t('Cari')}</TableCell>}
            <TableCell align="right">{t('İtiraz')}</TableCell>
            <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{t('Gerekçe')}</TableCell>
            <TableCell>{t('Durum')}</TableCell>
            {canResolve && <TableCell />}
          </TableRow>
        </TableHead>
        <TableBody>
          {items.map((d) => (
            <TableRow key={d.id}>
              <TableCell>
                {onOpenInvoice ? (
                  <Button size="small" sx={{ p: 0, minWidth: 0, textTransform: 'none' }} onClick={() => onOpenInvoice(d.invoiceId)} aria-label={t('{no} faturasını aç', { no: d.invoice?.documentNo ?? '' })}>
                    {d.invoice?.documentNo ?? t('Fatura')}
                  </Button>
                ) : (
                  (d.invoice?.documentNo ?? t('Fatura'))
                )}
                <Typography variant="caption" color="text.secondary" component="div">
                  {d.invoice ? `${d.invoice.kindLabel} · ${fmtDate(d.invoice.documentDate)} · ${fmtMoney(d.invoice.grandTotal)}` : ''}
                </Typography>
              </TableCell>
              {showParty && <TableCell>{d.partyName ?? '–'}</TableCell>}
              <TableCell align="right" sx={NUM}>
                {fmtMoney(d.amount)}
                <Typography variant="caption" color="text.secondary" component="div">
                  {d.raisedByLabel}
                </Typography>
              </TableCell>
              <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' }, maxWidth: 280 }}>
                {d.reason}
                {d.resolutionNote && (
                  <Typography variant="caption" color="text.secondary" component="div">
                    {t('Çözüm:')}{' '}{d.resolutionNote} ({d.resolvedByName})
                  </Typography>
                )}
              </TableCell>
              <TableCell>
                <StatusBadge status={DISPUTE_BADGE[d.status]} label={d.statusLabel} />
                {d.followUp && (
                  <Typography variant="caption" color="warning.main" component="div" sx={{ maxWidth: 200 }}>
                    {t('İade ya da fark belgesi gerekir')}
                  </Typography>
                )}
              </TableCell>
              {canResolve && (
                <TableCell align="right">
                  {d.status === 'OPEN' && onResolve && (
                    <Button size="small" onClick={() => onResolve(d)} aria-label={t('{no} itirazını sonuçlandır', { no: d.invoice?.documentNo ?? '' })}>
                      {t('Sonuçlandır')}
                    </Button>
                  )}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

export function PartyDisputesTab({ p, onOpenInvoice }: { p: PartyDetail; onOpenInvoice(id: string): void }) {
  const list = usePartyDisputes(p.id);
  const invoices = useInvoices({ partyId: p.id });
  const [adding, setAdding] = useState(false);
  const [resolving, setResolving] = useState<InvoiceDispute | null>(null);
  const choices = (invoices.data?.items ?? [])
    .filter((i) => (i.kind === 'SALES' || i.kind === 'PURCHASE') && i.status !== 'CANCELLED' && i.status !== 'REJECTED')
    .map((i) => ({ id: i.id, label: `${i.kindLabel} ${i.documentNo} · ${fmtDate(i.documentDate)} · ${fmtMoney(i.grandTotal)}`, total: i.grandTotal }));
  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          {t('Tutarı, kalemi ya da teslimi tartışmalı faturaları izleyin. Bir faturada aynı anda tek açık itiraz olur.')}
        </Typography>
        {p.canManage && !p.archived && (
          <Button variant="contained" onClick={() => setAdding(true)} disabled={invoices.isPending || choices.length === 0}>
            {t('İtiraz ekle')}
          </Button>
        )}
      </Stack>
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />
      {list.data && list.data.open > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t('{n} açık itiraz, toplam {tutar}.', { n: list.data.open, tutar: fmtMoney(list.data.openAmount) })}
        </Alert>
      )}
      {list.data && list.data.items.length === 0 && <EmptyState title={t('İtiraz yok')} text={t('Bu carinin faturalarına kaydedilmiş itiraz yok.')} />}
      {list.data && list.data.items.length > 0 && <DisputeTable items={list.data.items} canResolve onResolve={setResolving} onOpenInvoice={onOpenInvoice} />}
      {adding && <DisputeDialog invoices={choices} onClose={() => setAdding(false)} />}
      {resolving && <ResolveDialog dispute={resolving} onClose={() => setResolving(null)} />}
    </Box>
  );
}

/**
 * Fatura ayrıntısında itiraz bölümü: açık itiraz rozeti, geçmiş, yeni itiraz
 * ve sonuçlandırma. Yalnız alış ve satış faturasında anlamlıdır.
 */
export function InvoiceDisputePanel({ invoiceId, invoiceTotal }: { invoiceId: string; invoiceTotal: number }) {
  const q = useInvoiceDisputes(invoiceId);
  const [adding, setAdding] = useState(false);
  const [resolving, setResolving] = useState<InvoiceDispute | null>(null);
  const d = q.data;
  return (
    <SectionCard
      title={t('İtiraz')}
      subtitle={d?.open ? t('Açık itiraz: {tutar} ({raisedByLabel})', { tutar: fmtMoney(d.open.amount), raisedByLabel: d.open.raisedByLabel }) : t('Açık itiraz yok')}
      action={
        d?.canDispute && !d.open ? (
          <Button size="small" onClick={() => setAdding(true)}>
            {t('İtiraz ekle')}
          </Button>
        ) : undefined
      }
    >
      {q.isPending && <Loading rows={1} />}
      <ErrorAlert error={q.error} />
      {d && d.items.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          {t('Bu faturaya itiraz kaydedilmemiş.')}
        </Typography>
      )}
      {d && d.items.length > 0 && <DisputeTable items={d.items} canResolve={d.canResolve} onResolve={setResolving} />}
      {d?.open && <DisputeMailBox dispute={d.open} canSend={d.canDispute} />}
      {adding && <DisputeDialog invoiceId={invoiceId} invoiceTotal={invoiceTotal} onClose={() => setAdding(false)} />}
      {resolving && <ResolveDialog dispute={resolving} onClose={() => setResolving(null)} />}
    </SectionCard>
  );
}

/**
 * u-muhasebe B15: açık itirazı tedarikçiye e-postayla gönderme ve
 * bağlantıdan gelen cevabı gösterme (mutabakat mektubundaki yol).
 */
export function DisputeMailBox({ dispute, canSend }: { dispute: InvoiceDispute; canSend: boolean }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const email = useRelMutation((api, body: { to?: string }) => api.post(`/finance/invoice-disputes/${dispute.id}/email`, body));
  const ours = dispute.raisedBy === 'US';
  return (
    <Stack spacing={1} sx={{ mt: 2 }}>
      {dispute.partyReply && (
        <Alert severity={dispute.partyReply === 'ACCEPTED' ? 'success' : 'warning'} aria-label={t('Tedarikçinin cevabı')}>
          {dispute.partyReplyName ?? t('Karşı taraf')} {dispute.partyRepliedAt ? t('{tarih} günü ', { tarih: fmtDate(dispute.partyRepliedAt) }) : ''}
          {dispute.partyReply === 'ACCEPTED' ? t('itirazı kabul etti') : t('itirazı kabul etmedi')}
          {dispute.partyReplyNote ? `: ${dispute.partyReplyNote}` : '.'}{' '}{t('İtirazı sonuçlandırmak yine sizin kararınız.')}
        </Alert>
      )}
      {ours && (
        <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
          <Typography variant="body2" color="text.secondary" sx={{ flex: 1, minWidth: 200 }}>
            {dispute.emailCount
              ? t('Tedarikçiye {n} kez gönderildi (son: {kime}).', { n: dispute.emailCount, kime: `${dispute.emailedTo ?? ''}${dispute.emailedAt ? `, ${fmtDate(dispute.emailedAt)}` : ''}` }) + ' ' + (dispute.linkOpenedAt ? t('Bağlantı {tarih} günü açıldı.', { tarih: fmtDate(dispute.linkOpenedAt) }) : t('Bağlantı henüz açılmadı.'))
              : t('İtiraz tedarikçiye henüz gönderilmedi.')}
          </Typography>
          {canSend && (
            <Button size="small" variant="outlined" onClick={() => setOpen(true)}>
              {dispute.emailCount ? t('Yeniden gönder') : t('Tedarikçiye gönder')}
            </Button>
          )}
        </Stack>
      )}
      {open && (
        <Dialog open onClose={() => setOpen(false)} fullWidth maxWidth="xs">
          <DialogTitle>{t('İtirazı tedarikçiye gönder')}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Alert severity="info">{t('E-postadaki bağlantıdan tedarikçi itirazı görür ve "Kabul ediyoruz / Kabul etmiyoruz" cevabını açıklamasıyla verir; cevap bu faturaya düşer.')}</Alert>
              <TextField size="small" type="email" label={t('Alıcı')} helperText={t('Boş bırakılırsa cari kartındaki adres kullanılır.')} value={to} onChange={(e) => setTo(e.target.value)} />
              <ErrorAlert error={email.error} />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpen(false)}>{t('Vazgeç')}</Button>
            <Button variant="contained" disabled={email.isPending} onClick={() => email.mutate(to.trim() ? { to: to.trim() } : {}, { onSuccess: () => setOpen(false) })}>
              {t('Gönder')}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Stack>
  );
}
