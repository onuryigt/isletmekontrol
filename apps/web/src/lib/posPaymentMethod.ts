import type { SalePackage } from './pos';

type Method = SalePackage['paymentMethods'][number];

// Panel ve kasada aynı yöntem kuralı kullanılır. Panel çevrimdışı kasa kodunu yüklememeli.
export const isTerminalMethod = (m: Method) => !!m.terminalType && ['CARD', 'MEAL_CARD_APP', 'MOBILE', 'BANK_QR'].includes(m.terminalType);
export const isExternalCard = (m: Method) => isTerminalMethod(m)
  ? m.terminalAvailable === false
  : ['CARD', 'MEAL_CARD', 'MOBILE'].includes(m.kind);
export const buttonMethod = (m: Method, drawer = false) =>
  (!drawer || m.openDrawer !== false) && (m.kind === 'CASH' ||
    ((m.kind === 'CARD' || m.kind === 'MEAL_CARD') &&
      (!m.terminalType || m.terminalType === 'NONE' || m.terminalType === 'CARD' || m.terminalType === 'MEAL_CARD_APP') &&
      (!isExternalCard(m) || m.allowCloseWithoutIntegration !== false)));
