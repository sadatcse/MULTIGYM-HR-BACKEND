import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsObject, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';

export class SignatoryLineDto {
  @IsString()
  @MaxLength(200)
  text: string;

  @IsOptional()
  @IsBoolean()
  bold?: boolean;
}

export class SavedSignatoryDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  id?: string;

  @IsString()
  @MaxLength(200)
  name: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => SignatoryLineDto)
  lines?: SignatoryLineDto[];
}

export class UpdateLetterLibraryDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SavedSignatoryDto)
  signatories?: SavedSignatoryDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  copyToOptions?: string[];

  @IsOptional()
  @IsObject()
  idCard?: Record<string, any>;
}
