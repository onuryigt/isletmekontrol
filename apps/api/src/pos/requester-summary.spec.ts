import { requesterSummary } from './remote-approval.service';

describe('talep edene göre özet', () => {
  it('sayar, oranı karar verilenlerden hesaplar ve çoktan aza sıralar', () => {
    const r = (requesterId: string, decision: string, amount = 100) => ({ requesterId, requesterName: requesterId.toUpperCase(), decision, amount });
    const out = requesterSummary([r('a', 'APPROVED'), r('b', 'APPROVED'), r('b', 'REJECTED'), r('b', 'EXPIRED'), r('a', 'PENDING')]);
    expect(out[0]).toMatchObject({ requesterId: 'b', total: 3, approved: 1, rejected: 1, expired: 1, approvalRate: 50, amount: 300 });
    expect(out[1]).toMatchObject({ requesterId: 'a', total: 2, pending: 1, approvalRate: 100 });
    expect(requesterSummary([r('c', 'PENDING')])[0].approvalRate).toBeNull();
  });
});
