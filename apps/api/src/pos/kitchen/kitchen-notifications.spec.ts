import { FakeKitchenPush } from './kitchen-notifications';

describe('Mutfak bildirimleri', () => {
  it('kapalı terminale de ulaşır, aynı ileti terminal başına tek kez saklanır ve başka hesapta okunmaz', async () => {
    const driver = new FakeKitchenPush();
    const message = { accountId: 'a', branchId: 'b', terminalId: 't', kind: 'ORDER' as const, messageId: '1', sound: true };
    await driver.send(message);
    await driver.send(message);
    await driver.send({ ...message, terminalId: 'ikinci' });
    await driver.send({ ...message, kind: 'WAITER', messageId: '2', sound: false });
    expect(driver.list('a', 'b', 't').map(m => m.sound)).toEqual([true, false]);
    expect(driver.list('a', 'b', 'ikinci')).toHaveLength(1);
    expect(driver.list('diğer', 'b', 't')).toEqual([]);
    expect(driver.list('a', 'diğer', 't')).toEqual([]);
  });
});
