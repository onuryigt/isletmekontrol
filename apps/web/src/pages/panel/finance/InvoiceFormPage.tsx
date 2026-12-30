/**
 * Tam sayfa fatura formu (55. aşama): `/panel/finans/faturalar/yeni?tur=alis|satis`
 * ve `/panel/finans/faturalar/:id/duzenle`. Pencere bileşeni sayfa kipinde
 * kullanılır; kaydedince belge açılır.
 */
import { Alert, Button } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { Link as RouterLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { ErrorAlert, Loading, RecordError } from '../../../components/common';
import { invoicePath, type InvoiceKind, useInvoice } from '../../../lib/ledger';
import { useSession } from '../../../lib/session';
import { InvoiceFormDialog } from './InvoiceFormDialog';
import { type FormRead, formReadPath } from './InvoiceFormReads';
import { useLedgerBranches } from './ledgerCommon';
import { t } from '../../../i18n';

const KIND_OF: Record<string, InvoiceKind> = { alis: 'PURCHASE', satis: 'SALES' };

export function InvoiceFormPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const scope = useLedgerBranches();
  const invoice = useInvoice(id);
  const kind = KIND_OF[params.get('tur') ?? ''] ?? 'PURCHASE';
  // Arka planda okunan belge (bildirimdeki bağlantı).
  const readId = id ? null : params.get('okunan');
  const { api, accountId } = useSession();
  const read = useQuery({ queryKey: ['invoice-form-read', accountId, readId], queryFn: () => api.get<FormRead>(formReadPath(readId!)), enabled: !!accountId && !!readId, staleTime: Infinity, retry: 1 });

  if (scope.scope.isPending || (id && invoice.isPending) || (readId && read.isPending)) return <Loading />;
  const error = scope.scope.error ?? (id ? invoice.error : null);
  if (error) return id ? <RecordError error={error} to="/panel/finans/faturalar" label={t('Faturalar')} /> : <ErrorAlert error={error} />;
  if (id && invoice.data && !invoice.data.can.edit) {
    return (
      <Alert
        severity="info"
        action={
          <Button color="inherit" size="small" component={RouterLink} to={invoicePath(id)}>
            {t('Belgeyi aç')}
          </Button>
        }
      >
        {t('Bu belge düzenlenemez: yalnızca taslak, onay bekleyen ya da reddedilen belgeyi girmeye yetkili kişi düzenler.')}
      </Alert>
    );
  }
  if (!id && !scope.branches.some((b) => b.canCreate)) {
    return <Alert severity="info">{t('Belge girebildiğiniz şube yok.')}</Alert>;
  }
  if (read.data?.invoiceId) {
    return <Alert severity="info" action={<Button color="inherit" size="small" component={RouterLink} to={invoicePath(read.data.invoiceId)}>{t('Belgeyi aç')}</Button>}>{t('Bu belge faturaya kaydedildi.')}</Alert>;
  }
  const readable = read.data && (read.data.status !== 'DISMISSED' && read.data.status !== 'CONFIRMED') ? read.data : undefined;
  const inBusiness = (b: { id: string; businessId: string; canCreate: boolean }) => b.canCreate && b.businessId === readable?.businessId;
  const branchId = readable ? (scope.branches.find((b) => b.id === scope.branchId && inBusiness(b)) ?? scope.branches.find(inBusiness))?.id : scope.branchId;
  return (
    <>
    {readId && <ErrorAlert error={read.error} />}
    <InvoiceFormDialog
      key={id ?? `${kind}${readId ?? ''}`}
      mode="page"
      invoice={id ? (invoice.data ?? null) : null}
      branches={scope.branches}
      initial={{ kind: readable ? 'PURCHASE' : kind, branchId, read: readable }}
      onClose={() => navigate(id ? invoicePath(id) : '/panel/finans/faturalar')}
      onSaved={(saved) => navigate(invoicePath(saved.id), { replace: true })}
    />
    </>
  );
}
