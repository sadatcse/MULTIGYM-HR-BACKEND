import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import * as bcrypt from 'bcryptjs';

export type EmployeeDocument = HydratedDocument<Employee>;

@Schema({ _id: false })
export class Address {
  @Prop()
  addressLine1?: string;

  @Prop()
  addressLine2?: string;

  @Prop()
  area?: string;

  @Prop()
  division?: string;

  @Prop()
  city?: string;
}

export const AddressSchema = SchemaFactory.createForClass(Address);

@Schema({ _id: false })
export class EmergencyContact {
  @Prop()
  name?: string;

  @Prop()
  relation?: string;

  @Prop()
  mobileNumber?: string;
}

export const EmergencyContactSchema = SchemaFactory.createForClass(EmergencyContact);

@Schema({ timestamps: true, collection: 'employees' })
export class Employee {
  @Prop({ unique: true, sparse: true, trim: true })
  employeeId?: string;

  @Prop({ required: [true, 'Please provide a name'] })
  name: string;

  @Prop({
    required: [true, 'Please provide an email address'],
    unique: true,
    lowercase: true,
    trim: true,
  })
  email: string;

  @Prop({ required: false })
  password?: string;

  // Forgot-password one-time code (HMAC of the 6 digits, never the code
  // itself). select:false keeps these out of every normal query.
  @Prop({ select: false })
  resetCodeHash?: string;

  @Prop({ select: false })
  resetCodeExpires?: Date;

  @Prop({ select: false, default: 0 })
  resetCodeAttempts?: number;

  @Prop({ select: false })
  resetCodeSentAt?: Date;

  @Prop()
  photo?: string;

  @Prop()
  dateOfBirth?: string;

  @Prop({ enum: ['Male', 'Female', 'Other'], default: 'Male' })
  gender?: string;

  @Prop({ enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] })
  bloodGroup?: string;

  @Prop()
  nationality?: string;

  @Prop()
  nidPassport?: string;

  @Prop()
  mobileNumber?: string;

  @Prop({ type: AddressSchema })
  presentAddress?: Address;

  @Prop({ type: AddressSchema })
  permanentAddress?: Address;

  @Prop({ type: EmergencyContactSchema })
  emergencyContact?: EmergencyContact;

  @Prop()
  department?: string;

  @Prop()
  jobPosition?: string;

  @Prop({ enum: ['Full-time', 'Part-time', 'Contract'], default: 'Full-time' })
  employeeType?: string;

  @Prop()
  joiningDate?: string;

  @Prop({
    enum: ['active', 'probation', 'suspended', 'resigned', 'terminated', 'inactive'],
    default: 'active',
  })
  status: string;

  // An employee can be attached to more than one branch (e.g. staff who
  // split their time across locations) — the first entry is treated as
  // their primary branch anywhere a single value is needed (asset/
  // maintenance snapshots, management-person records, etc).
  @Prop({ type: [String], default: [] })
  branches: string[];

  @Prop()
  shift?: string;

  @Prop()
  workSchedule?: string;

  @Prop({ trim: true, default: '' })
  dutyInTime?: string;

  @Prop({ trim: true, default: '' })
  dutyOutTime?: string;

  @Prop({
    type: [
      {
        branch: { type: String, required: true },
        shift: { type: String, default: '' },
        workSchedule: { type: String, default: '' },
        inTime: { type: String, default: '' },
        outTime: { type: String, default: '' },
        days: { type: [String], default: [] },
        notes: { type: String, default: '' },
      },
    ],
    default: [],
  })
  branchSchedules?: Array<{
    branch: string;
    shift?: string;
    workSchedule?: string;
    inTime?: string;
    outTime?: string;
    days?: string[];
    notes?: string;
  }>;

  @Prop({ type: Object, default: null })
  weeklyRoster?: any;

  @Prop({ default: 'user' })
  role: string;

  @Prop()
  resignationDate?: string;

  @Prop()
  lastWorkingDate?: string;

  // Line manager this employee reports to (Employee _id) plus a name
  // snapshot so lists don't need a populate.
  @Prop({ trim: true, default: '' })
  reportingAuthority?: string;

  @Prop({ trim: true, default: '' })
  reportingAuthorityName?: string;

  // Headline salary figures shown on the profile. The detailed breakdown
  // (allowances, fixed deductions) lives in the payroll salary structure,
  // which keeps these two in sync whenever it is saved.
  @Prop({ type: Number, default: 0 })
  basicSalary?: number;

  @Prop({ type: Number, default: 0 })
  grossSalary?: number;

  // User ID / PIN enrolled on the ZKTeco / biometric device (the first one).
  @Prop({ trim: true, index: true, sparse: true })
  deviceUserId?: string;

  // Every device user ID / PIN of the employee (e.g. one per branch device).
  @Prop({ type: [String], default: [], index: true })
  deviceUserIds?: string[];

  // Expo push tokens of the employee's signed-in phones (mobile app).
  @Prop({ type: [String], default: [], select: false })
  pushTokens?: string[];

  @Prop({
    type: [
      {
        title: { type: String, required: true },
        category: { type: String, default: 'other' },
        url: { type: String, required: true },
        fileName: { type: String, default: '' },
        uploadedAt: { type: String, default: '' },
      },
    ],
    default: [],
  })
  documents?: Array<{ title: string; category?: string; url: string; fileName?: string; uploadedAt?: string }>;

  comparePassword: (enteredPassword: string) => Promise<boolean>;
}

export const EmployeeSchema = SchemaFactory.createForClass(Employee);
EmployeeSchema.index({ status: 1 });
EmployeeSchema.index({ branches: 1, status: 1 });
EmployeeSchema.index({ name: 1 });
// One employee per mobile number (it is also a login ID); employees without
// a number are not indexed.
EmployeeSchema.index({ mobileNumber: 1 }, { unique: true, partialFilterExpression: { mobileNumber: { $type: 'string', $gt: '' } } });

// Hash password before saving if password is supplied & modified
EmployeeSchema.pre('save', async function (next) {
  if (!this.password || !this.isModified('password')) return next();
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

// Compare password instance method
EmployeeSchema.methods.comparePassword = async function (enteredPassword: string) {
  if (!this.password) return false;
  return bcrypt.compare(enteredPassword, this.password);
};

// Compatibility aliases
export type UserDocument = EmployeeDocument;
export const User = Employee;
export const UserSchema = EmployeeSchema;
