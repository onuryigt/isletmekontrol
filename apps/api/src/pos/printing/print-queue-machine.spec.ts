import { maxWaitMs, waitingSince, isReprint, backoffMs, errorText, isTerminal, JobState, PRINT_BACKOFF_MS, transition } from './print-queue-machine';

it('tekrar baskıyı ilk işten ve yazıcı testinden ayırır, bölünmüş fişleri de tanır', () => {
  expect(isReprint('KITCHEN', 'iş:yazıcı:RESEND:2')).toBe(true);
  expect(isReprint('KITCHEN', 'iş:yazıcı:RESEND')).toBe(true);
  expect(isReprint('KITCHEN', 'iş:yazıcı:KITCHEN')).toBe(false);
  expect(isReprint('BILL', 'req:istek')).toBe(true);
  expect(isReprint('TEST', 'req:istek')).toBe(false);
});

const T0 = new Date('2027-03-01T10:00:00.000Z');
const at = (ms: number) => new Date(T0.getTime() + ms);

function job(over: Partial<JobState> = {}): JobState {
  return {
    status: 'PENDING',
    printerId: 'p1',
    originalPrinterId: null,
    attempts: 0,
    maxAttempts: 6,
    failStreak: 0,
    nextAttemptAt: null,
    dispatchedAt: null,
    receivedAt: null,
    printedAt: null,
    failedAt: null,
    bridgeTerminalId: null,
    errorCode: null,
    error: null,
    history: [],
    ...over,
  };
}

const dispatch = (s: JobState, ms = 0, bridge: string | null = 'b1') => transition(s, { type: 'DISPATCH', at: at(ms), bridgeTerminalId: bridge }).state;
const ack = (s: JobState, status: 'RECEIVED' | 'PRINTED' | 'FAILED', ms = 0, extra: Record<string, unknown> = {}) =>
  transition(s, {
    type: 'ACK',
    at: at(ms),
    attempt: s.attempts,
    status,
    ...extra,
  });

describe('yazdırma işi durum makinesi', () => {
  it('belirsiz teslimde yedek, otomatik ve elle tekrar durur, aynı denemenin geç onayı kabul edilir', () => {
    const s = dispatch(job());
    const f = ack(s, 'FAILED', 50, { code: 'DELIVERY_UNKNOWN', fail: { failoverAfter: 1, backupPrinterId: 'yedek' } }).state;
    expect(f).toMatchObject({ status: 'FAILED', printerId: 'p1', nextAttemptAt: null });
    expect(transition(f, { type: 'REQUEUE', at: at(100000) }).changed).toBe(false);
    expect(transition(f, { type: 'RETRY', at: at(100000), extraAttempts: 1 }).changed).toBe(false);
    for (const state of [s, f]) expect(transition(state, { type: 'REROUTE', printerId: 'yedek', at: at(100000), extraAttempts: 1 }).changed).toBe(false);
    expect(ack(f, 'PRINTED', 100001).state.status).toBe('PRINTED');
  });

  it('PENDING → DISPATCHED → RECEIVED → PRINTED; geçmiş yazılır', () => {
    let s = dispatch(job());
    expect(s).toMatchObject({
      status: 'DISPATCHED',
      attempts: 1,
      bridgeTerminalId: 'b1',
      dispatchedAt: at(0),
    });
    s = ack(s, 'RECEIVED', 100).state;
    expect(s.receivedAt).toEqual(at(100));
    expect(s.status).toBe('DISPATCHED');
    s = ack(s, 'PRINTED', 900).state;
    expect(s).toMatchObject({
      status: 'PRINTED',
      printedAt: at(900),
      errorCode: null,
    });
    expect(s.history.map((h) => h.status)).toEqual(['DISPATCHED', 'RECEIVED', 'PRINTED']);
    expect(isTerminal(s)).toBe(true);
  });

  it('DISPATCH yalnız PENDING işte; her gönderim denemeyi artırır', () => {
    const s = dispatch(job());
    expect(transition(s, { type: 'DISPATCH', at: at(1) })).toMatchObject({
      changed: false,
      ignored: 'WRONG_STATE',
    });
  });

  it('hata: artan beklemeyle FAILED (5 sn, 15 sn, 45 sn, 2 dk, 5 dk); zamanı gelince PENDING', () => {
    let s = job({ maxAttempts: 10 });
    const waits: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      s = dispatch(s, 0);
      s = ack(s, 'FAILED', 0, {
        code: 'OFFLINE',
        fail: { failoverAfter: 2, backupPrinterId: null },
      }).state;
      expect(s.status).toBe('FAILED');
      expect(s.errorCode).toBe('OFFLINE');
      waits.push(s.nextAttemptAt!.getTime() - T0.getTime());
      // Zamanı gelmeden REQUEUE etkisiz, gelince PENDING.
      expect(transition(s, { type: 'REQUEUE', at: at(waits[i] - 1) }).changed).toBe(false);
      s = transition(s, { type: 'REQUEUE', at: at(waits[i]) }).state;
      expect(s.status).toBe('PENDING');
    }
    expect(waits).toEqual([5_000, 15_000, 45_000, 120_000, 300_000, 300_000]);
    expect(backoffMs(1)).toBe(PRINT_BACKOFF_MS[0]);
  });

  it('art arda 2 hatadan sonra yedek yazıcıya aktarılır (ilk yazıcı saklanır, failStreak 0)', () => {
    const fail = { failoverAfter: 2, backupPrinterId: 'p2' };
    let s = dispatch(job());
    s = ack(s, 'FAILED', 0, { code: 'PAPER_OUT', fail }).state;
    expect(s).toMatchObject({
      status: 'FAILED',
      printerId: 'p1',
      failStreak: 1,
    });
    s = transition(s, { type: 'REQUEUE', at: at(5_000) }).state;
    s = dispatch(s, 5_000);
    const t = ack(s, 'FAILED', 5_000, { code: 'PAPER_OUT', fail });
    expect(t.failedOver).toBe(true);
    expect(t.state).toMatchObject({
      status: 'PENDING',
      printerId: 'p2',
      originalPrinterId: 'p1',
      failStreak: 0,
      attempts: 2,
      errorCode: 'PAPER_OUT',
    });
    expect(t.state.history.map((h) => h.status)).toContain('FAILOVER');
    // Yedek de düşerse ilk yazıcı değişmez.
    let b = dispatch(t.state, 6_000);
    b = ack(b, 'FAILED', 6_000, {
      code: 'OFFLINE',
      fail: { failoverAfter: 2, backupPrinterId: 'p3' },
    }).state;
    b = transition(b, { type: 'REQUEUE', at: at(60_000) }).state;
    b = dispatch(b, 60_000);
    b = ack(b, 'FAILED', 60_000, {
      code: 'OFFLINE',
      fail: { failoverAfter: 2, backupPrinterId: 'p3' },
    }).state;
    expect(b).toMatchObject({ printerId: 'p3', originalPrinterId: 'p1' });
  });

  it('yedek yoksa ya da kendisiyse aktarma olmaz', () => {
    let s = dispatch(job({ failStreak: 1 }));
    s = ack(s, 'FAILED', 0, {
      code: 'OFFLINE',
      fail: { failoverAfter: 2, backupPrinterId: 'p1' },
    }).state;
    expect(s).toMatchObject({
      status: 'FAILED',
      printerId: 'p1',
      failStreak: 2,
    });
  });

  it('deneme hakkı bitince kalıcı FAILED (nextAttemptAt boş); yedeğe de aktarılmaz', () => {
    let s = dispatch(job({ attempts: 5, maxAttempts: 6, failStreak: 1 }));
    s = ack(s, 'FAILED', 0, {
      code: 'OFFLINE',
      fail: { failoverAfter: 2, backupPrinterId: 'p2' },
    }).state;
    expect(s).toMatchObject({
      status: 'FAILED',
      attempts: 6,
      nextAttemptAt: null,
      printerId: 'p1',
    });
    expect(isTerminal(s)).toBe(true);
    expect(transition(s, { type: 'REQUEUE', at: at(10 ** 9) }).changed).toBe(false);
  });

  it('5 sn alındı onayı gelmezse ve 60 sn basıldı onayı gelmezse teslim belirsiz', () => {
    const s = dispatch(job());
    expect(transition(s, { type: 'TIMEOUT_CHECK', at: at(4_999) }).changed).toBe(false);
    const t = transition(s, { type: 'TIMEOUT_CHECK', at: at(5_000) });
    expect(t.state).toMatchObject({ status: 'FAILED', errorCode: 'DELIVERY_UNKNOWN', nextAttemptAt: null });
    const r = ack(s, 'RECEIVED', 1_000).state;
    expect(transition(r, { type: 'TIMEOUT_CHECK', at: at(30_000) }).changed).toBe(false);
    expect(transition(r, { type: 'TIMEOUT_CHECK', at: at(61_000) }).state).toMatchObject({ status: 'FAILED', errorCode: 'DELIVERY_UNKNOWN', nextAttemptAt: null });
    // DISPATCHED değilse etkisiz.
    expect(transition(job(), { type: 'TIMEOUT_CHECK', at: at(10 ** 6) }).changed).toBe(false);
  });

  it('PRINTED son durum: geç gelen yinelenen onaylar etkisiz', () => {
    let s = dispatch(job());
    s = ack(s, 'PRINTED', 10).state;
    for (const st of ['PRINTED', 'FAILED', 'RECEIVED'] as const) {
      const t = transition(s, {
        type: 'ACK',
        at: at(20),
        attempt: 1,
        status: st,
        code: 'OFFLINE',
      });
      expect(t).toMatchObject({ changed: false, ignored: 'TERMINAL' });
    }
    expect(transition(s, { type: 'CANCEL', at: at(30) }).changed).toBe(false);
    expect(transition(s, { type: 'RETRY', at: at(30), extraAttempts: 6 }).changed).toBe(false);
  });

  it('eski denemenin onayı yok sayılır', () => {
    let s = dispatch(job());
    s = ack(s, 'FAILED', 0, { code: 'OFFLINE' }).state;
    s = transition(s, { type: 'REQUEUE', at: at(5_000) }).state;
    s = dispatch(s, 5_000);
    expect(s.attempts).toBe(2);
    const old = transition(s, {
      type: 'ACK',
      at: at(5_100),
      attempt: 1,
      status: 'FAILED',
      code: 'PAPER_OUT',
    });
    expect(old).toMatchObject({ changed: false, ignored: 'STALE' });
    const oldPrinted = transition(s, {
      type: 'ACK',
      at: at(5_100),
      attempt: 1,
      status: 'PRINTED',
    });
    expect(oldPrinted.ignored).toBe('STALE');
  });

  it('zaman aşımına düşen denemenin geç PRINTED onayı işi PRINTED yapar (çift baskı olmasın)', () => {
    let s = dispatch(job());
    s = transition(s, { type: 'TIMEOUT_CHECK', at: at(6_000) }).state;
    expect(s.status).toBe('FAILED');
    s = transition(s, {
      type: 'ACK',
      at: at(7_000),
      attempt: 1,
      status: 'PRINTED',
    }).state;
    expect(s).toMatchObject({ status: 'PRINTED', nextAttemptAt: null });
    // Ama geç FAILED/RECEIVED onayı FAILED işi değiştirmez.
    let f = dispatch(job());
    f = transition(f, { type: 'TIMEOUT_CHECK', at: at(6_000) }).state;
    expect(
      transition(f, {
        type: 'ACK',
        at: at(7_000),
        attempt: 1,
        status: 'FAILED',
        code: 'OFFLINE',
      }).ignored,
    ).toBe('WRONG_STATE');
  });

  it('NO_BRIDGE: iş PENDING kalır, deneme sayılmaz, geçmişe bir kez yazılır', () => {
    let s = transition(job(), { type: 'NO_BRIDGE', at: at(0) }).state;
    expect(s).toMatchObject({
      status: 'PENDING',
      attempts: 0,
      errorCode: 'NO_BRIDGE',
    });
    expect(transition(s, { type: 'NO_BRIDGE', at: at(1) }).changed).toBe(false);
    s = dispatch(s, 2);
    expect(s).toMatchObject({
      status: 'DISPATCHED',
      errorCode: null,
      attempts: 1,
    });
  });

  it('elle yeniden dene ve başka yazıcıya gönder yeni deneme hakkı verir; iptal', () => {
    let s = dispatch(job({ attempts: 5, maxAttempts: 6 }));
    s = ack(s, 'FAILED', 0, { code: 'OFFLINE' }).state;
    expect(isTerminal(s)).toBe(true);
    const r = transition(s, {
      type: 'RETRY',
      at: at(1),
      extraAttempts: 6,
    }).state;
    expect(r).toMatchObject({
      status: 'PENDING',
      maxAttempts: 12,
      failStreak: 0,
      errorCode: null,
      error: null,
    });
    expect(r.history.at(-1)).toMatchObject({ status: 'RETRY', code: 'OFFLINE' });
    const rr = transition(s, {
      type: 'REROUTE',
      at: at(1),
      printerId: 'p9',
      extraAttempts: 6,
    }).state;
    expect(rr).toMatchObject({
      status: 'PENDING',
      printerId: 'p9',
      originalPrinterId: 'p1',
      errorCode: null,
    });
    const c = transition(r, { type: 'CANCEL', at: at(2) }).state;
    expect(c.status).toBe('CANCELLED');
    expect(transition(c, { type: 'ACK', at: at(3), attempt: 6, status: 'PRINTED' }).ignored).toBe('TERMINAL');
    // Gönderilmiş iş elle yeniden denenmez (önce onay ya da zaman aşımı).
    expect(
      transition(dispatch(job()), {
        type: 'RETRY',
        at: at(0),
        extraAttempts: 1,
      }).ignored,
    ).toBe('WRONG_STATE');
  });

  it('ABORT: deneme beklemeden kalıcı hata', () => {
    const s = transition(job(), {
      type: 'ABORT',
      at: at(0),
      code: 'NO_PRINTER',
    }).state;
    expect(s).toMatchObject({
      status: 'FAILED',
      nextAttemptAt: null,
      errorCode: 'NO_PRINTER',
      attempts: 0,
    });
    expect(isTerminal(s)).toBe(true);
  });

  it('bilinmeyen hata kodu DRIVER_ERROR olur; açıklama Türkçe', () => {
    let s = dispatch(job());
    s = ack(s, 'FAILED', 0, { code: 'WHAT' }).state;
    expect(s.errorCode).toBe('DRIVER_ERROR');
    expect(s.error).toBe(errorText('DRIVER_ERROR'));
    expect(errorText('PAPER_OUT')).toMatch(/kağıt/);
  });
});

it('bekleme sınırı: mutfağa giden fişler 30 dakika, ötekiler 2 saat; elle yeniden deneme süreyi baştan başlatır', () => {
  for (const kind of ['KITCHEN', 'VOID', 'MOVE', 'MESSAGE']) expect(maxWaitMs(kind)).toBe(30 * 60_000);
  for (const kind of ['BILL', 'RECEIPT', 'REPORT', 'LABEL', 'TEST']) expect(maxWaitMs(kind)).toBe(120 * 60_000);
  const created = new Date('2027-03-01T10:00:00.000Z');
  const h = (status: string, at: string) => ({ at, attempt: 1, status, printerId: 'p' });
  expect(waitingSince(created, [])).toEqual(created);
  expect(waitingSince(created, [h('FAILED', '2027-03-01T11:00:00.000Z'), h('FAILOVER', '2027-03-01T11:30:00.000Z')])).toEqual(created);
  expect(waitingSince(created, [h('RETRY', '2027-03-01T12:00:00.000Z'), h('FAILED', '2027-03-01T12:01:00.000Z')])).toEqual(new Date('2027-03-01T12:00:00.000Z'));
  expect(errorText('EXPIRED')).toMatch(/çok bekledi/);
});
