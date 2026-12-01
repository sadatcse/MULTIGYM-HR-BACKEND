import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';
import { HR_LETTER_TYPES } from './hr-letter-template.schema';

export type EmployeeHrLetterDocument = HydratedDocument<EmployeeHrLetter>;

@Schema({ timestamps: true, collection: 'employee_hr_letters' })
export class EmployeeHrLetter {
  @Prop({ type: Types.ObjectId, ref: 'Employee', required: true, index: true })
  employeeId: Types.ObjectId;

  @Prop({ trim: true, index: true })
  employeeCode?: string;

  @Prop({ required: true, trim: true })
  employeeName: string;

  @Prop({ trim: true })
  employeePhoto?: string;

  @Prop({
    required: true,
    enum: HR_LETTER_TYPES,
    index: true,
  })
  letterType: string;

  // Shared by every version of a letter (v1, reissued v2, ...); unique
  // together with `version` (see indexes below).
  @Prop({ required: true, trim: true })
  letterNumber: string;

  @Prop({ required: true, trim: true })
  letterDate: string;

  @Prop({ trim: true })
  effectiveDate?: string;

  @Prop({ type: Types.ObjectId, ref: 'HrLetterTemplate', default: null })
  templateId?: Types.ObjectId;

  @Prop({ trim: true })
  branch?: string;

  @Prop({ trim: true })
  department?: string;

  @Prop({ trim: true })
  designation?: string;

  @Prop({
    required: true,
    enum: ['draft', 'generated', 'issued', 'reissued', 'cancelled'],
    default: 'generated',
    index: true,
  })
  status: string;

  @Prop({ default: 1, type: Number })
  version: number;

  @Prop({ type: Types.ObjectId, ref: 'EmployeeHrLetter', default: null })
  parentLetterId?: Types.ObjectId;

  @Prop({ type: SchemaTypes.Mixed, default: {} })
  inputData: Record<string, any>;

  /**
   * Complete, immutable rendered snapshot of the official letter at time of generation.
   * Ensures that past letters never alter if employee details change later.
   */
  @Prop({ type: SchemaTypes.Mixed, required: true })
  contentSnapshot: {
    company: {
      name: string;
      tagline?: string;
      brands?: string;
      logo?: string;
      address?: string;
      phone?: string;
      email?: string;
      website?: string;
    };
    branch?: {
      name: string;
      address?: string;
      phone?: string;
      website?: string;
    };
    letterMeta: {
      letterType: string;
      letterNumber: string;
      letterDate: string;
      letterDateDisplay?: string;
      effectiveDate?: string;
      effectiveDateDisplay?: string;
      titleBangla: string;
      titleEnglish?: string;
      subject: string;
    };
    recipient: {
      employeeId?: string;
      name: string;
      fatherOrHusbandName?: string;
      designation?: string;
      department?: string;
      branch?: string;
      joiningDate?: string;
      phone?: string;
      presentAddress?: string;
      permanentAddress?: string;
      nidPassport?: string;
      emergencyContact?: string;
    };
    infoTable: Array<{
      key: string;
      labelBangla: string;
      labelEnglish?: string;
      value: string;
    }>;
    sections: Array<{
      sectionNumber: string;
      titleBangla: string;
      titleEnglish?: string;
      introText?: string;
      details?: string;
      clauses?: string[];
    }>;
    signatories: {
      issuedBy: {
        name: string;
        designation: string;
        title?: string;
      };
      approvedBy: {
        name: string;
        designation: string;
        company?: string;
        onBehalfOf?: string;
      };
      // Signers in print order (newer letters); older letters have only
      // issuedBy / approvedBy.
      people?: Array<{ name: string; lines: Array<{ text: string; bold?: boolean }>; position: 'auto' | 'left' | 'center' | 'right' }>;
      copyTo?: string[];
    };
    acknowledgementRequired: boolean;
    acknowledgementText?: string;
  };

  @Prop({ trim: true })
  fileUrl?: string;

  @Prop({ trim: true })
  fileName?: string;

  // The copy the employee signed, scanned and uploaded back (PDF/image).
  @Prop({
    type: {
      url: String,
      fileName: String,
      uploadedAt: Date,
      uploadedBy: { id: { type: Types.ObjectId, ref: 'User' }, name: String, role: String },
    },
    default: null,
    _id: false,
  })
  // Reply deadline (e.g. show cause notice): the task created for the
  // employee's written reply, the reminder stages already pushed
  // (d2, d1, d0, over) and whether reminders are finished.
  @Prop({ type: Types.ObjectId, ref: 'Task', default: null })
  replyTaskId?: Types.ObjectId | null;

  @Prop({ type: [String], default: [] })
  deadlineReminders?: string[];

  @Prop({ default: false })
  deadlineDone?: boolean;

  signedCopy?: {
    url: string;
    fileName?: string;
    uploadedAt: Date;
    uploadedBy?: { id: Types.ObjectId; name: string; role: string };
  } | null;

  // Which record raised this letter automatically (e.g. an asset handover).
  @Prop({
    type: { module: String, refId: { type: Types.ObjectId } },
    default: null,
    _id: false,
  })
  source?: { module: string; refId: Types.ObjectId } | null;

  @Prop({ trim: true })
  remarks?: string;

  @Prop({ trim: true })
  reissueReason?: string;

  @Prop({
    type: {
      id: { type: Types.ObjectId, ref: 'User' },
      name: String,
      role: String,
    },
    default: null,
  })
  generatedBy?: {
    id: Types.ObjectId;
    name: string;
    role: string;
  };

  @Prop({ default: Date.now })
  generatedAt: Date;

  // Set when a draft is issued (or immediately for letters created issued).
  @Prop({ type: Date, default: null })
  issuedAt?: Date | null;

  @Prop({ type: Object, default: null })
  updatedBy?: { id: Types.ObjectId; name: string; role: string } | null;

  // Issued letters are voided instead of deleted so the memo number and
  // its history stay on record.
  @Prop({ type: Date, default: null })
  cancelledAt?: Date | null;

  @Prop({ trim: true })
  cancelReason?: string;

  @Prop({ type: Object, default: null })
  cancelledBy?: { id: Types.ObjectId; name: string; role: string } | null;
}

export const EmployeeHrLetterSchema = SchemaFactory.createForClass(EmployeeHrLetter);
EmployeeHrLetterSchema.index({ employeeId: 1, letterType: 1 });
EmployeeHrLetterSchema.index({ letterNumber: 1, version: 1 }, { unique: true });
EmployeeHrLetterSchema.index({ branch: 1, status: 1, createdAt: -1 });
EmployeeHrLetterSchema.index({ createdAt: -1 });
EmployeeHrLetterSchema.index({ 'source.refId': 1, letterType: 1 });
