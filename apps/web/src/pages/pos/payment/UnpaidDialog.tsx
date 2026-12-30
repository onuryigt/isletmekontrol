/**
 * Ödenmez (POS_UNPAID): sebep zorunlu. Tutar ciroya girmez, ikram gibi
 * raporlanır. Yöntem yetkisiz personelde hiç görünmez (sunucu da 403 verir).
 */
import { fmtMoney } from '../../../lib/format';
import { useLanguage } from '../terminalLanguage';
import { ReasonPrompt, type ReasonValue } from './ReasonPrompt';

export function UnpaidDialog({ amount, name, reasons, onPay, onClose }: { amount: number; name: string; reasons: string[]; onPay(v: ReasonValue): Promise<void>; onClose(): void }) {
  const { t: tr } = useLanguage();
  return (
    <ReasonPrompt
      title={`${name}: ${fmtMoney(amount)}`}
      subtitle={tr('Bu tutar ciroya girmez; ikram raporunda liste değeriyle görünür.', 'This amount is not counted as revenue; it appears at list value in the complimentary report.')}
      reasons={reasons}
      effect={{ label: tr('Ödenmez yazılacak tutar', 'Amount to record as unpaid'), amount }}
      confirmLabel={`${tr('Ödenmez yaz', 'Record as unpaid')} · ${fmtMoney(amount)}`}
      danger
      onSubmit={onPay}
      onClose={onClose}
    />
  );
}
