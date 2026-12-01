import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Actor, actorRef, escapeRegex, GymAssetCoreService, round2 } from './gym-asset-core.service';
import { GymAssetMaintenance, GymAssetMaintenanceDocument } from './schemas/gym-asset-records.schema';
import { GymAssetMaintenancePlan, GymAssetMaintenancePlanDocument } from './schemas/gym-asset-plan.schema';
import { CompletePlanDto, CreatePlanDto, ReschedulePlanDto, SkipPlanDto, UpdatePlanDto } from './dto/gym-asset.dto';

const DAY = 24 * 3600 * 1000;
const isDup = (e: any) => e?.code === 11000;
const label = (s: string) => s.replace(/_/g, ' ');
const iso = (d?: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : '');

/** Today as a UTC-midnight date in Dhaka time (same rule as the maintenance schedule). */
const todayDate = () => new Date(`${new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10)}T00:00:00.000Z`);
const dayOf = (v: string | Date) => new Date(`${iso(new Date(v))}T00:00:00.000Z`);

/** date + n units. Months/years keep the day of month, clamped (31 Jan + 1 month = 28/29 Feb). */
export function addInterval(from: Date, every: number, unit: string) {
  const d = new Date(from);
  if (unit === 'day') d.setUTCDate(d.getUTCDate() + every);
  else if (unit === 'week') d.setUTCDate(d.getUTCDate() + every * 7);
  else {
    const months = unit === 'year' ? every * 12 : every;
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + months);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  }
  return d;
}

export const frequencyText = (every: number, unit: string) => (every === 1 ? `Every ${unit}` : `Every ${every} ${unit}s`);

@Injectable()
export class GymAssetPlanService {
  constructor(
    private readonly core: GymAssetCoreService,
    @InjectModel(GymAssetMaintenancePlan.name) private readonly planModel: Model<GymAssetMaintenancePlanDocument>,
    @InjectModel(GymAssetMaintenance.name) private readonly maintenanceModel: Model<GymAssetMaintenanceDocument>,
  ) {}

  private async plan(id: string) {
    const plan = Types.ObjectId.isValid(id) ? await this.planModel.findById(id) : null;
    if (!plan) throw new NotFoundException('Maintenance schedule not found');
    return plan;
  }

  /** Validates the picked assets and turns them into plan lines. */
  private async lines(input: { asset: string; nextDue?: string }[], firstDue: Date, keep: Map<string, any> = new Map()) {
    const ids = [...new Set(input.map((x) => x.asset))];
    const assets = await this.core.assetModel.find({ _id: { $in: ids.map((i) => new Types.ObjectId(i)) } }).select('assetCode name status').lean();
    const byId = new Map(assets.map((a: any) => [String(a._id), a]));
    const missing = ids.filter((i) => !byId.has(i));
    if (missing.length) throw new BadRequestException(`${missing.length} picked asset${missing.length === 1 ? " doesn't" : "s don't"} exist any more`);
    const disposed = assets.filter((a: any) => a.status !== 'active');
    if (disposed.length) throw new BadRequestException(`Disposed assets can't be scheduled: ${disposed.map((a: any) => a.assetCode).join(', ')}`);
    const seen = new Set<string>();
    return input
      .filter((x) => (seen.has(x.asset) ? false : (seen.add(x.asset), true)))
      .map((x) => {
        const a: any = byId.get(x.asset);
        const old = keep.get(x.asset);
        return {
          asset: a._id,
          assetCode: a.assetCode,
          assetName: a.name,
          nextDue: x.nextDue ? dayOf(x.nextDue) : old?.nextDue || firstDue,
          lastDone: old?.lastDone,
          lastMaintenanceId: old?.lastMaintenanceId || '',
        };
      });
  }

  // ---------------------------------------------------------------- plans
  async list(q: Record<string, any>) {
    const filter: Record<string, any> = {};
    if (q.status && q.status !== 'all') filter.status = q.status;
    if (q.asset && Types.ObjectId.isValid(q.asset)) filter['assets.asset'] = new Types.ObjectId(q.asset);
    if (q.search?.trim()) {
      const re = { $regex: escapeRegex(q.search.trim()), $options: 'i' };
      filter.$or = [{ title: re }, { planId: re }, { 'assets.assetCode': re }, { 'assets.assetName': re }, { serviceProvider: re }];
    }
    const today = todayDate().getTime();
    const plans = await this.planModel.find(filter).sort({ status: 1, title: 1 }).lean();
    return plans.map((p: any) => {
      const due = p.assets.map((a: any) => Math.round((new Date(a.nextDue).getTime() - today) / DAY));
      return {
        ...p,
        frequency: frequencyText(p.every, p.unit),
        counts: {
          assets: p.assets.length,
          overdue: due.filter((d: number) => d < 0).length,
          dueSoon: due.filter((d: number) => d >= 0 && d <= (p.reminderDays ?? 7)).length,
        },
        nextDue: p.assets.length ? new Date(Math.min(...p.assets.map((a: any) => new Date(a.nextDue).getTime()))) : null,
      };
    });
  }

  async create(dto: CreatePlanDto, actor: Actor) {
    if (!dto.assets?.length) throw new BadRequestException('Pick at least one asset');
    const firstDue = dayOf(dto.firstDue);
    const assets = await this.lines(dto.assets, firstDue);
    const by = actorRef(actor);
    const planId = await this.core.nextId('PLN');
    const plan = await this.planModel.create({
      planId,
      title: dto.title.trim(),
      maintenanceType: dto.maintenanceType || 'preventive',
      instructions: (dto.instructions || '').trim(),
      every: dto.every,
      unit: dto.unit,
      anchor: dto.anchor || 'completion',
      reminderDays: dto.reminderDays ?? 7,
      serviceProvider: (dto.serviceProvider || '').trim(),
      technician: (dto.technician || '').trim(),
      estimatedCost: dto.estimatedCost || 0,
      assets,
      status: dto.status || 'active',
      by,
      updatedBy: by,
    });
    await this.core.log(
      assets.map((a) => ({ asset: a.asset, assetCode: a.assetCode, event: 'maintenance_scheduled', message: `Added to recurring maintenance "${plan.title}" (${frequencyText(plan.every, plan.unit).toLowerCase()}), first due ${iso(a.nextDue)}`, ref: planId, by })),
    );
    return plan;
  }

  async update(id: string, dto: UpdatePlanDto, actor: Actor) {
    const plan = await this.plan(id);
    for (const k of ['title', 'instructions', 'serviceProvider', 'technician'] as const) if (dto[k] !== undefined) (plan as any)[k] = String(dto[k]).trim();
    for (const k of ['maintenanceType', 'every', 'unit', 'anchor', 'reminderDays', 'estimatedCost', 'status'] as const) if (dto[k] !== undefined) (plan as any)[k] = dto[k];
    if (!plan.title) throw new BadRequestException('Give the schedule a name');
    const by = actorRef(actor);
    if (dto.assets) {
      if (!dto.assets.length) throw new BadRequestException('Pick at least one asset');
      const keep = new Map(plan.assets.map((a: any) => [String(a.asset), a]));
      const firstDue = dto.firstDue ? dayOf(dto.firstDue) : todayDate();
      const next = await this.lines(dto.assets, firstDue, keep);
      const added = next.filter((a) => !keep.has(String(a.asset)));
      plan.assets = next as any;
      if (added.length) await this.core.log(added.map((a) => ({ asset: a.asset, assetCode: a.assetCode, event: 'maintenance_scheduled', message: `Added to recurring maintenance "${plan.title}", first due ${iso(a.nextDue)}`, ref: plan.planId, by })));
    }
    plan.updatedBy = by;
    await plan.save();
    return plan;
  }

  async remove(id: string) {
    const plan = await this.plan(id);
    await plan.deleteOne();
    return { _id: plan._id };
  }

  // ---------------------------------------------------------------- due list
  /** Every (plan, asset) occurrence of active plans, soonest first. */
  async due(q: Record<string, any>) {
    const today = todayDate().getTime();
    const plans = await this.planModel.find({ status: 'active' }).lean();
    const assetIds = [...new Set(plans.flatMap((p: any) => p.assets.map((a: any) => String(a.asset))))];
    const assetFilter: Record<string, any> = { _id: { $in: assetIds.map((i) => new Types.ObjectId(i)) }, status: 'active' };
    for (const key of ['location', 'category'] as const) {
      if (!q[key] || q[key] === 'all') continue;
      if (!Types.ObjectId.isValid(q[key])) throw new BadRequestException(`Invalid ${key}`);
      assetFilter[key] = new Types.ObjectId(q[key]);
    }
    const assets = await this.core.assetModel
      .find(assetFilter)
      .select('assetCode name category location place condition brand modelNumber')
      .populate('category', 'name')
      .populate('location', 'name')
      .populate('place', 'name')
      .lean();
    const byId = new Map(assets.map((a: any) => [String(a._id), a]));
    const open = await this.maintenanceModel.find({ asset: { $in: assets.map((a: any) => a._id) }, status: { $in: ['pending', 'in_progress'] } }).select('asset maintenanceId').lean();
    const openBy = new Map(open.map((m: any) => [String(m.asset), m.maintenanceId]));
    const re = q.search?.trim() ? new RegExp(escapeRegex(q.search.trim()), 'i') : null;

    const all: any[] = [];
    for (const p of plans as any[]) {
      for (const line of p.assets) {
        const asset = byId.get(String(line.asset));
        if (!asset) continue;
        if (re && !re.test(`${p.title} ${p.planId} ${asset.assetCode} ${asset.name} ${asset.brand || ''}`)) continue;
        const daysLeft = Math.round((new Date(line.nextDue).getTime() - today) / DAY);
        const bucket = daysLeft < 0 ? 'overdue' : daysLeft <= (p.reminderDays ?? 7) ? 'soon' : 'later';
        all.push({
          plan: { _id: p._id, planId: p.planId, title: p.title, maintenanceType: p.maintenanceType, every: p.every, unit: p.unit, anchor: p.anchor, frequency: frequencyText(p.every, p.unit), instructions: p.instructions, serviceProvider: p.serviceProvider, technician: p.technician, estimatedCost: p.estimatedCost, reminderDays: p.reminderDays },
          asset,
          nextDue: line.nextDue,
          lastDone: line.lastDone,
          lastMaintenanceId: line.lastMaintenanceId,
          daysLeft,
          bucket,
          openMaintenance: openBy.get(String(asset._id)) || null,
        });
      }
    }
    all.sort((a, b) => a.daysLeft - b.daysLeft);
    const summary = { overdue: 0, soon: 0, later: 0, total: all.length, plans: plans.length };
    for (const r of all) summary[r.bucket as 'overdue' | 'soon' | 'later'] += 1;
    const window = q.window || 'all';
    const max = { week: 7, month: 30, quarter: 90 }[window as 'week' | 'month' | 'quarter'];
    const data = window === 'all' ? all : window === 'overdue' ? all.filter((r) => r.daysLeft < 0) : window === 'soon' ? all.filter((r) => r.bucket !== 'later') : all.filter((r) => r.daysLeft <= max);
    return { data, summary, total: data.length };
  }

  // ---------------------------------------------------------------- per-asset actions
  private line(plan: any, assetId: string) {
    const line = plan.assets.find((a: any) => String(a.asset) === assetId);
    if (!line) throw new NotFoundException('This asset is not on the schedule');
    return line;
  }

  /** Done: writes a completed maintenance record and moves the asset's next due date on. */
  async complete(planId: string, assetId: string, dto: CompletePlanDto, actor: Actor) {
    if (dto.requestId) {
      const existing = await this.maintenanceModel.findOne({ requestId: dto.requestId }).lean();
      if (existing) return existing;
    }
    const plan = await this.plan(planId);
    if (plan.status !== 'active') throw new BadRequestException('This schedule is paused. Switch it on first.');
    const line = this.line(plan, assetId);
    const today = todayDate();
    const doneOn = dto.doneDate ? dayOf(dto.doneDate) : today;
    if (doneOn.getTime() > today.getTime()) throw new BadRequestException("The done date can't be in the future");
    const dueOn = new Date(line.nextDue);
    let next = addInterval(plan.anchor === 'schedule' ? dueOn : doneOn, plan.every, plan.unit);
    // Fixed calendar: if it was done very late, jump to the first slot after today.
    while (plan.anchor === 'schedule' && next.getTime() <= today.getTime()) next = addInterval(next, plan.every, plan.unit);
    const by = actorRef(actor);

    try {
      return await this.core.inTransaction(async (session) => {
        const asset = await this.core.activeAsset(assetId, session);
        const open = await this.maintenanceModel.findOne({ asset: asset._id, status: { $in: ['pending', 'in_progress'] } }).select('maintenanceId').session(session).lean();
        if (open) throw new BadRequestException(`${asset.assetCode} has open maintenance (${open.maintenanceId}). Finish that record first.`);
        const names = await this.core.namesOf([String(asset.location)], [String(asset.place)]);
        const maintenanceId = await this.core.nextId('MNT', session);
        const condition = ['damaged', 'non_functional', 'under_maintenance'].includes(asset.condition) ? 'good' : asset.condition;
        const [record] = await this.maintenanceModel.create(
          [
            {
              maintenanceId,
              asset: asset._id,
              assetCode: asset.assetCode,
              assetName: asset.name,
              location: { id: String(asset.location), name: names.location.get(String(asset.location)) || '—' },
              place: { id: String(asset.place), name: names.place.get(String(asset.place)) || '—' },
              problem: `${plan.title} — recurring ${label(plan.maintenanceType)} (${plan.planId}, was due ${iso(dueOn)})`,
              maintenanceType: plan.maintenanceType,
              serviceProvider: (dto.serviceProvider ?? plan.serviceProvider ?? '').trim(),
              technician: (dto.technician ?? plan.technician ?? '').trim(),
              maintenanceDate: doneOn,
              completionDate: doneOn,
              cost: dto.cost ?? plan.estimatedCost ?? 0,
              status: 'completed',
              attachments: [],
              remarks: (dto.remarks || '').trim(),
              conditionBefore: asset.condition,
              conditionAfter: condition,
              requestId: dto.requestId,
              by,
            },
          ],
          { session },
        );
        await this.planModel.updateOne(
          { _id: plan._id, 'assets.asset': asset._id },
          { $set: { 'assets.$.nextDue': next, 'assets.$.lastDone': doneOn, 'assets.$.lastMaintenanceId': maintenanceId, updatedBy: by } },
          { session },
        );
        if (condition !== asset.condition) await this.core.assetModel.updateOne({ _id: asset._id }, { $set: { condition, updatedBy: by } }, { session });
        await this.core.log(
          {
            asset: asset._id,
            assetCode: asset.assetCode,
            event: 'maintenance_completed',
            message: `Recurring maintenance "${plan.title}" done${record.cost ? `, cost ${round2(record.cost)}` : ''}. Next due ${iso(next)}.`,
            ref: maintenanceId,
            changes: condition !== asset.condition ? [{ field: 'Condition', from: asset.condition, to: condition }] : [],
            by,
          },
          session,
        );
        return { ...record.toObject(), nextDue: next };
      });
    } catch (e) {
      if (isDup(e) && dto.requestId) {
        const existing = await this.maintenanceModel.findOne({ requestId: dto.requestId }).lean();
        if (existing) return existing;
      }
      throw e;
    }
  }

  /** Skip this occurrence: next due moves on one interval, nothing is recorded as done. */
  async skip(planId: string, assetId: string, dto: SkipPlanDto, actor: Actor) {
    const plan = await this.plan(planId);
    const line = this.line(plan, assetId);
    const from = new Date(line.nextDue);
    const today = todayDate();
    let next = addInterval(from, plan.every, plan.unit);
    while (next.getTime() <= today.getTime()) next = addInterval(next, plan.every, plan.unit);
    const by = actorRef(actor);
    await this.planModel.updateOne({ _id: plan._id, 'assets.asset': line.asset }, { $set: { 'assets.$.nextDue': next, updatedBy: by } });
    await this.core.log({ asset: line.asset, assetCode: line.assetCode, event: 'maintenance_skipped', message: `Recurring maintenance "${plan.title}" due ${iso(from)} skipped${dto.reason?.trim() ? `: ${dto.reason.trim()}` : ''}. Next due ${iso(next)}.`, ref: plan.planId, by });
    return { nextDue: next };
  }

  async reschedule(planId: string, assetId: string, dto: ReschedulePlanDto, actor: Actor) {
    const plan = await this.plan(planId);
    const line = this.line(plan, assetId);
    const next = dayOf(dto.nextDue);
    const by = actorRef(actor);
    await this.planModel.updateOne({ _id: plan._id, 'assets.asset': line.asset }, { $set: { 'assets.$.nextDue': next, updatedBy: by } });
    await this.core.log({ asset: line.asset, assetCode: line.assetCode, event: 'maintenance_scheduled', message: `Recurring maintenance "${plan.title}" moved from ${iso(line.nextDue)} to ${iso(next)}.`, ref: plan.planId, by });
    return { nextDue: next };
  }
}

