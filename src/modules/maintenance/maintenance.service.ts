import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  MaintenanceRequest,
  MaintenanceRequestDocument,
  MaintenanceStatus,
  MaintenanceAssigneeType,
} from './schemas/maintenance-request.schema';
import {
  MaintenanceWorkUpdate,
  MaintenanceWorkUpdateDocument,
} from './schemas/maintenance-work-update.schema';
import { Employee, EmployeeDocument } from '../user/schemas/employee.schema';
import { Vendor, VendorDocument } from '../vendor/schemas/vendor.schema';
import {
  Task,
  TaskDocument,
  TaskStatus,
  TaskPriority,
  InstructionSource,
  CompletionCondition,
} from '../task/schemas/task.schema';
import {
  TaskAssignee,
  TaskAssigneeDocument,
} from '../task/schemas/task-assignee.schema';
import {
  TaskAuditLog,
  TaskAuditLogDocument,
  TaskEventType,
} from '../task/schemas/task-audit-log.schema';
import { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto';
import { GymAssetCoreService, escapeRegex } from '../gym-asset/gym-asset-core.service';
import { GymAssetOpsService } from '../gym-asset/gym-asset-ops.service';
import { UpdateMaintenanceDto } from '../gym-asset/dto/gym-asset.dto';
import {
  AssignMaintenanceDto,
  AddWorkUpdateDto,
  CompleteMaintenanceDto,
  RejectMaintenanceDto,
  CancelMaintenanceDto,
} from './dto/maintenance-actions.dto';

const ADMIN_ROLES = ['SUPERADMIN', 'SUPER ADMIN', 'ADMIN', 'DIRECTOR', 'MANAGER', 'MD'];

const CLOSED_STATUSES = [MaintenanceStatus.COMPLETED, MaintenanceStatus.REJECTED, MaintenanceStatus.CANCELLED];

@Injectable()
export class MaintenanceService implements OnModuleInit {
  private readonly logger = new Logger(MaintenanceService.name);

  constructor(
    @InjectModel(MaintenanceRequest.name)
    private readonly requestModel: Model<MaintenanceRequestDocument>,
    @InjectModel(MaintenanceWorkUpdate.name)
    private readonly workUpdateModel: Model<MaintenanceWorkUpdateDocument>,
    @InjectModel(Employee.name)
    private readonly employeeModel: Model<EmployeeDocument>,
    @InjectModel(Vendor.name)
    private readonly vendorModel: Model<VendorDocument>,
    @InjectModel(Task.name)
    private readonly taskModel: Model<TaskDocument>,
    @InjectModel(TaskAssignee.name)
    private readonly assigneeModel: Model<TaskAssigneeDocument>,
    @InjectModel(TaskAuditLog.name)
    private readonly auditLogModel: Model<TaskAuditLogDocument>,
    private readonly gymCore: GymAssetCoreService,
    private readonly gymOps: GymAssetOpsService,
  ) {}

  async onModuleInit() {
    try {
      // Auto-backfill: find employee-assigned maintenance requests without linked tasks
      const unlinked = await this.requestModel.find({
        assignedToType: MaintenanceAssigneeType.EMPLOYEE,
        assignedToEmployee: { $ne: null },
        $or: [{ linkedTask: { $exists: false } }, { linkedTask: null }],
      });

      if (unlinked.length > 0) {
        this.logger.log(`Found ${unlinked.length} unlinked maintenance requests with employee assignees. Backfilling tasks...`);
        for (const req of unlinked) {
          try {
            const fallbackActor = (req.updatedBy || req.createdBy || req.assignedToEmployee) as any;
            await this.syncTaskForMaintenance(req, fallbackActor);
            await req.save();
          } catch (itemErr) {
            this.logger.warn(`Failed backfilling task for maintenance request ${req._id}: ${(itemErr as Error).message}`);
          }
        }
        this.logger.log(`Maintenance task backfill completed.`);
      }
    } catch (err) {
      this.logger.warn(`Maintenance onModuleInit backfill skipped: ${(err as Error).message}`);
    }
  }

  // Synchronize or create a real task in the Tasks collection for an employee-assigned maintenance request
  async syncTaskForMaintenance(request: MaintenanceRequestDocument, actorId: Types.ObjectId) {
    if (!request.assignedToEmployee) return null;

    let taskPriority = TaskPriority.MEDIUM;
    const reqPriority = (request.priority || '').toUpperCase();
    if (reqPriority === 'URGENT') taskPriority = TaskPriority.URGENT;
    else if (reqPriority === 'HIGH') taskPriority = TaskPriority.HIGH;
    else if (reqPriority === 'LOW') taskPriority = TaskPriority.LOW;

    const deadline = request.deadline
      ? new Date(request.deadline)
      : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const taskTitle = `[Maintenance] ${request.category || 'General'}: ${request.issue}`;
    const taskDesc = request.description
      ? `${request.description}\n\n[Maintenance Work Order Details]\nBranch: ${request.branch}\nCategory: ${request.category}\nEstimated Cost: ৳${request.estimatedCost || 0}`
      : `Maintenance work order for ${request.category} at ${request.branch}.\nIssue: ${request.issue}\nEstimated Cost: ৳${request.estimatedCost || 0}`;

    // If already linked to a task, update the existing task
    if (request.linkedTask) {
      const existingTask = await this.taskModel.findById(request.linkedTask);
      if (existingTask) {
        existingTask.title = taskTitle;
        existingTask.description = taskDesc;
        existingTask.priority = taskPriority;
        existingTask.deadline = deadline;
        existingTask.branch = request.branch || existingTask.branch;
        existingTask.relatedMaintenanceRequest = request._id;
        if (request.status === MaintenanceStatus.COMPLETED) {
          existingTask.status = TaskStatus.COMPLETED;
          existingTask.progress = 100;
          existingTask.completedAt = new Date();
        } else if (request.status === MaintenanceStatus.IN_PROGRESS && existingTask.status === TaskStatus.PENDING) {
          existingTask.status = TaskStatus.IN_PROGRESS;
        }
        await existingTask.save();

        // Ensure task assignee document exists
        const existingAssignee = await this.assigneeModel.findOne({
          task: existingTask._id,
          employee: request.assignedToEmployee,
        });

        if (!existingAssignee) {
          await this.assigneeModel.create({
            task: existingTask._id,
            employee: request.assignedToEmployee,
            status: existingTask.status || TaskStatus.PENDING,
            progress: existingTask.progress || 0,
            startedAt: existingTask.status === TaskStatus.IN_PROGRESS ? new Date() : undefined,
            completedAt: existingTask.status === TaskStatus.COMPLETED ? new Date() : undefined,
          });
        } else {
          if (request.status === MaintenanceStatus.COMPLETED) {
            existingAssignee.status = TaskStatus.COMPLETED;
            existingAssignee.progress = 100;
            existingAssignee.completedAt = new Date();
            await existingAssignee.save();
          }
        }
        return existingTask;
      }
    }

    // Determine initial task status based on maintenance request status
    let initialStatus = TaskStatus.PENDING;
    let initialProgress = 0;
    if (request.status === MaintenanceStatus.COMPLETED) {
      initialStatus = TaskStatus.COMPLETED;
      initialProgress = 100;
    } else if (request.status === MaintenanceStatus.IN_PROGRESS) {
      initialStatus = TaskStatus.IN_PROGRESS;
    }

    const newTask = new this.taskModel({
      title: taskTitle,
      description: taskDesc,
      instructionSource: InstructionSource.MANAGEMENT,
      instructionSourceCustom: 'Maintenance Work Order',
      issuedBy: actorId,
      branch: request.branch || 'All Branches',
      department: 'Maintenance',
      category: 'Maintenance',
      priority: taskPriority,
      instructionDate: request.reportedDate || new Date(),
      startDate: new Date(),
      deadline,
      status: initialStatus,
      progress: initialProgress,
      approvalRequired: false,
      completionProofRequired: true,
      completionCondition: CompletionCondition.ALL_ASSIGNEES,
      attachments: (request.beforePhotos || []).map((url, idx) => ({
        name: `Before Photo ${idx + 1}`,
        url,
      })),
      remarks: `Automated maintenance task for request #${request._id.toString()}`,
      relatedMaintenanceRequest: request._id,
      createdBy: actorId,
      isOverdue: deadline < new Date(),
    });

    const savedTask = await newTask.save();
    request.linkedTask = savedTask._id as any;

    await this.assigneeModel.create({
      task: savedTask._id,
      employee: request.assignedToEmployee,
      status: initialStatus,
      progress: initialProgress,
      startedAt: initialStatus === TaskStatus.IN_PROGRESS ? new Date() : undefined,
      completedAt: initialStatus === TaskStatus.COMPLETED ? new Date() : undefined,
    });

    try {
      await this.auditLogModel.create({
        task: savedTask._id,
        actor: actorId,
        targetEmployee: request.assignedToEmployee,
        eventType: TaskEventType.TASK_CREATED,
        newState: { status: initialStatus, deadline },
        comment: `Task created from Maintenance work order: ${request.issue}`,
        timestamp: new Date(),
      });
    } catch (e) {
      // Non-blocking audit failure
    }

    return savedTask;
  }

  private isManagerOrAdmin(role?: string): boolean {
    if (!role) return false;
    return ADMIN_ROLES.includes(role.toUpperCase());
  }

  private getUserId(user: any): Types.ObjectId {
    const rawId = user?._id || user?.id || user?.sub || user?.userId;
    if (!rawId) throw new BadRequestException('User context missing from authentication');
    return new Types.ObjectId(rawId.toString());
  }

  // CREATE REQUEST — open to any authenticated employee, no permission
  // gate. Branch/reportedBy/reportedDate are derived server-side from the
  // requester's own employee record, never taken from the client.
  async createRequest(dto: CreateMaintenanceRequestDto, user: any) {
    const userId = this.getUserId(user);
    const employee = await this.employeeModel.findById(userId).select('branches name');
    if (!employee) {
      throw new BadRequestException('Employee profile not found for the current user');
    }

    const request = new this.requestModel({
      branch: employee.branches?.[0] || 'All Branches',
      category: dto.category,
      issue: dto.issue.trim(),
      description: dto.description?.trim(),
      priority: dto.priority,
      status: MaintenanceStatus.OPEN,
      reportedBy: userId,
      reportedDate: new Date(),
      beforePhotos: dto.photos || [],
      createdBy: userId,
    });

    // About a gym asset: link it, and put the problem on the asset's repair
    // log (Gym Assets › Maintenance) as a pending record, unless the asset
    // already has an open one, which is then linked instead.
    let createdRepair: any = null;
    if (dto.gymAsset) {
      const asset = await this.gymCore.activeAsset(dto.gymAsset);
      const already = await this.requestModel
        .findOne({ gymAsset: asset._id, status: { $nin: CLOSED_STATUSES } })
        .select('issue status')
        .lean();
      if (already) {
        throw new BadRequestException(`${asset.assetCode} is already reported ("${already.issue}", ${String(already.status).replace(/_/g, ' ').toLowerCase()}). Follow that request instead.`);
      }
      const names = await this.gymCore.namesOf([String(asset.location)], [String(asset.place)]);
      request.gymAsset = asset._id;
      request.assetCode = asset.assetCode;
      request.assetName = asset.name;
      request.assetLocation = [names.location.get(String(asset.location)), names.place.get(String(asset.place))].filter(Boolean).join(' › ');

      const open = await this.gymOps.openRecord(asset._id);
      if (open) {
        request.assetMaintenance = open._id;
        request.assetMaintenanceId = open.maintenanceId;
        request.assetMaintenanceOwned = false;
      } else {
        createdRepair = await this.gymOps.createMaintenance(
          {
            asset: String(asset._id),
            problem: [dto.issue.trim(), dto.description?.trim()].filter(Boolean).join(' — ').slice(0, 1000),
            maintenanceType: 'repair',
            maintenanceDate: new Date().toISOString().slice(0, 10),
            status: 'pending',
            remarks: `Reported by ${employee.name} through a maintenance request.`,
            requestId: `mreq-${request._id}`,
          } as any,
          { id: String(userId), name: employee.name },
        );
        request.assetMaintenance = createdRepair._id;
        request.assetMaintenanceId = createdRepair.maintenanceId;
        request.assetMaintenanceOwned = true;
      }
    }

    try {
      const saved = await request.save();
      return this.findById(saved._id.toString(), user);
    } catch (e) {
      // Don't leave a repair record behind for a request that wasn't saved.
      if (createdRepair) await this.syncRepair(request, { status: 'cancelled', remarks: 'Maintenance request could not be saved' }, user, true);
      throw e;
    }
  }

  // ---------------------------------------------------------------- assets
  /**
   * Gym assets to report a problem about: any signed-in employee can search
   * them (code, name, serial, brand) or scan a sticker. Only what is needed to
   * pick one is returned (no prices), with any open request / repair on it.
   */
  async listAssets(query: any) {
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 30));
    const filter: any = { status: 'active' };
    const q = String(query.search || '').trim();
    if (q) {
      const re = { $regex: escapeRegex(q), $options: 'i' };
      filter.$or = [{ assetCode: re }, { name: re }, { serialNumber: re }, { brand: re }, { modelNumber: re }];
    }
    if (query.location && Types.ObjectId.isValid(query.location)) filter.location = new Types.ObjectId(query.location);
    if (query.condition && query.condition !== 'all') filter.condition = query.condition;
    const [assets, total] = await Promise.all([
      this.assetQuery(filter).sort({ assetCode: 1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.gymCore.assetModel.countDocuments(filter),
    ]);
    return { assets: await this.withOpenWork(assets), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  /** One asset by sticker: asset code, serial number, or the QR link (…/gym-assets/<id>). */
  async lookupAsset(raw: string) {
    let code = String(raw || '').trim();
    const fromUrl = code.match(/gym-assets\/([a-f0-9]{24})/i);
    if (fromUrl) code = fromUrl[1];
    if (!code) throw new BadRequestException('Scan or type an asset code');
    const exact = { $regex: `^${escapeRegex(code)}$`, $options: 'i' };
    const or: any[] = [{ assetCode: exact }, { serialNumber: exact }];
    if (Types.ObjectId.isValid(code) && code.length === 24) or.unshift({ _id: new Types.ObjectId(code) });
    const found: any[] = await this.assetQuery({ $or: or }).limit(2).lean();
    if (!found.length) throw new NotFoundException(`No asset found for "${code}"`);
    const best = found.find((a) => String(a._id) === code || a.assetCode.toLowerCase() === code.toLowerCase()) || found[0];
    if (best.status !== 'active') throw new BadRequestException(`${best.assetCode} is disposed and can't take maintenance`);
    const [withWork] = await this.withOpenWork([best]);
    return withWork;
  }

  private assetQuery(filter: any) {
    return this.gymCore.assetModel
      .find(filter)
      .select('assetCode name brand modelNumber serialNumber category location place condition status images')
      .slice('images', 1)
      .populate('category', 'name')
      .populate('location', 'name')
      .populate('place', 'name');
  }

  private async withOpenWork(assets: any[]) {
    const ids = assets.map((a) => a._id);
    const [repairs, requests] = await Promise.all([
      this.gymOps.openRecordsFor(ids),
      this.requestModel.find({ gymAsset: { $in: ids }, status: { $nin: CLOSED_STATUSES } }).select('gymAsset issue status priority createdAt').sort({ createdAt: -1 }).lean(),
    ]);
    const reqBy = new Map<string, any>();
    for (const r of requests) if (!reqBy.has(String(r.gymAsset))) reqBy.set(String(r.gymAsset), { _id: r._id, issue: r.issue, status: r.status, priority: r.priority });
    return assets.map((a) => ({
      _id: a._id,
      assetCode: a.assetCode,
      name: a.name,
      brand: a.brand || '',
      modelNumber: a.modelNumber || '',
      serialNumber: a.serialNumber || '',
      category: a.category?.name || '',
      location: a.location ? { _id: a.location._id, name: a.location.name } : null,
      place: a.place ? { _id: a.place._id, name: a.place.name } : null,
      condition: a.condition,
      image: a.images?.[0]?.url || '',
      openRepair: repairs.get(String(a._id)) || null,
      openRequest: reqBy.get(String(a._id)) || null,
    }));
  }

  /**
   * Carries the request's outcome over to the asset repair record it opened.
   * Never blocks the request itself: a repair record already moved on by
   * hand (e.g. completed on the Gym Assets page) is just left as it is.
   */
  private async syncRepair(request: any, change: Partial<UpdateMaintenanceDto>, user: any, force = false) {
    if (!request?.assetMaintenance || (!request.assetMaintenanceOwned && !force)) return;
    try {
      const userId = this.getUserId(user);
      const emp = await this.employeeModel.findById(userId).select('name').lean();
      await this.gymOps.updateMaintenance(String(request.assetMaintenance), change as UpdateMaintenanceDto, { id: String(userId), name: emp?.name || '' });
    } catch (e) {
      this.logger.warn(`Repair record ${request.assetMaintenanceId} not updated (${change.status}): ${(e as Error).message}`);
    }
  }

  async findMyRequests(query: any, user: any) {
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const filter: any = { reportedBy: this.getUserId(user) };
    if (query.status && query.status !== 'all') {
      filter.status = query.status.toUpperCase();
    }

    const [requests, total] = await Promise.all([
      this.requestModel
        .find(filter)
        .populate('assignedToEmployee', 'name employeeId photo')
        .populate('assignedToVendor', 'name category')
        .populate('linkedTask', 'title status progress priority deadline')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.requestModel.countDocuments(filter),
    ]);

    return {
      requests,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
    };
  }

  async findAll(query: any, user: any) {
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const filter: any = {};

    if (query.search?.trim()) {
      filter.$or = [
        { issue: { $regex: query.search.trim(), $options: 'i' } },
        { description: { $regex: query.search.trim(), $options: 'i' } },
      ];
    }
    if (query.branch && query.branch !== 'all') filter.branch = query.branch;
    if (query.category && query.category !== 'all') filter.category = query.category;
    if (query.priority && query.priority !== 'all') filter.priority = query.priority.toUpperCase();
    if (query.status && query.status !== 'all') filter.status = query.status.toUpperCase();
    if (query.reportedBy && query.reportedBy !== 'all') filter.reportedBy = query.reportedBy;
    if (query.assignedToEmployee) filter.assignedToEmployee = query.assignedToEmployee;
    if (query.assignedToVendor) filter.assignedToVendor = query.assignedToVendor;

    if (query.startDate || query.endDate) {
      filter.reportedDate = {};
      if (query.startDate) filter.reportedDate.$gte = new Date(query.startDate);
      if (query.endDate) filter.reportedDate.$lte = new Date(query.endDate);
    }

    if (query.isOverdue === 'true' || query.isOverdue === true) {
      filter.deadline = { $lt: new Date() };
      filter.status = { $nin: [MaintenanceStatus.COMPLETED, MaintenanceStatus.REJECTED, MaintenanceStatus.CANCELLED] };
    }

    const [requests, total] = await Promise.all([
      this.requestModel
        .find(filter)
        .populate('reportedBy', 'name employeeId photo branch department')
        .populate('assignedToEmployee', 'name employeeId photo')
        .populate('assignedToVendor', 'name category')
        .populate('linkedTask', 'title status progress priority deadline')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.requestModel.countDocuments(filter),
    ]);

    const now = new Date();
    const enriched = requests.map((r) => ({
      ...r,
      isOverdue:
        !!r.deadline &&
        new Date(r.deadline) < now &&
        ![MaintenanceStatus.COMPLETED, MaintenanceStatus.REJECTED, MaintenanceStatus.CANCELLED].includes(r.status as MaintenanceStatus),
    }));

    return {
      requests: enriched,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
    };
  }

  async findById(id: string, user?: any) {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid maintenance request ID format');
    }

    const request = await this.requestModel
      .findById(id)
      .populate('reportedBy', 'name employeeId photo branch department email mobileNumber')
      .populate('assignedToEmployee', 'name employeeId photo mobileNumber')
      .populate('assignedToVendor', 'name category contactPerson1')
      .populate('createdBy', 'name employeeId')
      .populate('updatedBy', 'name employeeId')
      .populate('linkedTask', 'title status progress priority deadline')
      .lean();

    if (!request) {
      throw new NotFoundException('Maintenance request not found');
    }

    const isManager = this.isManagerOrAdmin(user?.role);
    if (!isManager && user) {
      const userId = this.getUserId(user).toString();
      const reportedById = (request.reportedBy as any)?._id?.toString();
      if (reportedById !== userId) {
        throw new ForbiddenException('You are not authorized to view this maintenance request');
      }
    }

    const workUpdates = await this.workUpdateModel
      .find({ maintenanceRequest: id })
      .populate('updatedBy', 'name employeeId photo')
      .sort({ createdAt: -1 })
      .lean();

    const now = new Date();
    const isOverdue =
      !!request.deadline &&
      new Date(request.deadline) < now &&
      ![MaintenanceStatus.COMPLETED, MaintenanceStatus.REJECTED, MaintenanceStatus.CANCELLED].includes(request.status);

    return { ...request, isOverdue, workUpdates };
  }

  // ASSIGN / REVIEW — organizational-authority action: gated by the
  // controller's configurable "maintenance" permission AND this hardcoded
  // management-tier baseline, for the same reason approveTask/rejectTask
  // needed both in the Task module (see task.service.ts).
  async assignRequest(id: string, dto: AssignMaintenanceDto, user: any) {
    if (!this.isManagerOrAdmin(user?.role)) {
      throw new ForbiddenException('Only management and administrative roles can assign maintenance requests');
    }

    const request = await this.requestModel.findById(id);
    if (!request) throw new NotFoundException('Maintenance request not found');

    const actorId = this.getUserId(user);

    if (dto.assignedToType === MaintenanceAssigneeType.EMPLOYEE) {
      const emp = await this.employeeModel.findById(dto.assignedToEmployee).select('_id');
      if (!emp) throw new BadRequestException('Selected employee not found');
      request.assignedToEmployee = emp._id as any;
      request.assignedToVendor = undefined;
    } else {
      const vendor = await this.vendorModel.findById(dto.assignedToVendor).select('_id');
      if (!vendor) throw new BadRequestException('Selected vendor not found');
      request.assignedToVendor = vendor._id as any;
      request.assignedToEmployee = undefined;
    }
    request.assignedToType = dto.assignedToType;

    if (dto.estimatedCost !== undefined) request.estimatedCost = dto.estimatedCost;
    if (dto.deadline) request.deadline = new Date(dto.deadline);

    request.status = MaintenanceStatus.ASSIGNED;
    request.updatedBy = actorId as any;

    // The asset is now being worked on: start its repair record.
    if (request.assetMaintenanceOwned) {
      const who =
        dto.assignedToType === MaintenanceAssigneeType.EMPLOYEE
          ? { technician: (await this.employeeModel.findById(dto.assignedToEmployee).select('name').lean())?.name || '' }
          : { serviceProvider: (await this.vendorModel.findById(dto.assignedToVendor).select('name').lean())?.name || '' };
      await this.syncRepair(request, { status: 'in_progress', ...who }, user);
    }

    if (dto.assignedToType === MaintenanceAssigneeType.EMPLOYEE) {
      await this.syncTaskForMaintenance(request, actorId);
    } else if (request.linkedTask) {
      // Reassigned to vendor: cancel the linked task
      try {
        await this.taskModel.findByIdAndUpdate(request.linkedTask, {
          status: TaskStatus.CANCELLED,
          cancellationReason: 'Reassigned to external vendor',
          cancelledAt: new Date(),
        });
        await this.assigneeModel.updateMany(
          { task: request.linkedTask },
          { status: TaskStatus.CANCELLED, lastUpdateAt: new Date() },
        );
      } catch (e) {}
    }

    await request.save();

    return this.findById(id, user);
  }

  // WORK UPDATE — same dual gate as assignRequest.
  async addWorkUpdate(id: string, dto: AddWorkUpdateDto, user: any) {
    if (!this.isManagerOrAdmin(user?.role)) {
      throw new ForbiddenException('Only management and administrative roles can post work updates');
    }

    const request = await this.requestModel.findById(id);
    if (!request) throw new NotFoundException('Maintenance request not found');

    const userId = this.getUserId(user);

    await this.workUpdateModel.create({
      maintenanceRequest: id,
      update: dto.update.trim(),
      updatedBy: userId,
      photos: dto.photos || [],
    });

    request.latestWorkUpdate = dto.update.trim();
    if (dto.photos && dto.photos.length > 0) {
      request.beforePhotos = [...(request.beforePhotos || []), ...dto.photos];
    }
    if (request.status === MaintenanceStatus.ASSIGNED || request.status === MaintenanceStatus.UNDER_REVIEW) {
      request.status = MaintenanceStatus.IN_PROGRESS;
    }
    request.updatedBy = userId as any;
    await request.save();

    // Sync to linked task if present
    if (request.linkedTask) {
      try {
        const linkedTask = await this.taskModel.findById(request.linkedTask);
        if (linkedTask && linkedTask.status === TaskStatus.PENDING) {
          linkedTask.status = TaskStatus.IN_PROGRESS;
          await linkedTask.save();
          await this.assigneeModel.updateMany(
            { task: request.linkedTask, status: TaskStatus.PENDING },
            { status: TaskStatus.IN_PROGRESS, startedAt: new Date(), lastUpdateAt: new Date() },
          );
        }
      } catch (e) {}
    }

    return this.findById(id, user);
  }

  // COMPLETE — same dual gate.
  async completeRequest(id: string, dto: CompleteMaintenanceDto, user: any) {
    if (!this.isManagerOrAdmin(user?.role)) {
      throw new ForbiddenException('Only management and administrative roles can complete maintenance requests');
    }

    const request = await this.requestModel.findById(id);
    if (!request) throw new NotFoundException('Maintenance request not found');

    if (!dto.afterPhotos || dto.afterPhotos.length === 0) {
      throw new BadRequestException('At least one after photo is required to complete maintenance work');
    }

    const userId = this.getUserId(user);

    if (dto.update || (dto.afterPhotos && dto.afterPhotos.length > 0)) {
      await this.workUpdateModel.create({
        maintenanceRequest: id,
        update: dto.update?.trim() || 'Maintenance work completed',
        updatedBy: userId,
        photos: dto.afterPhotos || [],
      });
      if (dto.update) request.latestWorkUpdate = dto.update.trim();
    }

    if (dto.afterPhotos && dto.afterPhotos.length > 0) {
      request.afterPhotos = [...(request.afterPhotos || []), ...dto.afterPhotos];
    }
    if (dto.actualCost !== undefined) request.actualCost = dto.actualCost;

    request.status = MaintenanceStatus.COMPLETED;
    request.completedDate = new Date();
    request.updatedBy = userId as any;
    await request.save();

    await this.syncRepair(
      request,
      {
        status: 'completed',
        completionDate: new Date().toISOString().slice(0, 10),
        ...(dto.actualCost !== undefined ? { cost: dto.actualCost } : {}),
        ...(dto.update?.trim() ? { remarks: dto.update.trim().slice(0, 1000) } : {}),
      },
      user,
    );

    // Sync to linked task: mark completed
    if (request.linkedTask) {
      try {
        const linkedTask = await this.taskModel.findById(request.linkedTask);
        if (linkedTask && linkedTask.status !== TaskStatus.COMPLETED) {
          linkedTask.status = TaskStatus.COMPLETED;
          linkedTask.completedAt = new Date();
          linkedTask.progress = 100;
          await linkedTask.save();

          await this.assigneeModel.updateMany(
            { task: request.linkedTask },
            {
              status: TaskStatus.COMPLETED,
              progress: 100,
              completedAt: new Date(),
              lastUpdateAt: new Date(),
            },
          );

          await this.auditLogModel.create({
            task: linkedTask._id,
            actor: userId,
            eventType: TaskEventType.TASK_COMPLETED,
            newState: { status: TaskStatus.COMPLETED },
            comment: dto.update?.trim() || 'Maintenance work completed and verified',
            timestamp: new Date(),
          });
        }
      } catch (e) {}
    }

    return this.findById(id, user);
  }

  // REJECT — same dual gate.
  async rejectRequest(id: string, dto: RejectMaintenanceDto, user: any) {
    if (!this.isManagerOrAdmin(user?.role)) {
      throw new ForbiddenException('Only management and administrative roles can reject maintenance requests');
    }

    const request = await this.requestModel.findById(id);
    if (!request) throw new NotFoundException('Maintenance request not found');

    request.status = MaintenanceStatus.REJECTED;
    request.rejectionReason = dto.reason.trim();
    request.updatedBy = this.getUserId(user) as any;
    await request.save();

    await this.syncRepair(request, { status: 'cancelled', remarks: `Request rejected: ${dto.reason.trim()}`.slice(0, 1000) }, user);

    if (request.linkedTask) {
      try {
        await this.taskModel.findByIdAndUpdate(request.linkedTask, {
          status: TaskStatus.REJECTED,
        });
        await this.assigneeModel.updateMany(
          { task: request.linkedTask },
          { status: TaskStatus.REJECTED, rejectionReason: dto.reason.trim(), lastUpdateAt: new Date() },
        );
      } catch (e) {}
    }

    return this.findById(id, user);
  }

  // CANCEL — same dual gate.
  async cancelRequest(id: string, dto: CancelMaintenanceDto, user: any) {
    if (!this.isManagerOrAdmin(user?.role)) {
      throw new ForbiddenException('Only management and administrative roles can cancel maintenance requests');
    }

    const request = await this.requestModel.findById(id);
    if (!request) throw new NotFoundException('Maintenance request not found');

    request.status = MaintenanceStatus.CANCELLED;
    request.cancellationReason = dto.reason.trim();
    request.updatedBy = this.getUserId(user) as any;
    await request.save();

    await this.syncRepair(request, { status: 'cancelled', remarks: `Request cancelled: ${dto.reason.trim()}`.slice(0, 1000) }, user);

    if (request.linkedTask) {
      try {
        await this.taskModel.findByIdAndUpdate(request.linkedTask, {
          status: TaskStatus.CANCELLED,
          cancellationReason: dto.reason.trim(),
          cancelledAt: new Date(),
        });
        await this.assigneeModel.updateMany(
          { task: request.linkedTask },
          { status: TaskStatus.CANCELLED, lastUpdateAt: new Date() },
        );
      } catch (e) {}
    }

    return this.findById(id, user);
  }

  // MARK UNDER REVIEW — lightweight management action moving OPEN -> UNDER_REVIEW.
  async markUnderReview(id: string, user: any) {
    if (!this.isManagerOrAdmin(user?.role)) {
      throw new ForbiddenException('Only management and administrative roles can review maintenance requests');
    }
    const request = await this.requestModel.findById(id);
    if (!request) throw new NotFoundException('Maintenance request not found');
    if (request.status === MaintenanceStatus.OPEN) {
      request.status = MaintenanceStatus.UNDER_REVIEW;
      request.updatedBy = this.getUserId(user) as any;
      await request.save();
    }
    return this.findById(id, user);
  }

  // DASHBOARD STATS — role-aware.
  async getDashboardStats(user: any) {
    const isManager = this.isManagerOrAdmin(user?.role);
    const now = new Date();
    const openStatuses = [MaintenanceStatus.OPEN, MaintenanceStatus.UNDER_REVIEW, MaintenanceStatus.ASSIGNED, MaintenanceStatus.IN_PROGRESS];

    if (!isManager) {
      const userId = this.getUserId(user);
      const filter = { reportedBy: userId };
      const [total, open, inProgress, completed, recent] = await Promise.all([
        this.requestModel.countDocuments(filter),
        this.requestModel.countDocuments({ ...filter, status: { $in: [MaintenanceStatus.OPEN, MaintenanceStatus.UNDER_REVIEW, MaintenanceStatus.ASSIGNED] } }),
        this.requestModel.countDocuments({ ...filter, status: MaintenanceStatus.IN_PROGRESS }),
        this.requestModel.countDocuments({ ...filter, status: MaintenanceStatus.COMPLETED }),
        this.requestModel.find(filter).select('issue category status createdAt').sort({ createdAt: -1 }).limit(5).lean(),
      ]);
      return { isManager: false, overview: { total, open, inProgress, completed }, recent };
    }

    const [total, open, underReview, assigned, inProgress, completed, overdue, costAgg] = await Promise.all([
      this.requestModel.countDocuments(),
      this.requestModel.countDocuments({ status: MaintenanceStatus.OPEN }),
      this.requestModel.countDocuments({ status: MaintenanceStatus.UNDER_REVIEW }),
      this.requestModel.countDocuments({ status: MaintenanceStatus.ASSIGNED }),
      this.requestModel.countDocuments({ status: MaintenanceStatus.IN_PROGRESS }),
      this.requestModel.countDocuments({ status: MaintenanceStatus.COMPLETED }),
      this.requestModel.countDocuments({ deadline: { $lt: now }, status: { $in: openStatuses } }),
      this.requestModel.aggregate([
        { $group: { _id: null, estimatedCost: { $sum: { $ifNull: ['$estimatedCost', 0] } }, actualCost: { $sum: { $ifNull: ['$actualCost', 0] } } } },
      ]),
    ]);

    return {
      isManager: true,
      overview: { total, open, underReview, assigned, inProgress, completed, overdue },
      cost: {
        estimatedCost: costAgg[0]?.estimatedCost || 0,
        actualCost: costAgg[0]?.actualCost || 0,
      },
    };
  }

  // REPORTS — mirrors task.service.ts#getReports's aggregate-pipeline idiom.
  async getReports(type: string, query: any) {
    const now = new Date();
    const dateFilter: any = {};
    if (query.startDate || query.endDate) {
      dateFilter.reportedDate = {};
      if (query.startDate) dateFilter.reportedDate.$gte = new Date(query.startDate);
      if (query.endDate) dateFilter.reportedDate.$lte = new Date(query.endDate);
    }

    const completedCond = { $eq: ['$status', MaintenanceStatus.COMPLETED] };
    const pendingCond = { $in: ['$status', [MaintenanceStatus.OPEN, MaintenanceStatus.UNDER_REVIEW, MaintenanceStatus.ASSIGNED]] };
    const overdueCond = {
      $and: [
        { $ne: ['$status', MaintenanceStatus.COMPLETED] },
        { $ne: ['$status', MaintenanceStatus.REJECTED] },
        { $ne: ['$status', MaintenanceStatus.CANCELLED] },
        { $ne: ['$deadline', null] },
        { $lt: ['$deadline', now] },
      ],
    };

    if (type === 'summary') {
      const [counts, costAgg] = await Promise.all([
        this.requestModel.aggregate([
          { $match: dateFilter },
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              completed: { $sum: { $cond: [completedCond, 1, 0] } },
              pending: { $sum: { $cond: [pendingCond, 1, 0] } },
              inProgress: { $sum: { $cond: [{ $eq: ['$status', MaintenanceStatus.IN_PROGRESS] }, 1, 0] } },
              overdue: { $sum: { $cond: [overdueCond, 1, 0] } },
              rejected: { $sum: { $cond: [{ $eq: ['$status', MaintenanceStatus.REJECTED] }, 1, 0] } },
              cancelled: { $sum: { $cond: [{ $eq: ['$status', MaintenanceStatus.CANCELLED] }, 1, 0] } },
            },
          },
        ]),
        this.requestModel.aggregate([
          { $match: dateFilter },
          { $group: { _id: null, estimatedCost: { $sum: { $ifNull: ['$estimatedCost', 0] } }, actualCost: { $sum: { $ifNull: ['$actualCost', 0] } } } },
        ]),
      ]);
      const c = counts[0] || { total: 0, completed: 0, pending: 0, inProgress: 0, overdue: 0, rejected: 0, cancelled: 0 };
      const cost = costAgg[0] || { estimatedCost: 0, actualCost: 0 };
      return { ...c, estimatedCost: cost.estimatedCost, actualCost: cost.actualCost, costVariance: cost.actualCost - cost.estimatedCost };
    }

    if (type === 'branch-wise') {
      return this.requestModel.aggregate([
        { $match: dateFilter },
        {
          $group: {
            _id: '$branch',
            total: { $sum: 1 },
            completed: { $sum: { $cond: [completedCond, 1, 0] } },
            pending: { $sum: { $cond: [pendingCond, 1, 0] } },
            overdue: { $sum: { $cond: [overdueCond, 1, 0] } },
            estimatedCost: { $sum: { $ifNull: ['$estimatedCost', 0] } },
            actualCost: { $sum: { $ifNull: ['$actualCost', 0] } },
          },
        },
        { $project: { _id: 0, branch: { $ifNull: ['$_id', 'Unassigned'] }, total: 1, completed: 1, pending: 1, overdue: 1, estimatedCost: 1, actualCost: 1 } },
        { $sort: { total: -1 } },
      ]);
    }

    if (type === 'category-wise') {
      return this.requestModel.aggregate([
        { $match: dateFilter },
        {
          $group: {
            _id: '$category',
            total: { $sum: 1 },
            completed: { $sum: { $cond: [completedCond, 1, 0] } },
            pending: { $sum: { $cond: [pendingCond, 1, 0] } },
            estimatedCost: { $sum: { $ifNull: ['$estimatedCost', 0] } },
            actualCost: { $sum: { $ifNull: ['$actualCost', 0] } },
          },
        },
        { $project: { _id: 0, category: '$_id', total: 1, completed: 1, pending: 1, estimatedCost: 1, actualCost: 1 } },
        { $sort: { total: -1 } },
      ]);
    }

    if (type === 'employee-wise') {
      const breakdown = await this.requestModel.aggregate([
        { $match: dateFilter },
        {
          $lookup: { from: 'employees', localField: 'reportedBy', foreignField: '_id', as: 'empInfo' },
        },
        { $unwind: '$empInfo' },
        {
          $group: {
            _id: '$empInfo._id',
            name: { $first: '$empInfo.name' },
            employeeId: { $first: '$empInfo.employeeId' },
            branch: { $first: '$empInfo.branch' },
            total: { $sum: 1 },
            completed: { $sum: { $cond: [completedCond, 1, 0] } },
            pending: { $sum: { $cond: [pendingCond, 1, 0] } },
            inProgress: { $sum: { $cond: [{ $eq: ['$status', MaintenanceStatus.IN_PROGRESS] }, 1, 0] } },
            overdue: { $sum: { $cond: [overdueCond, 1, 0] } },
          },
        },
        { $sort: { total: -1 } },
        { $limit: 200 },
      ]);
      return breakdown.map((b) => ({ ...b, employeeId: b.employeeId || 'N/A', branch: b.branch || 'N/A' }));
    }

    if (type === 'completion') {
      const counts = await this.requestModel.aggregate([
        { $match: dateFilter },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            completed: { $sum: { $cond: [completedCond, 1, 0] } },
            pending: { $sum: { $cond: [pendingCond, 1, 0] } },
            inProgress: { $sum: { $cond: [{ $eq: ['$status', MaintenanceStatus.IN_PROGRESS] }, 1, 0] } },
            overdue: { $sum: { $cond: [overdueCond, 1, 0] } },
          },
        },
      ]);
      const c = counts[0] || { total: 0, completed: 0, pending: 0, inProgress: 0, overdue: 0 };
      return { ...c, completionRate: c.total > 0 ? Math.round((c.completed / c.total) * 10000) / 100 : 0 };
    }

    if (type === 'overdue') {
      const requests = await this.requestModel
        .find({
          deadline: { $lt: now, $ne: null },
          status: { $in: [MaintenanceStatus.OPEN, MaintenanceStatus.UNDER_REVIEW, MaintenanceStatus.ASSIGNED, MaintenanceStatus.IN_PROGRESS] },
        })
        .populate('reportedBy', 'name employeeId')
        .populate('assignedToEmployee', 'name employeeId')
        .populate('assignedToVendor', 'name')
        .sort({ deadline: 1 })
        .lean();

      return requests.map((r) => ({
        ...r,
        daysOverdue: Math.max(0, Math.ceil((now.getTime() - new Date(r.deadline as Date).getTime()) / (1000 * 60 * 60 * 24))),
      }));
    }

    if (type === 'cost') {
      const [byBranch, byCategory, byMonth] = await Promise.all([
        this.requestModel.aggregate([
          { $match: dateFilter },
          { $group: { _id: '$branch', estimatedCost: { $sum: { $ifNull: ['$estimatedCost', 0] } }, actualCost: { $sum: { $ifNull: ['$actualCost', 0] } } } },
          { $project: { _id: 0, branch: { $ifNull: ['$_id', 'Unassigned'] }, estimatedCost: 1, actualCost: 1 } },
          { $sort: { actualCost: -1 } },
        ]),
        this.requestModel.aggregate([
          { $match: dateFilter },
          { $group: { _id: '$category', estimatedCost: { $sum: { $ifNull: ['$estimatedCost', 0] } }, actualCost: { $sum: { $ifNull: ['$actualCost', 0] } } } },
          { $project: { _id: 0, category: '$_id', estimatedCost: 1, actualCost: 1 } },
          { $sort: { actualCost: -1 } },
        ]),
        this.requestModel.aggregate([
          { $match: dateFilter },
          {
            $group: {
              _id: { year: { $year: '$reportedDate' }, month: { $month: '$reportedDate' } },
              estimatedCost: { $sum: { $ifNull: ['$estimatedCost', 0] } },
              actualCost: { $sum: { $ifNull: ['$actualCost', 0] } },
            },
          },
          { $project: { _id: 0, year: '$_id.year', month: '$_id.month', estimatedCost: 1, actualCost: 1 } },
          { $sort: { year: 1, month: 1 } },
        ]),
      ]);
      return { byBranch, byCategory, byMonth };
    }

    if (type === 'vendor-wise') {
      const [byVendor, byEmployee] = await Promise.all([
        this.requestModel.aggregate([
          { $match: { ...dateFilter, assignedToVendor: { $ne: null } } },
          {
            $lookup: { from: 'vendors', localField: 'assignedToVendor', foreignField: '_id', as: 'vendorInfo' },
          },
          { $unwind: '$vendorInfo' },
          {
            $group: {
              _id: '$vendorInfo._id',
              name: { $first: '$vendorInfo.name' },
              total: { $sum: 1 },
              completed: { $sum: { $cond: [completedCond, 1, 0] } },
              pending: { $sum: { $cond: [pendingCond, 1, 0] } },
              overdue: { $sum: { $cond: [overdueCond, 1, 0] } },
              totalCost: { $sum: { $ifNull: ['$actualCost', 0] } },
            },
          },
          { $sort: { total: -1 } },
        ]),
        this.requestModel.aggregate([
          { $match: { ...dateFilter, assignedToEmployee: { $ne: null } } },
          {
            $lookup: { from: 'employees', localField: 'assignedToEmployee', foreignField: '_id', as: 'empInfo' },
          },
          { $unwind: '$empInfo' },
          {
            $group: {
              _id: '$empInfo._id',
              name: { $first: '$empInfo.name' },
              total: { $sum: 1 },
              completed: { $sum: { $cond: [completedCond, 1, 0] } },
              pending: { $sum: { $cond: [pendingCond, 1, 0] } },
              overdue: { $sum: { $cond: [overdueCond, 1, 0] } },
              totalCost: { $sum: { $ifNull: ['$actualCost', 0] } },
            },
          },
          { $sort: { total: -1 } },
        ]),
      ]);
      return { byVendor, byEmployee };
    }

    throw new BadRequestException(`Unknown report type: ${type}`);
  }
}
