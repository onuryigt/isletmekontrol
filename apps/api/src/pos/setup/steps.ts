/** Kurulum adımları ve kaydın okunması (saf). */
export const SETUP_STEPS = ['BUSINESS', 'HOURS', 'MENU', 'TABLES', 'PAYMENT', 'TEAM', 'DEVICES', 'TRIAL'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
export const SETUP_SERVICES = ['tables', 'counter', 'delivery', 'qr'] as const;
export type SetupService = (typeof SETUP_SERVICES)[number];
export const SETUP_METHODS = ['AI', 'SAMPLE', 'EXCEL', 'MANUAL'] as const;
export type SetupMethod = (typeof SETUP_METHODS)[number];

/** Bu adımlar geçilmeden kasa satış yapamaz; atlanamaz. */
export const REQUIRED_STEPS: readonly SetupStep[] = ['BUSINESS', 'MENU', 'PAYMENT'];

export interface StepAnswer { services?: SetupService[]; method?: SetupMethod }
export interface StepRecord { status: 'DONE' | 'SKIPPED'; answer: StepAnswer; at: string; by: string | null }
export type StepRecords = Partial<Record<SetupStep, StepRecord>>;

export const isSetupStep = (s: string): s is SetupStep => (SETUP_STEPS as readonly string[]).includes(s);

export function readSteps(raw: unknown): StepRecords {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([k, v]) => isSetupStep(k) && v && typeof v === 'object')) as StepRecords;
}

/** İşletme türüne göre önerilen hizmetler; seçimi kişi yapar. */
export function suggestedServices(sample: string | null): SetupService[] {
  if (sample === 'BAKERY' || sample === 'BURGER') return ['counter', 'tables', 'delivery'];
  if (sample === 'KEBAB' || sample === 'PIZZERIA') return ['tables', 'delivery', 'qr'];
  if (sample === 'CAFE') return ['tables', 'counter', 'qr'];
  if (sample) return ['tables', 'qr'];
  return ['tables', 'counter'];
}

/** Masası olmayan işletmeye masa sorulmaz. Hizmet daha seçilmediyse her adım gösterilir. */
export function relevantSteps(steps: StepRecords): SetupStep[] {
  const services = steps.BUSINESS?.answer?.services;
  return SETUP_STEPS.filter((s) => s !== 'TABLES' || !services || services.includes('tables'));
}

/** Sıradaki yapılmamış adım; hepsi bittiyse `null`. */
export function nextStep(steps: StepRecords, after?: SetupStep): SetupStep | null {
  const open = relevantSteps(steps).filter((s) => !steps[s]);
  if (!after) return open[0] ?? null;
  const at = SETUP_STEPS.indexOf(after);
  return open.find((s) => SETUP_STEPS.indexOf(s) > at) ?? open[0] ?? null;
}
