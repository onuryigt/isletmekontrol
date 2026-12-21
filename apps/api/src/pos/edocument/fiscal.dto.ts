import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsIP, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

export const brands = ['Ingenico', 'Pavo', 'inPos', 'Beko', 'Hugin', 'PayGo', 'Beko Cloud', 'Pay.nl'];
const modes = ['auto', 'ask', 'skip'];
export class DeviceDto {
  @IsOptional() @IsUUID() id?: string;
  @IsOptional() @IsUUID() terminalId?: string;
  @IsString() @Matches(/\S/) @Length(1,80) name!: string;
  @IsIn(brands) brand!: string;
  @IsString() @Matches(/\S/) @Length(1,80) deviceModel!: string;
  @IsString() @Matches(/\S/) @Length(1,80) serial!: string;
  @IsString() @Matches(/\S/) @Length(1,80) registration!: string;
  @IsIn(['USB','ETHERNET','CLOUD']) connection!: string;
  @IsOptional() @IsIP() host?: string;
  @IsOptional() @IsInt() @Min(1) @Max(65535) port?: number;
  @IsIn(['GMP-3','TSM','CLOUD_LINK','GMP3_LOCAL']) protocol!: string;
  @IsOptional() @Matches(/^\d{4,16}$/) pin?: string;
  @IsIn(['OK','OFFLINE','PAPER','BUSY']) mode!: string;
}
class Profile {
  @IsUUID() id!: string;
  @IsIn(modes) mode!: string;
}
// POS-7 teslim tahsilatlarında ödeme yöntemi kimliği bulunmaz.
export const deliveryMethods = [
  {id:'delivery-CASH', name:'Teslimde nakit'},
  {id:'delivery-CARD', name:'Teslimde kart'},
  {id:'delivery-ONLINE', name:'Paket çevrimiçi ödeme'},
];
export class Mapping {
  @ValidateIf((_,v)=>!deliveryMethods.some(m=>m.id===v)) @IsUUID() id!: string;
  @IsString() @Matches(/\S/) @Length(1,60) type!: string;
  @IsString() @Matches(/\S/) @Length(1,80) account!: string;
}
export class ConfigDto {
  @IsIn(['NONE','AUTO',...brands]) integration!: string;
  @IsIn(modes) fiscalOnSend!: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({each:true}) @Type(() => Profile) profiles!: Profile[];
  @IsInt() @Min(0) @Max(10000) threshold!: number;
  @IsIn(['NONE','PARASUT','WEFACT','WEGS']) accounting!: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({each:true}) @Type(() => Mapping) mappings!: Mapping[];
}
export class TsmDto {
  @IsString() @Length(0,80) code!: string;
}
export class GroupDto {
  @IsOptional() @IsUUID() id?: string;
  @IsString() @Matches(/\S/) @Length(1,80) name!: string;
  @IsInt() @Min(0) @Max(10000) rateBp!: number;
  @IsOptional() @IsInt() @Min(1) @Max(9999) fiscalDepartment?: number;
  /** u-muhasebe: oran değişikliğinin geçerli olacağı gün (YYYY-AA-GG). Boş ya da bugün: hemen. */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Geçerlilik tarihi geçersiz.' }) effectiveFrom?: string;
}
export class TaxPreviewDto {
  @IsInt() @Min(0) @Max(10000) rateBp!: number;
}
export class LinkDto {
  @IsOptional() @IsUUID() groupId?: string;
}
export class OfficeDto {
  @IsOptional() @IsString() @Matches(/^\d{1,12}$/) code?: string;
  @IsString() @Matches(/\S/) @Length(1,80) city!: string;
  @IsString() @Matches(/\S/) @Length(1,100) name!: string;
  @IsInt() @Min(1) @Max(99999999) version!: number;
}
export class BuyerDto {
  @IsString() @Length(0,40) taxId!: string;
}
export class RecipientDto extends BuyerDto {
  @IsOptional() @IsString() @Length(1,60) firstName?: string;
  @IsOptional() @IsString() @Length(1,60) middleName?: string;
  @IsOptional() @IsString() @Length(1,60) lastName?: string;
  @IsOptional() @IsString() @Length(1,140) title?: string;
  @IsOptional() @IsString() @Matches(/^0[2-5]\d{9}$/) phone?: string;
  @IsOptional() @IsEmail() @Length(3,254) email?: string;
  @IsOptional() @IsString() @Length(1,80) city?: string;
  @IsOptional() @IsString() @Length(1,80) district?: string;
  @IsOptional() @IsString() @Length(1,80) country?: string;
  @IsOptional() @IsString() @Length(1,400) address?: string;
  @IsOptional() @IsUUID() officeId?: string;
}
export class DocumentDto extends RecipientDto {
  @IsIn(['ARCHIVE','INVOICE','ADDITION']) kind!: string;
  // Önceki terminal sürümlerinin şirket unvanı.
  @IsOptional() @IsString() @Length(0,140) name?: string;
}
class ExceptionLine {
  @IsUUID() id!: string;
  @IsUUID() groupId!: string;
}
export class ActionDto {
  @IsIn(['SEND','CHECK','CANCEL','VOID','PRINT','MATCH','OPTIONS','EXCEPTION']) action!: 'SEND'|'CHECK'|'CANCEL'|'VOID'|'PRINT'|'MATCH'|'OPTIONS'|'EXCEPTION';
  @IsOptional() @IsBoolean() single?: boolean;
  @IsOptional() @IsBoolean() copy?: boolean;
  @IsOptional() @IsIn(['send','skip']) decision?: string;
  @IsOptional() @IsString() @Length(0,200) reason?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({each:true}) @Type(() => ExceptionLine) lines?: ExceptionLine[];
}
export class CheckDto {
  @IsIn(['PAIR','LAST','X']) command!: 'PAIR'|'LAST'|'X';
}
