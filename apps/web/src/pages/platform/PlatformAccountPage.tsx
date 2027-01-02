/** Tek hesabın yönetici görünümü ve destek işlemleri. Her işlem bir neden ister ve kayda geçer. */
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  Link,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ReactNode, useState } from 'react';
import { Link as RouterLink, useLocation, useParams } from 'react-router-dom';
import { adminPath } from '../../lib/staffSite';

import { ErrorAlert, Loading, PageHeader } from '../../components/common';
import { fmtDateTime, fmtDay, fmtMoney } from '../../lib/format';
import { INVOICE_STATUS, label, NOTICE_KIND, PAYMENT_KIND, PAYMENT_STATUS, stateLabel, SUB_STATUS } from './labels';
import { AccountAiCredits } from './AccountAiCredits';
import { AccountCoupons } from './AccountCoupons';
import { AccountFreeGrants } from './AccountFreeGrants';
import { AccountFranchise } from './AccountFranchise';
import { AccountBusinessModel } from './AccountBusinessModel';
import { BUSINESS_MODEL_LABEL } from '../../lib/businessModel';
import { AccountPosHealth } from './AccountPosHealth';
import { RemoteDeliverySettings } from './RemoteDeliverySettings';
import { AccountNavigator, BranchDirectory } from './AccountNavigator';
import { SupportConnect } from './SupportConnect';
import { AccountDetail, usePlatform, usePlatformMe, usePlatformQuery } from './platformApi';

type Action =
  | { kind: 'extend' }
  | { kind: 'suspend' }
  | { kind: 'restore' }
  | { kind: 'retry'; invoiceId: string }
  | { kind: 'mark'; invoiceId: string }
  | { kind: 'resend'; noticeId: string };

const TITLES: Record<Action['kind'], string> = {
  extend: 'Deneme süresini uzat',
  suspend: 'Hesabı askıya al',
  restore: 'Hesabı geri aç',
  retry: 'Faturayı yeniden dene',
  mark: 'Faturayı kesildi olarak işaretle',
  resend: 'E-postayı yeniden gönder',
};

const HELP: Record<Action['kind'], string> = {
  extend: 'Deneme, bugünden ya da şimdiki bitiş tarihinden (hangisi sonraysa) bu kadar gün uzar. Deneme hakkı engeli de kalkar.',
  suspend: 'Hesaptaki herkesin erişimi hemen kapanır. Veriler silinmez; geri açılınca her şey yerinde olur.',
  restore: 'Hesap, aboneliği varsa aktif, yoksa deneme durumuna döner.',
  retry: 'Fatura entegratöre hemen yeniden gönderilir.',
  mark: 'Faturayı entegratörün ekranından elle kestiyseniz numarasını buraya girin.',
  resend: 'E-posta, sessiz saatlere bakılmadan hemen yeniden gönderilir.',
};

function ActionDialog({ accountId, action, onClose }: { accountId: string; action: Action; onClose(): void }) {
  const p = usePlatform();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [days, setDays] = useState(7);
  const [number, setNumber] = useState('');
  const [documentType, setDocumentType] = useState<'E_ARSIV' | 'E_FATURA'>('E_ARSIV');
  const [done, setDone] = useState<string | null>(null);

  const base = `/platform/accounts/${accountId}`;
  const run = useMutation({
    mutationFn: async (): Promise<string> => {
      switch (action.kind) {
        case 'extend': {
          const r = await p.post<{ trialEndsAt: string }>(`${base}/extend-trial`, { reason, days });
          return `Deneme ${fmtDay(r.trialEndsAt)} tarihine uzatıldı.`;
        }
        case 'suspend':
          await p.post(`${base}/suspend`, { reason });
          return 'Hesap askıya alındı.';
        case 'restore':
          await p.post(`${base}/restore`, { reason });
          return 'Hesap geri açıldı.';
        case 'retry': {
          const r = await p.post<{ result: string }>(`${base}/invoices/${action.invoiceId}/retry`, { reason });
          if (r.result === 'issued') return 'Fatura kesildi.';
          if (r.result === 'busy') return 'Fatura şu an başka bir denemede; biraz sonra listeye bakın.';
          if (r.result === 'not_retryable') return 'Bu fatura yeniden denenemez.';
          return 'Fatura yine kesilemedi; son hata listede.';
        }
        case 'mark':
          await p.post(`${base}/invoices/${action.invoiceId}/mark-issued`, { reason, number, documentType });
          return 'Fatura kesildi olarak işaretlendi.';
        case 'resend': {
          const r = await p.post<{ delivered: boolean }>(`${base}/notices/${action.noticeId}/resend`, { reason });
          return r.delivered ? 'E-posta gönderildi.' : 'E-posta yine gönderilemedi; son hata listede.';
        }
      }
    },
    onSuccess: (msg) => {
      setDone(msg);
      qc.invalidateQueries({ queryKey: ['platform'] });
    },
  });

  const reasonOk = reason.trim().length >= 5;
  const numberOk = action.kind !== 'mark' || /^[A-Z0-9]{3}\d{13}$/.test(number.trim().toUpperCase());

  return (
    <Dialog open onClose={run.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{TITLES[action.kind]}</DialogTitle>
      <DialogContent>
        {done ? (
          <Alert severity="success" sx={{ mt: 1 }}>
            {done}
          </Alert>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography color="text.secondary">{HELP[action.kind]}</Typography>
            <ErrorAlert error={run.error} />
            {action.kind === 'extend' && (
              <TextField
                type="number"
                label="Gün"
                value={days}
                onChange={(e) => setDays(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
                inputProps={{ min: 1, max: 30 }}
                helperText="En çok 30 gün"
              />
            )}
            {action.kind === 'mark' && (
              <>
                <TextField label="Fatura numarası" placeholder="ABC2026000000001" value={number} onChange={(e) => setNumber(e.target.value.toUpperCase())} />
                <TextField select label="Belge türü" value={documentType} onChange={(e) => setDocumentType(e.target.value as 'E_ARSIV' | 'E_FATURA')}>
                  <MenuItem value="E_ARSIV">e-Arşiv</MenuItem>
                  <MenuItem value="E_FATURA">e-Fatura</MenuItem>
                </TextField>
              </>
            )}
            <TextField
              label="Neden"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              multiline
              minRows={2}
              required
              helperText="Kayda geçer. Ör. destek talebi numarası ya da müşteriyle yapılan görüşme."
              inputProps={{ maxLength: 500 }}
            />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={run.isPending}>{done ? 'Kapat' : 'Vazgeç'}</Button>
        {!done && (
          <Button
            variant="contained"
            color={action.kind === 'suspend' ? 'error' : 'primary'}
            disabled={run.isPending || !reasonOk || !numberOk}
            onClick={() => run.mutate()}
          >
            {TITLES[action.kind]}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <Card id={id} tabIndex={-1} variant="outlined" sx={{ mb: 2, scrollMarginTop: 100, overflowWrap: 'anywhere' }}>
      <CardContent>
        <Typography variant="h6" component="h2" gutterBottom>
          {title}
        </Typography>
        {children}
      </CardContent>
    </Card>
  );
}

function Fact({ k, v }: { k: string; v: ReactNode }) {
  return (
    <Grid size={{ xs: 12, sm: 6, md: 4 }}>
      <Typography variant="caption" color="text.secondary">
        {k}
      </Typography>
      <Typography component="div">{v}</Typography>
    </Grid>
  );
}

function Rows({ head, children, empty }: { head: string[]; children: ReactNode[]; empty: string }) {
  if (!children.length) return <Typography color="text.secondary">{empty}</Typography>;
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            {head.map((h) => (
              <TableCell key={h}>{h}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>{children}</TableBody>
      </Table>
    </Box>
  );
}

export function PlatformAccountPage() {
  const { id = '' } = useParams();
  return <AccountWorkspace key={id} id={id} />;
}

function AccountWorkspace({ id }: { id: string }) {
  const me = usePlatformMe();
  const { state } = useLocation();
  const list = typeof state?.list === 'string' && state.list.startsWith('?') ? state.list : '';
  const fromTicket = typeof state?.fromTicket === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(state.fromTicket)
    ? state.fromTicket : null;
  const returnPath = fromTicket ? adminPath('/destek/') + fromTicket : adminPath('/hesaplar') + list;
  const back = fromTicket ? { inbox: state?.inbox, supportQuery: state?.supportQuery } : { accountQuery: state?.accountQuery };

  const role = me.data?.isPlatformAdmin ? me.data.role : null;
  const billing = role === 'ADMIN' || role === 'OPERATIONS';
  const technical = role === 'ADMIN' || role === 'SUPPORT';
  const q = usePlatformQuery<AccountDetail>(['account', id, role], `/platform/accounts/${id}`, !!id);
  const [action, setAction] = useState<Action | null>(null);
  const isAdmin = role === 'ADMIN';

  if (q.isPending) return <Loading />;
  if (q.isError || !q.data) {
    return (
      <>
        <ErrorAlert error={q.error} />
        <Button component={RouterLink} to={returnPath} state={back}>
          {fromTicket ? 'Destek talebine dön' : 'Hesaplara dön'}
        </Button>
      </>
    );
  }
  const d = q.data;
  const a = d.account;
  const st = stateLabel(a.effective);
  const owner = d.members.find((m) => m.isOwner);
  const canExtend = billing && a.status === 'TRIAL' && !a.deletionScheduledFor;

  return (
    <>
      <Link component={RouterLink} to={returnPath} state={back} sx={{ mb: 1, display: 'inline-block' }}>
        {fromTicket ? '← Destek talebine dön' : '← Hesaplar'}
      </Link>
      <PageHeader
        title={a.name}
        subtitle={owner ? `${owner.fullName} · ${owner.email}` : undefined}
        action={<Chip color={st.color} label={st.label} />}
      />

      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
        {technical && <SupportConnect account={{ id: a.id, name: a.name }} />}
        <Button variant="outlined" onClick={() => void q.refetch()} disabled={q.isFetching}>Hesabı yenile</Button>
        {canExtend && (
          <Button variant="outlined" onClick={() => setAction({ kind: 'extend' })}>
            Denemeyi uzat
          </Button>
        )}
        {isAdmin && a.status !== 'SUSPENDED' && (
          <Button variant="outlined" color="error" onClick={() => setAction({ kind: 'suspend' })}>
            Askıya al
          </Button>
        )}
        {isAdmin && a.status === 'SUSPENDED' && (
          <Button variant="outlined" onClick={() => setAction({ kind: 'restore' })}>
            Geri aç
          </Button>
        )}
      </Stack>

      {a.status === 'SUSPENDED' && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {fmtDateTime(a.suspendedAt ?? a.createdAt)} tarihinde askıya alındı{a.suspendedReason ? `: ${a.suspendedReason}` : '.'}
        </Alert>
      )}

      <AccountNavigator data={d} role={role} />

      {technical && (
        <Section id="kasa" title="Kasa tanılama">
          <AccountPosHealth key={a.id} accountId={a.id} />
        </Section>
      )}

      <Section id="bilgiler" title="Hesap">
        <Grid container spacing={2}>
          <Fact k="Hesap kimliği" v={<Box sx={{ userSelect: 'all', fontSize: 13 }}>{a.id}</Box>} />
          <Fact k="Açılış" v={fmtDay(a.createdAt)} />
          {a.signupSource && <Fact k="Kayıt kaynağı" v={[a.signupSource.source, a.signupSource.medium, a.signupSource.campaign].filter(Boolean).join(' · ')} />}
          {owner?.marketingEmails !== undefined && <Fact k="Tanıtım e-postası" v={owner.marketingEmails ? 'Sahibi izin verdi' : 'İzin yok'} />}
          {a.businessModel && <Fact k="İşletme türü" v={BUSINESS_MODEL_LABEL[a.businessModel]} />}
          <Fact k="Deneme bitişi" v={a.trialEndsAt ? fmtDay(a.trialEndsAt) : '—'} />
          <Fact k="Erişim bitişi" v={a.accessEndsAt ? fmtDay(a.accessEndsAt) : '—'} />
          {a.trialDeniedReason && <Fact k="Deneme engeli" v={a.trialDeniedReason} />}
          {a.deletionScheduledFor && <Fact k="Silinecek" v={fmtDay(a.deletionScheduledFor)} />}
          <Fact k="İşletme / şube" v={`${d.businesses.filter((b) => !b.archivedAt).length} / ${d.branches.filter((b) => !b.archivedAt).length}`} />
          {billing && (<>
            <Fact
              k="Abonelik"
              v={
                d.subscription
                  ? `${label(SUB_STATUS, d.subscription.status)} · ${d.subscription.branchLimit} şube · ${d.subscription.period === 'YEARLY' ? 'yıllık' : 'aylık'}`
                  : 'Yok'
              }
            />
            {d.subscription && <Fact k="Dönem sonu" v={`${fmtDay(d.subscription.currentPeriodEnd)}${d.subscription.cancelAtPeriodEnd ? ' (yenilenmeyecek)' : ''}`} />}
            {d.subscription?.paymentMethodLabel && <Fact k="Kart" v={d.subscription.paymentMethodLabel} />}
            {d.billingProfile && <Fact k="Fatura bilgisi" v={`${d.billingProfile.name} · ${d.billingProfile.taxId}`} />}
          </>)}
        </Grid>
      </Section>

      {isAdmin && (
        <Section id="franchise" title="İşletme türü ve franchise">
          {a.businessModel && (
            <AccountBusinessModel key={a.id + a.businessModel} accountId={a.id} accountName={a.name} model={a.businessModel}
              activeBranches={d.branches.filter((b) => !b.archivedAt).length} onChanged={() => void q.refetch()} />
          )}
          <AccountFranchise key={a.id} accountId={a.id} accountName={a.name} />
        </Section>
      )}
      {isAdmin && (
        <Section id="ucretsiz" title="Ücretsiz süre">
          <AccountFreeGrants key={a.id} accountId={a.id} accountName={a.name} />
        </Section>
      )}
      {isAdmin && (
        <Section id="kupon" title="İndirim kodları">
          <AccountCoupons key={a.id} accountId={a.id} accountName={a.name} />
        </Section>
      )}
      {isAdmin && (
        <Section id="kredi" title="Yapay zekâ kredileri">
          <AccountAiCredits key={a.id} accountId={a.id} accountName={a.name} />
        </Section>
      )}

      <Section id="kisiler" title="Kişiler">
        <Rows head={['Ad', 'E-posta', 'Rol', 'Doğrulandı']} empty="Kişi yok.">
          {d.members.map((m) => (
            <TableRow key={m.id}>
              <TableCell>{m.fullName}</TableCell>
              <TableCell>{m.email}</TableCell>
              <TableCell>{m.role}</TableCell>
              <TableCell>{m.emailVerified ? 'Evet' : 'Hayır'}</TableCell>
            </TableRow>
          ))}
        </Rows>
      </Section>

      <Section id="subeler" title="İşletmeler ve şubeler">
        <BranchDirectory businesses={d.businesses} branches={d.branches} />
      </Section>

      {billing && (a.effective.status === 'TRIAL' || a.effective.status === 'ACTIVE') && (
        <Section id="teslimat" title="Paket servis ayarları">
          <RemoteDeliverySettings key={a.id} accountId={a.id} />
        </Section>
      )}

      {billing && (<>
        <Section id="odemeler" title="Son ödemeler">
          <Rows head={['Tarih', 'Tür', 'Tutar', 'Durum', 'Neden']} empty="Ödeme yok.">
            {d.payments.map((r) => {
              const s = PAYMENT_STATUS[r.status] ?? { label: r.status, color: 'default' as const };
              return (
                <TableRow key={r.id}>
                  <TableCell>{fmtDateTime(r.createdAt)}</TableCell>
                  <TableCell>{label(PAYMENT_KIND, r.kind)}</TableCell>
                  <TableCell>{fmtMoney(r.totalKurus)}</TableCell>
                  <TableCell>
                    <Chip size="small" color={s.color} label={s.label} />
                  </TableCell>
                  <TableCell>{r.failureReason ?? '—'}</TableCell>
                </TableRow>
              );
            })}
          </Rows>
        </Section>

        <Section id="faturalar" title="Faturalar">
          <Rows head={['Tarih', 'Tutar', 'Durum', 'Deneme', 'Son hata', '']} empty="Fatura yok.">
            {d.invoices.map((r) => {
              const s = INVOICE_STATUS[r.status] ?? { label: r.status, color: 'default' as const };
              const open = r.status === 'FAILED' || r.status === 'MANUAL';
              return (
                <TableRow key={r.id}>
                  <TableCell>{fmtDateTime(r.createdAt)}</TableCell>
                  <TableCell>{fmtMoney(r.totalKurus)}</TableCell>
                  <TableCell>
                    <Chip size="small" color={s.color} label={s.label} />
                    {r.number && (
                      <Typography variant="caption" display="block">
                        {r.number}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>{r.attempts}{r.nextAttemptAt && <Typography variant="caption" display="block">Sıradaki · {fmtDateTime(r.nextAttemptAt)}</Typography>}</TableCell>
                  <TableCell>{r.lastError ?? '—'}</TableCell>
                  <TableCell align="right">
                    {open && d.providerEnabled && (
                      <Button size="small" onClick={() => setAction({ kind: 'retry', invoiceId: r.id })}>
                        Yeniden dene
                      </Button>
                    )}
                    {open && (
                      <Button size="small" onClick={() => setAction({ kind: 'mark', invoiceId: r.id })}>
                        Kesildi olarak işaretle
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </Rows>
        </Section>

        <Section id="iletiler" title="Abonelik e-postaları">
          <Rows head={['Tarih', 'E-posta', 'Durum', 'Son hata', '']} empty="E-posta yok.">
            {d.notices.map((r) => {
              const delivered = !!r.sentAt && (r.recipientCount ?? 0) > 0;
              return (
                <TableRow key={r.id}>
                  <TableCell>{fmtDateTime(r.createdAt)}</TableCell>
                  <TableCell>{label(NOTICE_KIND, r.kind)}</TableCell>
                  <TableCell>{delivered ? <Chip size="small" color="success" label="Gönderildi" /> : <Chip size="small" label={r.lastError ? 'Gönderilemedi' : 'Sırada'} />}</TableCell>
                  <TableCell>{r.lastError ?? '—'}</TableCell>
                  <TableCell align="right">
                    {!delivered && (
                      <Button size="small" onClick={() => setAction({ kind: 'resend', noticeId: r.id })}>
                        Yeniden gönder
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </Rows>
        </Section>
      </>)}

      {technical && (<>
        <Section id="oturumlar" title="Görüntülemeler">
          <Rows head={['Başlangıç', 'Bitiş', 'Neden']} empty="Bu hesap hiç görüntülenmedi.">
            {d.views.map((v) => (
              <TableRow key={v.id}>
                <TableCell>{fmtDateTime(v.startedAt)}</TableCell>
                <TableCell>{fmtDateTime(v.endedAt ?? v.expiresAt)}</TableCell>
                <TableCell>{v.reason}</TableCell>
              </TableRow>
            ))}
          </Rows>
        </Section>
      </>)}

      {isAdmin && (<>
        <Section id="kayit" title="Bu hesapta yönetici işlemleri">
          <Button size="small" component={RouterLink} to={adminPath('/kayit') + '?' + new URLSearchParams({ accountId: a.id })} sx={{ mb: 1 }}>
            Tüm kaydı gör
          </Button>
          <Rows head={['Zaman', 'İşlem', 'Neden']} empty="Kayıt yok.">
            {d.audits.map((r) => (
              <TableRow key={r.id}>
                <TableCell>{fmtDateTime(r.createdAt)}</TableCell>
                <TableCell>{r.label}</TableCell>
                <TableCell>{r.reason ?? '—'}</TableCell>
              </TableRow>
            ))}
          </Rows>
        </Section>
      </>)}

      {action && <ActionDialog accountId={a.id} action={action} onClose={() => setAction(null)} />}
    </>
  );
}
