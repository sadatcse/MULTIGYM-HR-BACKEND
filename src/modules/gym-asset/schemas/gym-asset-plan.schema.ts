import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { ACTOR_SHAPE, ActorRef, MAINTENANCE_TYPES } from './gym-asset-common';

export const PLAN_UNITS = ['day', 'week', 'month', 'year'] as const;
export const PLAN_ANCHORS = ['completion', 'schedule'] as const;

// One asset covered by a plan, with its own next due date.
@Schema({ _id: false })
export class PlanAsset {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'GymAsset', required: true })
  asset: Types.ObjectId;

  @Prop({ required: true })
  assetCode: string;

  @Prop({ required: true })
  assetName: string;

  @Prop({ required: true })
  nextDue: Date;

  @Prop()
  lastDone?: Date;

  @Prop({ default: '' })
  lastMaintenanceId: string;
}
export const PlanAssetSchema = SchemaFactory.createForClass(PlanAsset);

export type GymAssetMaintenancePlanDocument = HydratedDocument<GymAssetMaintenancePlan>;

/**
 * Recurring (preventive) maintenance: a task done on a set of assets every
 * N days / weeks / months / years. Marking an asset done writes a completed
 * maintenance record and moves its next due date on by one interval.
 */
@Schema({ timestamps: true, collection: 'gym_asset_maintenance_plans' })
export class GymAssetMaintenancePlan {
  @Prop({ required: true, unique: true })
  planId: string;

  @Prop({ required: [true, 'Give the schedule a name'], trim: true })
  title: string;

  @Prop({ enum: MAINTENANCE_TYPES, default: 'preventive' })
  maintenanceType: string;

  // What to do each time (checklist / instructions).
  @Prop({ trim: true, default: '' })
  instructions: string;

  @Prop({ required: true, min: 1, max: 365 })
  every: number;

  @Prop({ enum: PLAN_UNITS, required: true })
  unit: string;

  // completion: next due counts from the day it was done.
  // schedule:   next due counts from the day it was due (keeps a fixed calendar).
  @Prop({ enum: PLAN_ANCHORS, default: 'completion' })
  anchor: string;

  // Shown as "due soon" this many days before the due date.
  @Prop({ default: 7, min: 0, max: 90 })
  reminderDays: number;

  @Prop({ trim: true, default: '' })
  serviceProvider: string;

  @Prop({ trim: true, default: '' })
  technician: string;

  @Prop({ default: 0, min: 0 })
  estimatedCost: number;

  @Prop({ type: [PlanAssetSchema], default: [] })
  assets: PlanAsset[];

  @Prop({ enum: ['active', 'paused'], default: 'active', index: true })
  status: string;

  @Prop({ type: ACTOR_SHAPE, default: () => ({}) })
  by: ActorRef;

  @Prop({ type: ACTOR_SHAPE, default: () => ({}) })
  updatedBy: ActorRef;
}
export const GymAssetMaintenancePlanSchema = SchemaFactory.createForClass(GymAssetMaintenancePlan);
GymAssetMaintenancePlanSchema.index({ 'assets.asset': 1 });
