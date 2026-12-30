import { expect, it } from 'vitest';

import { groupsText, sentGroups } from './KeyGroups';

it('transfer izni okuma anahtarına da verilir; listede adıyla yazar', () => {
  expect(sentGroups(['TRANSFERS', 'STAFF_WRITE'], 'READ')).toEqual(['TRANSFERS']);
  expect(groupsText({ scope: 'READ_WRITE', dataGroups: ['TRANSFERS'] })).toBe('Depo transferlerini okur, teslim alır');
});
