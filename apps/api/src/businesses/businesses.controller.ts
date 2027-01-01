import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { COUNTRIES } from './countries';
import { BusinessesService } from './businesses.service';
import { BranchCopyService } from './branch-copy.service';
import { CopyBranchDto, CreateBranchDto, CreateBusinessDto, UpdateBranchDto, UpdateBusinessDto } from './dto';

@Controller()
export class BusinessesController {
  constructor(
    private readonly service: BusinessesService,
    private readonly copies: BranchCopyService,
  ) {}

  /** İşletmenin açılabildiği ülkeler ve vergi kuralları; herkese aynıdır. */
  @RequirePermission('BUSINESS_VIEW')
  @Get('countries')
  countries() {
    return COUNTRIES;
  }

  @RequirePermission('BUSINESS_VIEW')
  @Get('businesses')
  list(@CurrentAccess() access: Access) {
    return this.service.listBusinesses(access);
  }

  @RequirePermission('BUSINESS_VIEW')
  @Get('businesses/:id')
  get(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.getBusiness(access, id);
  }

  @RequirePermission('BUSINESS_CREATE')
  @Post('businesses')
  create(@CurrentAccess() access: Access, @Body() dto: CreateBusinessDto) {
    return this.service.createBusiness(access, dto);
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Patch('businesses/:id')
  update(
    @CurrentAccess() access: Access,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBusinessDto,
  ) {
    return this.service.updateBusiness(access, id, dto);
  }

  @RequirePermission('BRANCH_VIEW')
  @Get('branches')
  listBranches(
    @CurrentAccess() access: Access,
    @Query('businessId', new ParseUUIDPipe({ optional: true })) businessId?: string,
    @Query('archived') archived?: string,
    @Query('summary') summary?: string,
  ) {
    return this.service.listBranches(access, businessId, archived === 'true', summary === 'true');
  }

  @RequirePermission('BRANCH_VIEW')
  @Get('branches/:id')
  getBranch(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.branchCard(access, id);
  }

  /** Kopyalama formu: taşınacaklar, seçilebilecek ekip ve atlanma nedenleri. */
  @RequirePermission('BRANCH_CREATE')
  @Get('branches/:id/copy')
  previewCopy(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.copies.preview(access, id);
  }

  @RequirePermission('BRANCH_CREATE')
  @Post('branches/:id/copy')
  copyBranch(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CopyBranchDto) {
    return this.copies.copy(access, id, dto);
  }

  @RequirePermission('BRANCH_CREATE')
  @Post('branches')
  createBranch(@CurrentAccess() access: Access, @Body() dto: CreateBranchDto) {
    return this.service.createBranch(access, dto);
  }

  @RequirePermission('BRANCH_UPDATE')
  @Patch('branches/:id')
  updateBranch(
    @CurrentAccess() access: Access,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBranchDto,
  ) {
    return this.service.updateBranch(access, id, dto);
  }

  @RequirePermission('BRANCH_UPDATE')
  @HttpCode(200)
  @Post('branches/:id/archive')
  archiveBranch(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.archiveBranch(access, id);
  }

  @RequirePermission('BRANCH_UPDATE')
  @HttpCode(200)
  @Post('branches/:id/restore')
  restoreBranch(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.restoreBranch(access, id);
  }
}
