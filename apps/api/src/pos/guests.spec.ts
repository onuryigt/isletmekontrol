import { mergeGuests, readGuests } from './guests';

const mix = { women: 2, men: 1, children: 1 };

it('toplamı kişi sayısını tutmayan ayrım okunmaz', () => {
  expect(readGuests({ guestCount: 4, guestMix: mix })).toEqual(mix);
  expect(readGuests({ guestCount: 5, guestMix: mix })).toBeNull();
  expect(readGuests({ guestCount: null, guestMix: mix })).toBeNull();
  expect(mergeGuests({ guestCount: 4, guestMix: mix }, { guestCount: 5, guestMix: mix })).toBeNull();
  expect(mergeGuests({ guestCount: 4, guestMix: mix }, { guestCount: null, guestMix: null })).toEqual(mix);
});
