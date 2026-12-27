import { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import type { FranchiseDailyRow } from '../franchise-office/franchise-daily';
import { BRIEF_KIND, briefBranches, briefUpdate, briefView, dueBriefDay, nextBrief, renderBrief } from './assistant-brief';
import { categoryOf, toStored, wantsEmail, wantsInApp, wantsPush } from './preferences';

const branch = { id: 'b', name: 'Rıhtım', businessName: 'İskele', currency: 'TRY', timezone: 'Europe/Istanbul', cutoffHour: 4 };
const pref = { assistantBriefBranchId: 'b', assistantBriefHour: 9, assistantBriefRisksOnly: false, assistantBriefLastDay: null, assistantBriefNextAt: new Date('2026-10-10T06:00:00Z') };
const today = new Date('2026-10-10T06:15:00Z');
const row: FranchiseDailyRow = {
  branchId: 'b', businessId: 'biz', branch: 'Rıhtım', business: 'İskele', city: null, receipts: 27, avgBasket: 20000,
  net: 540000, prevNet: 600000, prevReceipts: 29, discount: 0, treat: 0, cancelledCount: 0, cancelledTotal: 0,
  returnCount: 0, returnTotal: 0, currency: 'TRY', currencies: ['TRY'], currencyTotals: [], change: -10, share: 100, rank: 1, alerts: [],
};

describe('Kanıtlı günlük şube özeti', () => {
  it('ilk başta kapalı, başka üyeye veya hesaba ait şube kabul edilmez', () => {
    expect(briefView(null, [branch]).assistantBrief).toMatchObject({ enabled: false, branchId: null });
    expect(briefView(pref, []).assistantBrief).toMatchObject({ enabled: false, branchId: null });
    expect(briefView(pref, []).assistantBriefNextAt).toBeNull();
    const input = { enabled: true, branchId: 'yabancı', sendHour: 9, risksOnly: false };
    expect(() => briefUpdate(input, [branch], pref, today)).toThrow();
    expect(briefUpdate({ ...input, enabled: false }, [], pref, today)).toMatchObject({ assistantBriefBranchId: null, assistantBriefNextAt: null });
  });

  it('hiç seçilmemiş özet ile şubesine şu an ulaşılamayan özeti ayırır, şubeyi ele vermez', () => {
    expect(briefView(null, [branch]).assistantBriefPaused).toBe(false);
    expect(briefView({ ...pref, assistantBriefBranchId: null }, [branch]).assistantBriefPaused).toBe(false);
    expect(briefView(pref, [branch])).toMatchObject({ assistantBriefPaused: false, assistantBrief: { enabled: true, branchId: 'b' } });
    const other = { ...branch, id: 'c', name: 'Başka' };
    expect(briefView(pref, [other])).toEqual({
      assistantBriefBranches: [other], assistantBriefPaused: true, assistantBriefNextAt: null,
      assistantBrief: { enabled: false, branchId: null, sendHour: 9, risksOnly: false },
    });
  });

  it('kayıtlı seçimi yalnız diğer alanlar kaydedilince korur, açık kapatmada ve yeni seçimde bırakır', () => {
    const other = { ...branch, id: 'c' };
    const off = { enabled: false, sendHour: 15, risksOnly: true };
    const kept = { assistantBriefBranchId: 'b', assistantBriefHour: 15, assistantBriefRisksOnly: true, assistantBriefNextAt: pref.assistantBriefNextAt };
    for (const input of [off, { ...off, branchId: null }]) {
      expect(briefUpdate(input, [], pref, today)).toEqual(kept);
      expect(briefUpdate(input, [other], pref, today)).toEqual(kept);
      // Ekran duraklamış hâli gösterirken erişim geri geldi: seçim kalır, gönderim yeni saate göre kurulur.
      expect(briefUpdate(input, [other, branch], pref, today)).toEqual({ ...kept, assistantBriefNextAt: new Date('2026-10-10T12:00:00Z') });
      expect(briefUpdate(input, [branch], { ...pref, assistantBriefLastDay: new Date('2026-10-09') }, today))
        .toEqual({ ...kept, assistantBriefNextAt: new Date('2026-10-11T12:00:00Z') });
      expect(briefUpdate(input, [branch], { ...pref, assistantBriefBranchId: null }, today)).toMatchObject({ assistantBriefBranchId: null, assistantBriefNextAt: null });
      expect(briefUpdate(input, [], null, today)).toMatchObject({ assistantBriefBranchId: null, assistantBriefNextAt: null });
    }
    // Kişi etkin gördüğü özeti şubesiyle birlikte kapatır; ekran açıkken modül kapanmış olsa da seçim silinir.
    for (const branches of [[branch], []]) {
      expect(briefUpdate({ ...off, branchId: 'b' }, branches, pref, today)).toMatchObject({ assistantBriefBranchId: null, assistantBriefNextAt: null });
    }
    expect(briefUpdate({ ...off, enabled: true, branchId: 'c' }, [other], pref, today)).toMatchObject({ assistantBriefBranchId: 'c' });
  });

  it('asistan ve satış izinlerinin kesişiminde kalan şubeleri döndürür', async () => {
    const access = new Access({
      accountId: 'a', userId: 'u', membershipId: 'm', roleId: 'r', isOwner: false,
      permissions: [{ permission: 'AI_USE', scope: 'BRANCH' }, { permission: 'SALES_VIEW', scope: 'ACCOUNT' }],
      unitBusinessIds: [], unitBranches: [{ branchId: 'b', businessId: 'biz' }, { branchId: 'blocked', businessId: 'biz' }],
      branchBlocks: [{ branchId: 'blocked', blocked: ['SALES'] }],
    });
    const tx = {
      aiSettings: { findUnique: jest.fn().mockResolvedValue(null) },
      branch: { findMany: jest.fn().mockResolvedValue(['b', 'blocked', 'not-allowed'].map(id => ({
        id, businessId: 'biz', name: branch.name, timezone: null, dayCutoffHour: null, salesTarget: { openHour: 18, closeHour: 4 },
        business: { name: branch.businessName, timezone: branch.timezone, currency: 'TRY' },
      }))) },
    };
    expect(await briefBranches(tx as unknown as Tx, access)).toEqual([branch]);
    tx.aiSettings.findUnique.mockResolvedValue({ assistantEnabled: false });
    expect(await briefBranches(tx as unknown as Tx, access)).toEqual([]);
  });

  it('iş günü kapanmadan göndermez, gün içinde saati ileri alınca aynı dönemi tekrarlamaz', () => {
    expect(nextBrief(branch, 1, new Date('2026-10-09T23:30:00Z')).toISOString()).toBe('2026-10-10T01:00:00.000Z');
    expect(dueBriefDay(branch, pref, new Date('2026-10-10T05:59:59Z'))).toBeNull();
    expect(dueBriefDay(branch, pref, today)).toBe('2026-10-09');
    const last = new Date('2026-10-09');
    expect(dueBriefDay(branch, { ...pref, assistantBriefLastDay: last }, today)).toBeNull();
    expect(nextBrief(branch, 15, today, last).toISOString()).toBe('2026-10-11T12:00:00.000Z');
  });

  it('yerel takvimi kullanır, kesintiden sonra sadece son kapanan günü işler', () => {
    expect(dueBriefDay({ ...branch, timezone: 'Pacific/Honolulu' }, pref, today)).toBe('2026-10-08');
    expect(dueBriefDay(branch, pref, new Date('2026-10-25T06:30:00Z'))).toBe('2026-10-24');
  });

  it('kuruşları, geçen haftayı ve risk eşiklerini aynı rapor hesabıyla gösterir', () => {
    const render = (override: Partial<FranchiseDailyRow>) => renderBrief({ ...row, ...override }, '2026-10-09', 'tr').body;
    expect(render({})).toContain('5.400,00');
    expect(render({})).toContain('6.000,00');
    expect(render({ cancelledCount: 2 })).not.toContain('oranı yüksek');
    expect(render({ cancelledCount: 3 })).toContain('oranı yüksek');
    expect(render({ net: 420000, change: -30 })).toContain('Ciro düştü');
    expect(render({ net: 0, receipts: 0, change: -100 })).toContain('Satış kaydı yok');
    expect(render({ net: 0, receipts: 0, prevNet: 0, change: null })).not.toContain('Satış kaydı yok');
  });

  it('kredi uyarılarından bağımsızdır, sessiz tür ve uygulama içi kapatma dış kanalları da durdurur', () => {
    expect(categoryOf(BRIEF_KIND)).toBe(BRIEF_KIND);
    expect(wantsEmail(null, BRIEF_KIND)).toBe(false);
    const choice = { code: BRIEF_KIND, inApp: true, push: true, email: true };
    const on = toStored([choice]);
    expect(wantsEmail(on, BRIEF_KIND)).toBe(true);
    expect(wantsEmail(on, 'AI_CREDITS_LOW')).toBe(false);
    for (const off of [toStored([{ ...choice, inApp: false }]), { ...on, mutedKinds: { [BRIEF_KIND]: null } }]) {
      expect(wantsInApp(off, BRIEF_KIND)).toBe(false);
      expect(wantsEmail(off, BRIEF_KIND)).toBe(false);
      expect(wantsPush(off, BRIEF_KIND)).toBe(false);
    }
  });
});
