import { PageHeader } from '../../components/common';
import { t } from '../../i18n';
import { HandoverBoard } from './HandoverBoard';
import { StaffShell } from './StaffShell';

export const MyHandoverPage = () => <StaffShell title={t('Devir notları')}><HandoverBoard /></StaffShell>;

export const HandoverPanelPage = () => (
  <>
    <PageHeader title={t('Devir notları')} subtitle={t('Vardiyalar arasında bırakılan notlar ve bitmeyen işler')} />
    <HandoverBoard wide />
  </>
);
