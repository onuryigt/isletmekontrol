/** POS-6 cihaz köprüsü istek gövdeleri (docs/pos-6.md §4). */
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Length, MaxLength, Min } from 'class-validator';

export class BridgeHelloDto {
  @IsOptional() @IsString() @MaxLength(40) version?: string;
  @IsOptional() @IsString() @MaxLength(40) platform?: string;
  /** { print: [{ id, name, connection }], drawer, bell, barcode, scale, customerDisplay, beep, ecr: [] } */
  @IsObject() capabilities!: Record<string, unknown>;
}

export class BridgeAckDto {
  @IsInt() @Min(1) attempt!: number;
  @IsIn(['RECEIVED', 'PRINTED', 'FAILED']) status!: 'RECEIVED' | 'PRINTED' | 'FAILED';
  @IsOptional() @IsString() @MaxLength(40) errorCode?: string;
  @IsOptional() @IsString() @MaxLength(500) error?: string;
}

export class BridgeCommandResultDto {
  @IsBoolean() ok!: boolean;
  @IsOptional() @IsString() @MaxLength(40) errorCode?: string;
  @IsOptional() @IsString() @MaxLength(500) error?: string;
  @IsOptional() data?: unknown;
}

export class BridgeEventDto {
  @IsString() @Length(1, 40) type!: string;
  @IsOptional() @IsObject() payload?: Record<string, unknown>;
}
