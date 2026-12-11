import { buildInvitationToken, newInvitationSecret, parseInvitationToken, secretMatches } from './invitation-token';

const ACC = '11111111-1111-4111-8111-111111111111';
const INV = '22222222-2222-4222-8222-222222222222';

describe('davet jetonu', () => {
  it('oluşturulan jeton çözülür ve gizli değer eşleşir', () => {
    const { secret, secretHash } = newInvitationSecret();
    const parsed = parseInvitationToken(buildInvitationToken(ACC, INV, secret));
    expect(parsed).toEqual({ accountId: ACC, invitationId: INV, secret });
    expect(secretMatches(parsed!.secret, secretHash)).toBe(true);
    expect(secretMatches(newInvitationSecret().secret, secretHash)).toBe(false);
  });

  it('bozuk jetonu reddeder', () => {
    expect(parseInvitationToken('a.b.c')).toBeNull();
    expect(parseInvitationToken(`${ACC}.${INV}`)).toBeNull();
    expect(parseInvitationToken(`${ACC}.${INV}.kisa`)).toBeNull();
  });
});
