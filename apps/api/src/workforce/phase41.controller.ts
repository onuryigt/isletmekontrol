/**
 * 41. aşama uçları: mola hakkı kuralları, günlük mola hakkı, giriş-çıkış
 * kuralları. (Fazla mesai, onay kutusu ve planlama ayarları kendi
 * dosyalarında; hepsi `PHASE41_CONTROLLERS` ile kaydedilir.)
 */
import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { AttendanceService } from './attendance.service';
import { BreakPolicyService } from './break-policy.service';
import { ChooseDepartmentDto } from './departments.dto';
import { BreaksService } from './breaks.service';
import {
  BusinessQueryDto,
  CreateBreakRuleDto,
  EffectiveAllowanceQueryDto,
  SetBreakAllowanceDto,
  SetBreakTypeDto,
  UpdateAttendancePolicyDto,
  UpdateBreakRuleDto,
} from './phase41.dto';

const Id = () => Param('id', ParseUUIDPipe);

/** Mola hakkı kuralları: vardiya uzunluğu aralığına göre mola süresi ve adedi. */
@Controller('break-rules')
export class BreakRulesController {
  constructor(private readonly service: BreakPolicyService) {}

  @RequirePermission('ATTENDANCE_VIEW')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.service.listRules(access, q.businessId, q.archived ?? false);
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateBreakRuleDto) {
    return this.service.createRule(access, dto);
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Patch(':id')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateBreakRuleDto) {
    return this.service.updateRule(access, id, dto);
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Post(':id/archive')
  @HttpCode(200)
  archive(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.archiveRule(access, id, true);
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Post(':id/restore')
  @HttpCode(200)
  restore(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.archiveRule(access, id, false);
  }
}

/** Günlük toplam mola hakkı: işletme, rol ve kişi düzeyinde. */
@Controller('break-allowances')
export class BreakAllowancesController {
  constructor(private readonly service: BreakPolicyService) {}

  @RequirePermission('ATTENDANCE_VIEW')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.service.listAllowances(access, q.businessId);
  }

  /** Bir kişinin bugün geçerli mola hakkı ve kaynağı. Personel yalnızca kendisininkini görür. */
  @RequirePermission('ATTENDANCE_VIEW')
  @Get('effective')
  effective(@CurrentAccess() access: Access, @Query() q: EffectiveAllowanceQueryDto) {
    return this.service.effective(access, q.membershipId, q.businessId);
  }

  /** Yetki hizmette denetlenir: işletmeyi düzenleyen; kişi düzeyi için kişinin mesaisini düzelten de. */
  @Put()
  set(@CurrentAccess() access: Access, @Body() dto: SetBreakAllowanceDto) {
    return this.service.setAllowance(access, dto);
  }

  @Delete(':id')
  remove(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.removeAllowance(access, id);
  }
}

/** İşletmenin giriş-çıkış ve mola kuralları (eşikler, bildirimler). */
@Controller('attendance-policy')
export class AttendancePolicyController {
  constructor(private readonly service: BreakPolicyService) {}

  @RequirePermission('ATTENDANCE_VIEW')
  @Get()
  get(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.service.getPolicy(access, q.businessId);
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Put()
  update(@CurrentAccess() access: Access, @Body() dto: UpdateAttendancePolicyDto) {
    const { businessId, ...values } = dto;
    return this.service.updatePolicy(access, businessId, values);
  }
}

/** Personelin giriş-çıkış ekranındaki 41. aşama işlemleri. */
@Controller('attendance')
export class AttendanceExtrasController {
  constructor(
    private readonly breaks: BreaksService,
    private readonly attendance: AttendanceService,
  ) {}

  /** Açık girişin bölümünü seç; girişten sonraki 10 dakika içinde. */
  @RequirePermission('ATTENDANCE_SELF')
  @Post('department')
  @HttpCode(200)
  chooseDepartment(@CurrentAccess() access: Access, @Body() dto: ChooseDepartmentDto) {
    return this.attendance.chooseDepartment(access, dto.departmentId);
  }

  /** Süren molanın türünü seç (mola QR'ı molayı türsüz başlatır). */
  @RequirePermission('ATTENDANCE_SELF')
  @Post('break/type')
  @HttpCode(200)
  setBreakType(@CurrentAccess() access: Access, @Body() dto: SetBreakTypeDto) {
    return this.breaks.setType(access, dto.breakTypeId ?? null);
  }
}

export const PHASE41_CONTROLLERS = [BreakRulesController, BreakAllowancesController, AttendancePolicyController, AttendanceExtrasController];
