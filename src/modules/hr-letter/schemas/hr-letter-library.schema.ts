import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type HrLetterLibraryDocument = HydratedDocument<HrLetterLibrary>;

export type SignatoryLine = { text: string; bold?: boolean };
export type SavedSignatory = { id: string; name: string; lines: SignatoryLine[] };

// Saved people who sign letters and the "Copy to" list. HR picks from these
// on the Create letter page. A single document (key: 'default').
@Schema({ timestamps: true, collection: 'hr_letter_library' })
export class HrLetterLibrary {
  @Prop({ required: true, unique: true, default: 'default' })
  key: string;

  @Prop({ type: [Object], default: [] })
  signatories: SavedSignatory[];

  @Prop({ type: [String], default: [] })
  copyToOptions: string[];

  // ID card wording and contact lines (Employee Management → ID Cards).
  @Prop({ type: Object, default: {} })
  idCard: Record<string, any>;

  // Certificate wording per type, signers and style (Certificates tab).
  @Prop({ type: Object, default: {} })
  certificates: Record<string, any>;
}

export const HrLetterLibrarySchema = SchemaFactory.createForClass(HrLetterLibrary);
