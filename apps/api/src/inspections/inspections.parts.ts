import { InspectionLibraryService } from './inspection-library.service';
import { InspectionPhotoStorage } from './inspection-photo-storage';
import { InspectionReportsService } from './inspection-reports.service';
import { InspectionsController } from './inspections.controller';
import { InspectionsScheduler } from './inspections.scheduler';
import { InspectionsService } from './inspections.service';

/** Operasyon denetimi (44. aşama): app.module.ts bunları tek satırla ekler. */
export const INSPECTION_CONTROLLERS = [InspectionsController];
export const INSPECTION_PROVIDERS = [InspectionPhotoStorage, InspectionsService, InspectionLibraryService, InspectionReportsService, InspectionsScheduler];
