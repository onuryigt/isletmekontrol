/**
 * Tam sayfa fatura formu (55. aşama): `/panel/finans/faturalar/yeni?tur=alis|satis`
 * ve `/panel/finans/faturalar/:id/duzenle`. Pencere bileşeni sayfa kipinde
 * kullanılır; kaydedince belge açılır.
 */
import { Alert, Button } from '@mui/material';
import { Link as RouterLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../../components/common';
import { invoicePath, type InvoiceKind, useInvoice } from '../../../lib/ledger';
import { InvoiceFormDialog } from './InvoiceFormDialog';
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

  if (scope.scope.isPending || (id && invoice.isPending)) return <Loading />;
  const error = scope.scope.error ?? (id ? invoice.error : null);
  if (error) return <ErrorAlert error={error} />;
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
  return (
    <InvoiceFormDialog
      key={id ?? kind}
      mode="page"
      invoice={id ? (invoice.data ?? null) : null}
      branches={scope.branches}
      initial={{ kind, branchId: scope.branchId }}
      onClose={() => navigate(id ? invoicePath(id) : '/panel/finans/faturalar')}
      onSaved={(saved) => navigate(invoicePath(saved.id), { replace: true })}
    />
  );
}
