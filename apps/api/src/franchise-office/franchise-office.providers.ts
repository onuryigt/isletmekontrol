import { FranchiseDailyController, FranchiseOfficeController } from './franchise-office.controller';
import { FranchiseOfficeScheduler } from './franchise-office.scheduler';
import { FranchiseOfficeService } from './franchise-office.service';

/** Merkez ofis muhasebesi, şube ücret çizelgesi ve franchise günlük raporu (k-merkez). */
export const FRANCHISE_OFFICE_CONTROLLERS = [FranchiseOfficeController, FranchiseDailyController];
export const FRANCHISE_OFFICE_PROVIDERS = [FranchiseOfficeService, FranchiseOfficeScheduler];
