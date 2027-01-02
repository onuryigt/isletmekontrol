import 'reflect-metadata';
import type { Access } from '../access/access';
import { MODULE_KEYS } from '../modules/modules';
import { BillingService } from './billing.service';
import { BillingAmountError, DEFAULT_PRICING } from './pricing';

const actor = { accountId: 'a' } as Access;
const now = new Date('2027-06-01T00:00:00Z');

function fixture(overrides: Record<string, unknown> = {}) {
  const sub = {
    status: 'ACTIVE', period: 'YEARLY', branchLimit: 500, nextBranchLimit: null,
    nextPeriod: null, modules: [...MODULE_KEYS], nextModulesSet: false, nextModules: [],
    currentPeriodEnd: new Date('2027-01-01T00:00:00Z'), ...overrides,
  };
  const account = { status: 'ACTIVE', id: 'a', name: 'Zincir işletme', subscription: sub };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ pricing: {}, closed: [], revision: 0 }]),
    branch: { count: jest.fn().mockResolvedValue(400) },
    account: { findUnique: async () => account, findUniqueOrThrow: async () => account },
    subscription: { findUnique: async () => sub, update: jest.fn() },
    billingCard: { findMany: async () => [] },
      billingProfile: { findUnique: async () => null },
    payment: { findFirst: jest.fn(), findMany: async () => [], create: jest.fn() },
  };
  const db = { run: (_: unknown, fn: (client: typeof tx) => unknown) => fn(tx) };
  const provider = { enabled: true, chargeSaved: jest.fn() };
  const service = new BillingService(db as never, provider as never, { ...DEFAULT_PRICING, yearlyFreeMonths: 0 }, {} as never, {} as never);
  return { service, tx, provider };
}

describe('Mevcut aboneliğin faturalama sınırı', () => {
  it('eski fiyatı aşan yenilemeyi bildirirken hesap, abonelik ve geçmiş görünür', async () => {
    const { service, tx } = fixture();
    const data = await service.overview(actor, now);
    expect(data).toMatchObject({
      account: { status: 'ACTIVE', name: 'Zincir işletme' }, subscription: { branchLimit: 500 },
      payments: [], renewal: null, renewalError: expect.stringContaining('fatura sınırını'),
    });
    expect(tx.subscription.update).not.toHaveBeenCalled();
    await expect(service.changePeriod(actor, 'MONTHLY', now)).resolves.toEqual({ status: 'SCHEDULED' });
  });

  it('uygun planın yenileme bedelini normal döndürür', async () => {
    const { service } = fixture({ nextPeriod: 'MONTHLY' });
    const summary = await service.overview(actor, now);
    expect(summary.renewal?.totalKurus).toBe(189_816_000);
    expect(summary.renewalError).toBeUndefined();
  });

  it('yıllığa geçişi kaydetmeden önce gelecek şube adedini ve açık modülleri denetler', async () => {
    const { service, tx } = fixture({ period: 'MONTHLY' });
    await expect(service.changePeriod(actor, 'YEARLY', now)).rejects.toBeInstanceOf(BillingAmountError);
    expect(tx.subscription.update).not.toHaveBeenCalled();
    const scheduled = fixture({ period: 'MONTHLY', nextBranchLimit: 400 });
    await expect(scheduled.service.changePeriod(actor, 'YEARLY', now)).resolves.toEqual({ status: 'SCHEDULED' });
  });

  it('planlı yıllık dönemde yeni şube ve modül artışını tahsilattan önce denetler', async () => {
    const branch = fixture({ period: 'MONTHLY', branchLimit: 400, nextPeriod: 'YEARLY' });
    await expect(branch.service.changeBranches(actor, 500, now)).rejects.toBeInstanceOf(BillingAmountError);
    const modules = fixture({ period: 'MONTHLY', modules: [], nextPeriod: 'YEARLY' });
    await expect(modules.service.changeModules(actor, MODULE_KEYS, now)).rejects.toBeInstanceOf(BillingAmountError);
    for (const { tx, provider } of [branch, modules]) {
      expect(tx.payment.create).not.toHaveBeenCalled();
      expect(provider.chargeSaved).not.toHaveBeenCalled();
    }
  });

  it('yenileme sınırı aşılırsa kayıtlı karttan çekim başlatmaz', async () => {
    const { service, tx, provider } = fixture();
    await expect(service.renewAccount(actor.accountId, now)).rejects.toBeInstanceOf(BillingAmountError);
    expect(tx.payment.create).not.toHaveBeenCalled();
    expect(provider.chargeSaved).not.toHaveBeenCalled();
  });
});
