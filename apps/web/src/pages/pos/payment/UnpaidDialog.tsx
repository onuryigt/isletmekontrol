/**
 * Ödenmez (POS_UNPAID): sebep zorunlu. Tutar ciroya girmez, ikram gibi
 * raporlanır. Yöntem yetkisiz personelde hiç görünmez (sunucu da 403 verir).
 */
import { fmtMoney } from '../../../lib/format';
import { ReasonPrompt, type ReasonValue } from './ReasonPrompt';

export function UnpaidDialog({ amount, name, reasons, onPay, onClose }: { amount: number; name: string; reasons: string[]; onPay(v: ReasonValue): Promise<void>; onClose(): void }) {
  return (
    <ReasonPrompt
      title={`${name}: ${fmtMoney(amount)}`}
      subtitle="Bu tutar ciroya girmez; ikram raporunda liste değeriyle görünür."
      reasons={reasons}
      effect={{ label: 'Ödenmez yazılacak tutar', amount }}
      confirmLabel={`Ödenmez yaz · ${fmtMoney(amount)}`}
      danger
      onSubmit={onPay}
      onClose={onClose}
    />
  );
}
