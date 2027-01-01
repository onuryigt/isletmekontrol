/** Personel kartı ve özlük dosyası (39. aşama): uçlar ve sağlayıcılar. */
import { OwnershipService } from './ownership.service';
import { PersonnelDocumentScheduler } from './personnel-document.scheduler';
import { PersonnelDocumentsService } from './personnel-documents.service';
import { PersonnelFileStorage } from './personnel-file-storage';
import { PersonnelRecordsService } from './personnel-records.service';
import { OwnershipController, PersonnelController } from './personnel.controller';
import { PersonnelService } from './personnel.service';
import { ProfileChangesService } from './profile-changes.service';
import { StartersService } from './starters.service';
import { TurnoverService } from './turnover.service';

export const PERSONNEL_CONTROLLERS = [PersonnelController, OwnershipController];

export const PERSONNEL_PROVIDERS = [
  PersonnelFileStorage,
  PersonnelService,
  PersonnelRecordsService,
  PersonnelDocumentsService,
  PersonnelDocumentScheduler,
  ProfileChangesService,
  StartersService,
  TurnoverService,
  OwnershipService,
];
