import { IsIn, IsNotEmpty, IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';

export class CancelLetterDto {
  @IsNotEmpty({ message: 'Please give a reason for cancelling this letter' })
  @IsString()
  @MaxLength(500)
  reason: string;
}

// Actions the browser may record against a letter.
export class ClientAuditDto {
  @IsIn(['viewed', 'printed', 'downloaded'])
  action: 'viewed' | 'printed' | 'downloaded';
}

// Signed copy the employee returned (uploaded first via /upload/document).
export class SignedCopyDto {
  @IsNotEmpty({ message: 'Upload the signed file first' })
  @IsUrl({ require_tld: false }, { message: 'Invalid file link' })
  @MaxLength(1000)
  url: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  fileName?: string;
}
