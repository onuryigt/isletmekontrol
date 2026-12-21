import { approvalQuery } from '../pos/approvals';
import { coverText } from './ai/AiCreditPurchase';
import { sendText } from './PeopleDialogs';
import { changeText } from './SalesTargetsTransfer';

describe('k-kredi yardımcıları', () => {
  it('paketin yetme süresi metni', () => {
    expect(coverText(null)).toContain('ücretsiz kredi yetiyor');
    expect(coverText(45)).toBe('Kullanım hızınızla yaklaşık 45 gün yeter');
    expect(coverText(400)).toContain('bir yıldan uzun');
  });

  it('onay süzgeci İstanbul gününün sınırlarını ve yalnız kimliği gönderir', () => {
    const q = new URLSearchParams(approvalQuery({ from: '2027-01-01', to: '2027-01-31' }, 'Ali').slice(1));
    expect(q.get('from')).toBe('2027-01-01T00:00:00+03:00');
    expect(q.get('to')).toBe('2027-01-31T23:59:59.999+03:00');
    expect(q.get('requester')).toBeNull();
    const id = '6f9619ff-8b86-4d11-b42d-00c04fc964ff';
    expect(new URLSearchParams(approvalQuery({ from: '2027-01-01', to: '2027-01-02' }, id).slice(1)).get('requester')).toBe(id);
  });

  it('davet gönderim özeti', () => {
    const base = { id: 'i', email: 'a@b.c', roleId: 'r', units: [], expiresAt: '2027-01-10T00:00:00Z', createdAt: '2027-01-03T00:00:00Z' };
    expect(sendText(base)).toMatch(/^Gönderildi /);
    expect(sendText({ ...base, sendCount: 3, lastSentAt: '2027-01-09T00:00:00Z' })).toMatch(/^3 kez gönderildi, son /);
  });

  it('hedef önizlemesinde yalnız değişen günler yazılır', () => {
    const before = { dailyAmounts: [100_000, 100_000, 0, 0, 0, 0, 0], alertThresholdPct: 100 };
    const text = changeText({ row: 2, branchId: 'b', branchName: 'Merkez', status: 'CHANGED', dailyAmounts: [100_000, 200_000, 0, 0, 0, 0, 0], alertThresholdPct: 90, before });
    expect(text).toContain('Sal');
    expect(text).not.toContain('Pzt');
    expect(text).toContain('eşik %100 → %90');
    expect(changeText({ row: 3, branchId: null, branchName: 'X', status: 'ERROR', error: 'Şube bulunamadı.' })).toBe('Şube bulunamadı.');
  });
});
