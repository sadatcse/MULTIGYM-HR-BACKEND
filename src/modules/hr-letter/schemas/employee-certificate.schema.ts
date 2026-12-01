import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type EmployeeCertificateDocument = HydratedDocument<EmployeeCertificate>;

// A certificate printed from Employee Management → Employee Documents →
// Certificates (landscape award style). The text is stored as printed, so a
// reprint always matches the original.
@Schema({ timestamps: true, collection: 'employee_certificates' })
export class EmployeeCertificate {
  @Prop({ required: true, unique: true, trim: true })
  certificateNo: string;

  // experience | no_dues | appreciation | custom
  @Prop({ required: true, trim: true, index: true })
  type: string;

  @Prop({ type: Types.ObjectId, ref: 'Employee', required: true, index: true })
  employeeId: Types.ObjectId;

  @Prop({ trim: true }) employeeName: string;
  @Prop({ trim: true }) employeeCode: string;
  @Prop({ trim: true }) designation: string;
  @Prop({ trim: true }) branch: string;

  @Prop({ trim: true }) title: string;
  @Prop({ trim: true }) presentedLine: string;
  @Prop({ trim: true }) body: string;

  @Prop({ type: Object, default: {} })
  details: Record<string, any>;

  @Prop({ type: [Object], default: [] })
  signers: Array<{ name: string; role?: string; lines?: string[] }>;

  @Prop({ trim: true }) issueDate: string; // YYYY-MM-DD

  @Prop({ type: Object, default: {} })
  style: Record<string, any>; // accent colour, second logo … as printed

  @Prop({ enum: ['issued', 'cancelled'], default: 'issued' })
  status: string;

  @Prop({ type: Object, default: null })
  issuedBy: { id: any; name: string; role: string } | null;

  @Prop({ trim: true, default: '' })
  cancelReason: string;
}

export const EmployeeCertificateSchema = SchemaFactory.createForClass(EmployeeCertificate);
