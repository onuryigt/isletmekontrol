import { IsString, IsUUID, Length, MaxLength } from 'class-validator';

class KioskSessionDto {
  @IsUUID() session!: string;
  @IsString() @MaxLength(64) ticketToken!: string;
}
export class KioskCardDto extends KioskSessionDto {
  @IsString() @Length(1, 64) code!: string;
}
