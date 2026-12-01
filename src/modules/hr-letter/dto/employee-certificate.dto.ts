import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsObject, IsOptional, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';

export const CERTIFICATE_KINDS = ['experience', 'no_dues', 'appreciation', 'crest', 'custom'] as const;

export class CertificateSignerDto {
  @IsString() @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(120) role?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(4) @IsString({ each: true }) @MaxLength(160, { each: true }) lines?: string[];
}

export class CertificateItemDto {
  @IsString() employeeId: string;
  // Body text with the employee's details already filled in.
  @IsString() @MaxLength(3000) body: string;
  // Name line and info chips printed with it (designation, ID, last day).
  @IsOptional() @IsObject() details?: Record<string, any>;
}

export class IssueCertificatesDto {
  @IsIn(CERTIFICATE_KINDS as unknown as string[]) type: string;
  @IsString() @MaxLength(160) title: string;
  @IsOptional() @IsString() @MaxLength(200) presentedLine?: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) issueDate: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => CertificateItemDto) items: CertificateItemDto[];
  @IsArray() @ArrayMaxSize(4) @ValidateNested({ each: true }) @Type(() => CertificateSignerDto) signers: CertificateSignerDto[];
  @IsOptional() @IsObject() style?: Record<string, any>;
}
