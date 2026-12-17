import { BadRequestException } from '@nestjs/common';

const statuses = ['Created', 'Picking', 'Invoiced', 'Cancelled', 'UnSupplied', 'Shipped', 'Delivered'] as const;
type Status = typeof statuses[number];
type Row = Record<string, unknown>;

export interface TgoPackage {
  id: string;
  storeId: string;
  status: Status;
  total: number;
  lines: { productId: string; quantity: number }[];
  payment: 'ONLINE' | 'CASH' | 'CARD';
  courier: 'OWN' | 'PLATFORM' | 'PICKUP';
}

function invalid(): never {
  // Kaynak yanıtta açık adres, PIN ve kişisel bilgiler bulunabilir.
  throw new BadRequestException('Trendyol Go yemek paketi doğrulanamadı.');
}

function row(input: unknown): Row {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid();
  return input as Row;
}

function identifier(input: unknown): string {
  if (typeof input === 'number' && Number.isSafeInteger(input) && input > 0) return String(input);
  if (typeof input === 'string' && /^[1-9]\d{0,19}$/.test(input)) return input;
  return invalid();
}

// Ondalıklı TL değerini kayan nokta ile çarpmadan kuruşa çevir.
function money(input: unknown): number {
  if (typeof input !== 'number' && typeof input !== 'string') invalid();
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(String(input));
  if (!match) invalid();
  const amount = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (amount > 2_147_483_647) invalid();
  return amount;
}

function paymentOf(input: unknown): TgoPackage['payment'] {
  const payment = row(input);
  if (payment.mealCard != null) invalid();
  if (payment.paymentType === 'PAY_WITH_CARD' && payment.onDelivery == null) return 'ONLINE';
  if (payment.paymentType !== 'PAY_WITH_ON_DELIVERY') invalid();
  // Yemek kartını nakit veya banka kartı olarak kaydetmeyiz.
  const tender = typeof payment.onDelivery === 'string' ? payment.onDelivery : row(payment.onDelivery).paymentType;
  if (tender === 'CASH' || tender === 'CARD') return tender;
  return invalid();
}

// Yalnızca tek paketin sınırlı önizlemesi. İletişim bilgileri, notlar ve
// ürün seçenekleri mutfak emri olarak kullanılmamalı veya istemciye taşınmamalı.
export function parseTgoPackage(input: unknown, storeId: string): TgoPackage {
  const p = row(input);
  if (typeof storeId !== 'string' || identifier(p.storeId) !== storeId) invalid();
  if (typeof p.id !== 'string' || !/^[a-zA-Z0-9]{64}$/.test(p.id)) invalid();
  const status = statuses.find(value => value === p.packageStatus);
  if (!status || (p.deliveryType !== 'GO' && p.deliveryType !== 'STORE')) invalid();
  if (p.storePickupSelected != null && typeof p.storePickupSelected !== 'boolean') invalid();
  if (p.storePickupSelected && p.deliveryType !== 'STORE') invalid();
  const courier = p.storePickupSelected ? 'PICKUP' : p.deliveryType === 'STORE' ? 'OWN' : 'PLATFORM';
  if (p.currency != null && p.currency !== 'TRY') invalid();
  const total = money(p.totalPrice);
  // Model 1 örneğinde totalDeliveryPrice, totalPrice tutarına dahil değil.
  if (p.totalDeliveryPrice != null) money(p.totalDeliveryPrice);
  if (!Array.isArray(p.lines) || !p.lines.length) invalid();
  const lineIds = new Set<string>();
  const itemIds = new Set<string>();
  const lines: TgoPackage['lines'] = [];
  let calculated = 0;
  const cancelled = status === 'Cancelled' || status === 'UnSupplied';
  for (const raw of p.lines) {
    const line = row(raw);
    const productId = identifier(line.productId);
    if (!Array.isArray(line.items) || !line.items.length) invalid();
    const unit = money(line.unitSellingPrice);
    if (line.price != null) money(line.price);
    for (const rawItem of line.items) {
      const item = row(rawItem);
      const id = identifier(item.lineItemId);
      if (lineIds.has(id)) invalid();
      lineIds.add(id);
      if (item.packageItemId != null) {
        const packageItemId = identifier(item.packageItemId);
        if (itemIds.has(packageItemId)) invalid();
        itemIds.add(packageItemId);
      }
      // Kısmi iptalde fiyatın hangi adede ait olduğu doğrulanmadan özet üretme.
      if (typeof item.isCancelled !== 'boolean' || (item.isCancelled && !cancelled)) invalid();
    }
    // Aynı ürün farklı seçeneklerle ayrı satırlarda bulunabilir.
    const quantity = line.items.length;
    calculated += unit * quantity;
    if (!Number.isSafeInteger(calculated) || calculated > total) invalid();
    lines.push({ productId, quantity });
  }
  if (calculated !== total) invalid();
  return { id: p.id, storeId, status, total, lines, payment: paymentOf(p.payment), courier };
}

export function exampleTgoPackage(storeId: string) {
  return {
    id: 'a'.repeat(64), storeId: identifier(storeId), testPackage: true, packageStatus: 'Created',
    deliveryType: 'GO', storePickupSelected: false, totalPrice: 250.50,
    payment: { paymentType: 'PAY_WITH_CARD', mealCard: null, onDelivery: null },
    lines: [{
      productId: 101, unitSellingPrice: 125.25, price: 125.25,
      items: [1, 2].map(lineItemId => ({ lineItemId, packageItemId: String(lineItemId + 10), isCancelled: false })),
    }],
  };
}
