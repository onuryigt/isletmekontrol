import { isBonusShareEntry, ledgerSource, SOURCE_LABEL } from '../staff-payments/staff-payments';
import { acceptOutcome, checkInCode, checkInOpen, feedbackSummary, hasRoom, needStatusAfterLink, needSummary, normalizeCode, promotions } from './training-sessions';

const at = (m: number) => new Date(Date.UTC(2027, 2, 1, 10, m));

describe('yüz yüze eğitim oturumu', () => {
  it('yoklama kodu karışan harf içermez ve yazılış farkını tolere eder', () => {
    for (let i = 0; i < 50; i++) {
      const c = checkInCode();
      expect(c).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    }
    expect(normalizeCode(' ab3-k9 x ')).toBe('AB3K9X');
  });

  it('kodla yoklama başlamadan bir saat önce açılır, bittikten bir saat sonra kapanır', () => {
    const s = { startsAt: at(120), endsAt: at(180), status: 'PLANNED' };
    expect(checkInOpen(s, at(59))).toBe(false);
    expect(checkInOpen(s, at(60))).toBe(true);
    expect(checkInOpen(s, at(240))).toBe(true);
    expect(checkInOpen(s, at(241))).toBe(false);
    expect(checkInOpen({ ...s, status: 'DONE' }, at(150))).toBe(false);
  });

  it('kontenjan dolunca bekleme listesine alır, liste kapalıysa reddeder', () => {
    const rows = [
      { membershipId: 'a', rsvp: 'ACCEPTED', waitlistedAt: null },
      { membershipId: 'b', rsvp: 'INVITED', waitlistedAt: null },
    ];
    expect(hasRoom(2, rows)).toBe(true);
    expect(acceptOutcome(2, true, rows)).toBe('ACCEPTED');
    expect(acceptOutcome(1, true, rows)).toBe('WAITLIST');
    expect(acceptOutcome(1, false, rows)).toBe('FULL');
    expect(acceptOutcome(null, false, rows)).toBe('ACCEPTED');
    // Yoklamada bulunan davetli de yer tutar.
    expect(hasRoom(2, [...rows, { membershipId: 'c', rsvp: 'INVITED', waitlistedAt: null, checkedInAt: at(0) }])).toBe(false);
  });

  it('boşalan yere bekleme listesinden ilk gireni alır', () => {
    const rows = [
      { membershipId: 'a', rsvp: 'ACCEPTED', waitlistedAt: null },
      { membershipId: 'w2', rsvp: 'WAITLIST', waitlistedAt: at(5) },
      { membershipId: 'w1', rsvp: 'WAITLIST', waitlistedAt: at(1) },
      { membershipId: 'w3', rsvp: 'WAITLIST', waitlistedAt: at(9) },
    ];
    expect(promotions(2, rows)).toEqual(['w1']);
    expect(promotions(3, rows)).toEqual(['w1', 'w2']);
    expect(promotions(1, rows)).toEqual([]);
    expect(promotions(null, rows)).toEqual(['w1', 'w2', 'w3']);
  });

  it('değerlendirme özeti ortalama, dağılım ve yorumları verir', () => {
    const f = feedbackSummary([
      { rating: 5, feedback: ' Çok iyi ' },
      { rating: 4, feedback: null },
      { rating: null, feedback: null },
      { rating: 4, feedback: '' },
    ]);
    expect(f.count).toBe(3);
    expect(f.average).toBe(4.3);
    expect(f.counts).toEqual([0, 0, 0, 2, 1]);
    expect(f.comments).toEqual(['Çok iyi']);
    expect(feedbackSummary([]).average).toBeNull();
  });
});

describe('eğitim ihtiyacı', () => {
  it('şube özetinde yüksek öncelikli açıklar önce gelir, konu sayılır', () => {
    const s = needSummary([
      { branchId: 'k', status: 'OPEN', priority: 'LOW', subject: 'Hijyen' },
      { branchId: 'k', status: 'DONE', priority: 'HIGH', subject: 'Kasa' },
      { branchId: 'm', status: 'OPEN', priority: 'HIGH', subject: 'Hijyen' },
      { branchId: 'm', status: 'PLANNED', priority: 'MEDIUM', subject: 'hijyen' },
      { branchId: 'm', status: 'REJECTED', priority: 'LOW', subject: 'Servis' },
      { branchId: null, status: 'OPEN', priority: 'MEDIUM', subject: 'Excel' },
    ]);
    expect(s[0]).toMatchObject({ branchId: 'm', open: 1, planned: 1, rejected: 1, highOpen: 1, topSubjects: [{ subject: 'hijyen', count: 2 }] });
    expect(s.find((x) => x.branchId === 'k')).toMatchObject({ open: 1, done: 1, highOpen: 0 });
    expect(s.find((x) => x.branchId === null)).toMatchObject({ open: 1 });
  });

  it('kursa ya da oturuma bağlanınca açık ihtiyaç planlanır, bağ kalkınca yeniden açılır', () => {
    expect(needStatusAfterLink('OPEN', true)).toBe('PLANNED');
    expect(needStatusAfterLink('PLANNED', false)).toBe('OPEN');
    expect(needStatusAfterLink('DONE', false)).toBe('DONE');
    expect(needStatusAfterLink('REJECTED', true)).toBe('REJECTED');
  });
});

describe('prim paylaşımı defter kaydı', () => {
  it('kaynak önekiyle ayrı etiket alır ve kilitli sayılır', () => {
    expect(isBonusShareEntry('bshare:1:2')).toBe(true);
    expect(isBonusShareEntry('bonus:1')).toBe(false);
    expect(isBonusShareEntry(null)).toBe(false);
    expect(ledgerSource({ source: 'BONUS', sourceKey: 'bshare:1:2' })).toBe('BONUS_SHARE');
    expect(ledgerSource({ source: 'BONUS', sourceKey: 'bonus:x' })).toBe('BONUS');
    expect(SOURCE_LABEL[ledgerSource({ source: 'BONUS', sourceKey: 'bshare:a:b' })]).toBe('Prim paylaşımı');
  });
});
