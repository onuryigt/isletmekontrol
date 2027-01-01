import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, OwnerOnly, RequirePermission } from '../common/decorators';
import { LIMITS, RateLimit } from '../common/rate-limit';
import { OwnershipService } from './ownership.service';
import { PersonnelDocumentsService } from './personnel-documents.service';
import type { UploadedFile as PersonnelUpload } from './personnel-file-storage';
import { PersonnelRecordsService } from './personnel-records.service';
import { PersonnelUploadInterceptor } from './personnel-upload.interceptor';
import {
  ApproveChangeDto,
  ChangeQueryDto,
  CreateDocumentDto,
  CreateDocumentTypeDto,
  CreateRecordDto,
  DepartureDto,
  DocumentShiftGapsQueryDto, DocumentTrackingQueryDto,
  DocumentTypeQueryDto,
  EmploymentDto,
  PeopleQueryDto,
  StartersQueryDto,
  ProfileQueryDto,
  RecordQueryDto,
  RehireDto,
  RejectChangeDto,
  SubmitChangeDto,
  TransferOwnershipDto,
  UpdateDocumentDto,
  UpdateDocumentTypeDto,
  UpdateProfileDto,
  UpdateRecordDto,
} from './personnel.dto';
import { PersonnelService } from './personnel.service';
import { ProfileChangesService } from './profile-changes.service';
import { StartersService } from './starters.service';
import { TurnoverService } from './turnover.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** Kişiye özel dosya yanıtı: ortak önbelleklerde tutulmaz, tarayıcı türü tahmin etmez. */
function sendFile(res: Response, file: { data: Buffer; mimeType: string; fileName?: string }, cache: string) {
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Length', String(file.data.length));
  res.setHeader('Cache-Control', cache);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Disposition',
    file.fileName ? `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}` : 'inline',
  );
  res.end(file.data);
}

/**
 * Personel kartı (39. aşama): kişi listesi, kart, hesap bölümü (işe giriş,
 * mesai, ayrılış), özlük bilgileri, kayıtlar ve belgeler.
 */
@Controller('personnel')
export class PersonnelController {
  constructor(
    private readonly personnel: PersonnelService,
    private readonly records: PersonnelRecordsService,
    private readonly documents: PersonnelDocumentsService,
    private readonly changes: ProfileChangesService,
    private readonly startersService: StartersService,
    private readonly turnoverService: TurnoverService,
  ) {}

  // --- Kişi listesi ve kart -------------------------------------------------

  /** Deneme süresi bitmek ya da birinci yılı dolmak üzere olanlar (docs/sozlesme/yeni-baslayanlar.md). */
  @RequirePermission('PERSONNEL_VIEW')
  @Get('starters')
  starters(@CurrentAccess() access: Access, @Query() q: StartersQueryDto) {
    return this.startersService.list(access, q.branchId);
  }

  /** Son bir yılda ayrılanlar, oranı ve nedenleri (docs/sozlesme/isten-ayrilma.md). */
  @RequirePermission('PERSONNEL_VIEW')
  @Get('turnover')
  turnover(@CurrentAccess() access: Access, @Query() q: StartersQueryDto) {
    return this.turnoverService.report(access, q.branchId);
  }

  @RequirePermission('MEMBER_VIEW')
  @Get('people')
  people(@CurrentAccess() access: Access, @Query() q: PeopleQueryDto) {
    return this.personnel.people(access, q);
  }

  /** Kart: kişiyi kapsayan yetkili ya da kişinin kendisi. */
  @Get('people/:id')
  card(@CurrentAccess() access: Access, @Id() id: string) {
    return this.personnel.card(access, id);
  }

  @Get('people/:id/overview')
  overview(@CurrentAccess() access: Access, @Id() id: string) {
    return this.personnel.overview(access, id);
  }

  // --- Hesap bölümü ---------------------------------------------------------

  @RequirePermission('MEMBER_MANAGE')
  @Patch('people/:id/employment')
  employment(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: EmploymentDto) {
    return this.personnel.updateEmployment(access, id, dto);
  }

  @RequirePermission('MEMBER_MANAGE')
  @Post('people/:id/departure')
  @HttpCode(200)
  depart(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DepartureDto) {
    return this.personnel.depart(access, id, dto);
  }

  /** Ayrılış penceresi: kişinin açık mesaisi, kasası ve adisyonları. */
  @RequirePermission('MEMBER_MANAGE')
  @Get('people/:id/departure-check')
  departureCheck(@CurrentAccess() access: Access, @Id() id: string) {
    return this.personnel.departureCheck(access, id);
  }

  /** Ayrılışı geri alma (yeniden işe alma). */
  @RequirePermission('MEMBER_MANAGE')
  @Post('people/:id/rehire')
  @HttpCode(200)
  rehire(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RehireDto) {
    return this.personnel.rehire(access, id, dto);
  }

  // --- Özlük bilgileri ------------------------------------------------------

  @RequirePermission('PERSONNEL_VIEW')
  @Get('people/:id/profile')
  profile(@CurrentAccess() access: Access, @Id() id: string, @Query() q: ProfileQueryDto) {
    return this.personnel.profile(access, id, q.reveal === 'true');
  }

  @RequirePermission('PERSONNEL_MANAGE')
  @Put('people/:id/profile')
  updateProfile(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateProfileDto) {
    return this.personnel.updateProfile(access, id, dto);
  }

  /** Fotoğraf: kişiyi görebilen herkes görür; yönetici ya da kişinin kendisi değiştirir. */
  @Get('people/:id/photo')
  async photo(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    sendFile(res, await this.personnel.photoFile(access, id), 'private, no-cache');
  }

  @Post('people/:id/photo')
  @HttpCode(200)
  @UseInterceptors(PersonnelUploadInterceptor)
  setPhoto(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file: PersonnelUpload | undefined) {
    return this.personnel.setPhoto(access, id, file);
  }

  @Delete('people/:id/photo')
  removePhoto(@CurrentAccess() access: Access, @Id() id: string) {
    return this.personnel.removePhoto(access, id);
  }

  // --- Uyarı, ikaz, teşekkür ve notlar --------------------------------------

  @RequirePermission('PERSONNEL_VIEW')
  @Get('people/:id/records')
  listRecords(@CurrentAccess() access: Access, @Id() id: string, @Query() q: RecordQueryDto) {
    return this.records.list(access, id, q);
  }

  @RequirePermission('PERSONNEL_MANAGE')
  @Post('people/:id/records')
  createRecord(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CreateRecordDto) {
    return this.records.create(access, id, dto);
  }

  @RequirePermission('PERSONNEL_MANAGE')
  @Patch('records/:recordId')
  updateRecord(@CurrentAccess() access: Access, @Id('recordId') recordId: string, @Body() dto: UpdateRecordDto) {
    return this.records.update(access, recordId, dto);
  }

  @RequirePermission('PERSONNEL_MANAGE')
  @Delete('records/:recordId')
  removeRecord(@CurrentAccess() access: Access, @Id('recordId') recordId: string) {
    return this.records.remove(access, recordId);
  }

  // --- Belge türleri --------------------------------------------------------

  @RequirePermission('PERSONNEL_VIEW')
  @Get('document-types')
  documentTypes(@CurrentAccess() access: Access, @Query() q: DocumentTypeQueryDto) {
    return this.documents.types(access, q.includeArchived === 'true');
  }

  @RequirePermission('PERSONNEL_MANAGE')
  @Post('document-types')
  createDocumentType(@CurrentAccess() access: Access, @Body() dto: CreateDocumentTypeDto) {
    return this.documents.createType(access, dto);
  }

  @RequirePermission('PERSONNEL_MANAGE')
  @Patch('document-types/:typeId')
  updateDocumentType(@CurrentAccess() access: Access, @Id('typeId') typeId: string, @Body() dto: UpdateDocumentTypeDto) {
    return this.documents.updateType(access, typeId, dto);
  }

  @RequirePermission('PERSONNEL_MANAGE')
  @Delete('document-types/:typeId')
  archiveDocumentType(@CurrentAccess() access: Access, @Id('typeId') typeId: string) {
    return this.documents.archiveType(access, typeId);
  }

  // --- Belgeler -------------------------------------------------------------

  /** Belge takibi: süresi dolan, yaklaşan ve eksik belgeler. */
  @RequirePermission('PERSONNEL_VIEW')
  @Get('documents/tracking')
  tracking(@CurrentAccess() access: Access, @Query() q: DocumentTrackingQueryDto) {
    return this.documents.tracking(access, q);
  }

  /** Vardiya planı: bu hafta çalışacağı gün zorunlu belgesi geçerli olmayan kişiler. */
  @RequirePermission('PERSONNEL_VIEW')
  @Get('documents/shift-gaps')
  shiftGaps(@CurrentAccess() access: Access, @Query() q: DocumentShiftGapsQueryDto) {
    return this.documents.shiftGaps(access, q);
  }

  @RequirePermission('PERSONNEL_VIEW')
  @Get('people/:id/documents')
  listDocuments(@CurrentAccess() access: Access, @Id() id: string) {
    return this.documents.list(access, id);
  }

  @RequirePermission('PERSONNEL_MANAGE')
  @Post('people/:id/documents')
  createDocument(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CreateDocumentDto) {
    return this.documents.create(access, id, dto);
  }

  @RequirePermission('PERSONNEL_MANAGE')
  @Patch('documents/:documentId')
  updateDocument(@CurrentAccess() access: Access, @Id('documentId') documentId: string, @Body() dto: UpdateDocumentDto) {
    return this.documents.update(access, documentId, dto);
  }

  @RequirePermission('PERSONNEL_MANAGE')
  @Delete('documents/:documentId')
  removeDocument(@CurrentAccess() access: Access, @Id('documentId') documentId: string) {
    return this.documents.remove(access, documentId);
  }

  /** Belge dosyası: özlük dosyasını görebilen yetkili ya da belgenin sahibi. */
  @Get('documents/:documentId/file')
  async documentFile(@CurrentAccess() access: Access, @Id('documentId') documentId: string, @Res() res: Response) {
    sendFile(res, await this.documents.file(access, documentId), 'private, no-store');
  }

  @RequirePermission('PERSONNEL_MANAGE')
  @Post('documents/:documentId/file')
  @HttpCode(200)
  @UseInterceptors(PersonnelUploadInterceptor)
  setDocumentFile(@CurrentAccess() access: Access, @Id('documentId') documentId: string, @UploadedFile() file: PersonnelUpload | undefined) {
    return this.documents.setFile(access, documentId, file);
  }

  @RequirePermission('PERSONNEL_MANAGE')
  @Delete('documents/:documentId/file')
  removeDocumentFile(@CurrentAccess() access: Access, @Id('documentId') documentId: string) {
    return this.documents.removeFile(access, documentId);
  }

  // --- Düzeltme istekleri (yönetici) ----------------------------------------

  @RequirePermission('PERSONNEL_VIEW')
  @Get('change-requests')
  changeRequests(@CurrentAccess() access: Access, @Query() q: ChangeQueryDto) {
    return this.changes.list(access, q);
  }

  @RequirePermission('PERSONNEL_VIEW')
  @Get('change-requests/:changeId')
  changeRequest(@CurrentAccess() access: Access, @Id('changeId') changeId: string, @Query() q: ProfileQueryDto) {
    return this.changes.get(access, changeId, q.reveal === 'true');
  }

  @RequirePermission('PERSONNEL_MANAGE')
  @Post('change-requests/:changeId/approve')
  @HttpCode(200)
  approveChange(@CurrentAccess() access: Access, @Id('changeId') changeId: string, @Body() dto: ApproveChangeDto) {
    return this.changes.approve(access, changeId, dto);
  }

  @RequirePermission('PERSONNEL_MANAGE')
  @Post('change-requests/:changeId/reject')
  @HttpCode(200)
  rejectChange(@CurrentAccess() access: Access, @Id('changeId') changeId: string, @Body() dto: RejectChangeDto) {
    return this.changes.reject(access, changeId, dto.note);
  }

  // --- Kişinin kendi dosyası ("Dosyam") -------------------------------------

  @Get('my-file')
  myFile(@CurrentAccess() access: Access) {
    return this.changes.myFile(access);
  }

  @Post('my-file/changes')
  @HttpCode(200)
  submitChange(@CurrentAccess() access: Access, @Body() dto: SubmitChangeDto) {
    return this.changes.submit(access, dto);
  }

  @Delete('my-file/changes')
  withdrawChange(@CurrentAccess() access: Access) {
    return this.changes.withdraw(access);
  }
}

/** Hesap sahipliğini devretme: yalnızca hesap sahibi, parola yeniden doğrulanır. */
@Controller('account/ownership-transfer')
@OwnerOnly()
export class OwnershipController {
  constructor(private readonly ownership: OwnershipService) {}

  @Get('options')
  options(@CurrentAccess() access: Access) {
    return this.ownership.options(access);
  }

  @RateLimit(...LIMITS.passwordConfirm)
  @Post()
  @HttpCode(200)
  transfer(@CurrentAccess() access: Access, @Body() dto: TransferOwnershipDto) {
    return this.ownership.transfer(access, dto);
  }
}
