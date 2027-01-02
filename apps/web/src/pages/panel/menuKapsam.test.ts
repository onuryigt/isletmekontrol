import { expect, it } from 'vitest';

import { ownerAccess, staffAccess } from '../../test/fakeApi';
import { navFor } from './PanelLayout';

const paths = (access: Parameters<typeof navFor>[0]) => navFor(access).groups.flatMap((g) => g.items.map((i) => i.to));

it('işletmenin ortak ayarı olan sadakat sayfaları, izni yalnız şubesinde geçen kişinin menüsünde çıkmaz', () => {
  const shared = ['/panel/sadakat/kasa', '/panel/sadakat/mobil-uygulama'];
  const branch = staffAccess();
  branch.modules = { ...ownerAccess().modules, LOYALTY: true, POS: true };
  branch.permissions = { ...branch.permissions, BRANCH_VIEW: 'BRANCH', LOYALTY_MANAGE: 'BRANCH' };
  expect(paths(branch)).toContain('/panel/sadakat/uyeler');
  for (const p of shared) expect(paths(branch)).not.toContain(p);
  const wide = { ...branch, permissions: { ...branch.permissions, LOYALTY_MANAGE: 'BUSINESS' as const } };
  for (const p of shared) expect(paths(wide)).toContain(p);
});
