import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';

import { useSharedBranch, writeSharedBranch } from './sharedBranch';

vi.mock('./session', () => ({ useSession: () => ({ accountId: 'hesap' }) }));

const BRANCH = '11111111-1111-4111-8111-111111111111';
const at = (search: string) => renderHook(() => useSharedBranch([{ id: BRANCH }]), { wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={['/x' + search]}>{children}</MemoryRouter> }).result.current[0];

beforeEach(() => writeSharedBranch('hesap', BRANCH));

it('son seçilen şube açılır; bütün şubelerin sayısından gelen bağlantı ona takılmaz', () => {
  expect(at('')).toBe(BRANCH);
  expect(at('?sube=hepsi')).toBe('');
  // Bağlantı kişinin seçimini değiştirmez.
  expect(at('')).toBe(BRANCH);
});
