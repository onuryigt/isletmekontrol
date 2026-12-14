import 'reflect-metadata';
import { validateSync } from 'class-validator';

import { type CommandType, TicketCommandDto } from './pos.dto';

describe('Adisyon komutunda kalem seçimi', () => {
  const id = '00000000-0000-4000-8000-000000000999';
  const errors = (type: CommandType, lineIds: string[]) =>
    validateSync(Object.assign(new TicketCommandDto(), { type, lineIds, clientOpId: id, version: 1 }))
      .map((error) => error.property);

  it.each([
    ['PRICE_OVERRIDE', 100],
    ['SEND', 200],
    ['ASSIGN_COURSE', 200],
    ['RESEND', 200],
    ['MARK_SERVED', 200],
  ] as const)('%s için en çok %i kalem kabul edilir ve her kimlik doğrulanır', (type, limit) => {
    const ids = Array.from({ length: limit }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    expect(errors(type, ids)).toEqual([]);
    expect(errors(type, [...ids, id])).toEqual(['lineIds']);
    expect(errors(type, [id, 'geçersiz'])).toEqual(['lineIds']);
  });
});
