import { tx } from '../../i18n';

/** Şirket türleri (54. aşama); İşletmeler sayfası ve kurulum sihirbazı kullanır. */
export const COMPANY_TYPE_LABEL: Record<string, string> = {
  SOLE: tx('Şahıs şirketi'),
  LIMITED: tx('Limited şirket'),
  JOINT_STOCK: tx('Anonim şirket'),
  ORDINARY_PARTNERSHIP: tx('Adi ortaklık'),
  COOPERATIVE: tx('Kooperatif'),
};
