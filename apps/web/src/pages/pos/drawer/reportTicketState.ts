import type { Translate } from './ReportLists.types';

export type ReportTicketState = 'OPEN' | 'CLOSED';
export const ticketStateLabel = (state: ReportTicketState, t: Translate) =>
  state === 'OPEN' ? t('Açık adisyonlar', 'Open tickets') : t('Kapalı adisyonlar', 'Closed tickets');
