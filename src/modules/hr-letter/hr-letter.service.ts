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
import { randomBytes } from 'crypto';
import { CERTIFICATE_TYPES, HrLetterTemplate, HrLetterTemplateDocument } from './schemas/hr-letter-template.schema';
import { EmployeeHrLetter, EmployeeHrLetterDocument } from './schemas/employee-hr-letter.schema';
import { HrLetterAuditLog, HrLetterAuditLogDocument } from './schemas/hr-letter-audit-log.schema';
import { HrLetterCounter, HrLetterCounterDocument } from './schemas/hr-letter-counter.schema';
import { HrLetterLibrary, HrLetterLibraryDocument } from './schemas/hr-letter-library.schema';
import { EmployeeCertificate, EmployeeCertificateDocument } from './schemas/employee-certificate.schema';
import { IssueCertificatesDto } from './dto/employee-certificate.dto';
import { UpdateLetterLibraryDto } from './dto/letter-library.dto';
import { Employee, EmployeeDocument } from '../user/schemas/employee.schema';
import { Setting, SettingDocument } from '../setting/schemas/setting.schema';
import { Branch, BranchDocument } from '../branch/schemas/branch.schema';
import { Actor, HrAccessService } from '../hr-config/hr-access.service';
import { DEFAULT_HR_LETTER_TEMPLATES, extraSectionsFor, toBanglaNumber } from './default-templates.data';
import { CreateLetterDto, LetterSignatoriesDto, PreviewLetterDto, UpdateDraftDto } from './dto/create-letter.dto';
import { ReissueLetterDto } from './dto/reissue-letter.dto';
import { QueryLetterDto } from './dto/query-letter.dto';
import { UpdateTemplateDto } from './dto/update-template.dto';
import { fieldTypeOf, fillPlaceholders, formatBanglaDate, formatFieldValue } from './letter-format.helper';
import { escapeRegex } from '../../common/helpers/sanitize.helper';
import { Task, TaskDocument, TaskPriority, TaskStatus, InstructionSource } from '../task/schemas/task.schema';
import { TaskService } from '../task/task.service';
import { PushService } from '../push/push.service';
import { addDays, todayStr } from '../../common/helpers/hr-date.helper';
import { toLatinDigits } from './letter-format.helper';

type ReqMeta = { ip?: string; userAgent?: string };
type Who = { id: any; name: string; role: string };

// Letters that are the current, official version (not drafts, not voided,
// not superseded by a reissue).
const ISSUED_STATUSES = ['generated', 'issued'];

// Light projection for lists — the full snapshot (clauses, signatories)
// is only loaded when a single letter is opened.
const LIST_FIELDS = {
  employeeId: 1,
  employeeCode: 1,
  employeeName: 1,
  employeePhoto: 1,
  letterType: 1,
  letterNumber: 1,
  letterDate: 1,
  effectiveDate: 1,
  branch: 1,
  department: 1,
  designation: 1,
  status: 1,
  version: 1,
  fileName: 1,
  inputData: 1,
  remarks: 1,
  reissueReason: 1,
  cancelReason: 1,
  generatedBy: 1,
  generatedAt: 1,
  issuedAt: 1,
  cancelledAt: 1,
  createdAt: 1,
  updatedAt: 1,
  signedCopy: 1,
  source: 1,
  'contentSnapshot.letterMeta': 1,
};

// Employee self-service ("My Letters"): only official letters addressed to
// the signed-in employee — never drafts, superseded versions, internal
// notes, raw form input or who prepared them.
const MY_STATUSES = ['generated', 'issued', 'cancelled'];
const MY_LIST_FIELDS = {
  letterType: 1,
  letterNumber: 1,
  letterDate: 1,
  effectiveDate: 1,
  status: 1,
  version: 1,
  fileName: 1,
  branch: 1,
  designation: 1,
  issuedAt: 1,
  cancelledAt: 1,
  createdAt: 1,
  'signedCopy.url': 1,
  'signedCopy.fileName': 1,
  'signedCopy.uploadedAt': 1,
  'contentSnapshot.letterMeta': 1,
};
const MY_HIDDEN_FIELDS = { 'signedCopy.uploadedBy': 0, source: 0, inputData: 0, remarks: 0, generatedBy: 0, updatedBy: 0, cancelledBy: 0, cancelReason: 0, reissueReason: 0, templateId: 0, parentLetterId: 0 };

const SORTABLE = new Set(['createdAt', 'letterDate', 'employeeName', 'letterNumber', 'letterType', 'status']);

const FALLBACK_SIGNATORIES = {
  issuedBy: { name: 'মোঃ ফয়জুর রহমান মানিক', designation: 'Manager: Admin & HR', title: 'Senior Trainer' },
  approvedBy: {
    name: 'কর্নেল মোঃ বনী ইয়ামীন (অবঃ)',
    designation: 'পরিচালক',
    company: 'মাল্টি জিম প্রিমিয়াম ও মাল্টি জিম',
    onBehalfOf: 'পক্ষে, ব্যবস্থাপনা পরিচালক',
  },
  copyTo: [
    'ব্যবস্থাপনা পরিচালক, মাল্টি জিম প্রিমিয়াম ও মাল্টি জিম',
    'পরিচালক, মাল্টি জিম প্রিমিয়াম ও মাল্টি জিম',
    'ম্যানেজার এডমিন',
    'ম্যানেজার একাউন্টস',
  ],
};

// Stand-in employee for the template preview screen.
const SAMPLE_EMPLOYEE: any = {
  _id: null,
  employeeId: 'EMP-0001',
  name: 'মোহাম্মদ রফিকুল ইসলাম',
  jobPosition: 'Senior Fitness Trainer',
  department: 'Gym Operations',
  branches: ['Dhanmondi'],
  joiningDate: '2024-01-01',
  mobileNumber: '+880 1711-000000',
  nidPassport: '1234567890',
};

const today = () => new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10);
const yearOf = (isoDate?: string) => Number(String(isoDate || today()).slice(0, 4)) || new Date().getFullYear();
const pick = (...vals: any[]) => vals.find((v) => v !== undefined && v !== null && String(v).trim() !== '');

const addressText = (a: any) =>
  a && typeof a === 'object' ? [a.addressLine1, a.addressLine2, a.area, a.city, a.district].filter(Boolean).join(', ') : a || '';

const BN_CLAUSE_LETTERS = ['ক', 'খ', 'গ', 'ঘ', 'ঙ', 'চ', 'ছ', 'জ', 'ঝ', 'ঞ', 'ট', 'ঠ', 'ড', 'ঢ', 'ণ', 'ত', 'থ', 'দ', 'ধ', 'ন', 'প', 'ফ', 'ব', 'ভ', 'ম'];
const CLAUSE_LABEL = /^\(([\u0980-\u09FF]{1,3})\)\s*/;

/**
 * The sections and clauses HR chose on the create form.
 * `choice` maps a section title to the indexes of its clauses to print;
 * sections not in it are left out. Without a choice, every non-optional
 * section is printed in full. When something was left out, section numbers
 * (২, ৩ …) and clause labels ((ক), (খ) …) are renumbered so there are no gaps.
 */
// Items listed in `order` first (in that order), then the rest as they were.
function applyOrder<T>(items: T[], keyOf: (x: T, i: number) => string, order: unknown): T[] {
  if (!Array.isArray(order) || !order.length) return items;
  const rank = new Map(order.map((k, i) => [String(k), i]));
  return items
    .map((x, i) => ({ x, i, r: rank.has(keyOf(x, i)) ? rank.get(keyOf(x, i))! : order.length + i }))
    .sort((a, b) => a.r - b.r)
    .map((e) => e.x);
}

/**
 * `order.sections`: section titles in the order HR dragged them to;
 * `order.clauses`: per section title, clause indexes in their new order.
 * Sections filled from a typed field keep their place (e.g. ২ for the
 * complaint details); the others are rearranged around them.
 */
function pickSections(sections: any[], choice: unknown, detailsOf: (s: any) => string, order: { sections?: unknown; clauses?: unknown } = {}) {
  const hasChoice = !!choice && typeof choice === 'object' && !Array.isArray(choice);
  const chosen = (hasChoice ? choice : {}) as Record<string, unknown>;
  const clauseOrder = (order.clauses && typeof order.clauses === 'object' ? order.clauses : {}) as Record<string, unknown>;
  const movable = applyOrder(
    sections.filter((s) => !s.detailsKey),
    (s) => s.titleBangla,
    order.sections,
  );
  let next = 0;
  const ordered = sections.map((s) => (s.detailsKey ? s : movable[next++]));
  let changed = ordered.some((s, i) => s !== sections[i]);
  const picked = ordered.flatMap((s) => {
    // A section filled from a typed field (e.g. complaint details) is not
    // in the picker: it is printed when the field has text, else left out.
    if (s.detailsKey) {
      if (detailsOf(s)) return [s];
      changed = true;
      return [];
    }
    if (!hasChoice) {
      if (!s.optional) return [s];
      changed = true;
      return [];
    }
    const sel = chosen[s.titleBangla];
    if (!Array.isArray(sel)) {
      if (!s.optional) changed = true;
      return [];
    }
    if (s.optional) changed = true;
    const all: string[] = s.clauses || [];
    const idx = new Set(sel.map(Number));
    const positions = applyOrder(
      all.map((_, i) => i),
      (i) => String(i),
      clauseOrder[s.titleBangla],
    ).filter((i) => idx.has(i));
    const clauses = positions.map((i) => all[i]);
    const same = positions.length === all.length && positions.every((v, k) => v === k);
    const relabel = !same && clauses.every((c) => CLAUSE_LABEL.test(c));
    return [{ ...s, clauses: relabel ? clauses.map((c, i) => `(${BN_CLAUSE_LETTERS[i] || i + 1}) ${c.replace(CLAUSE_LABEL, '')}`) : clauses }];
  });
  if (!changed) return picked;
  let n = 1;
  return picked.map((s) => (s.sectionNumber ? { ...s, sectionNumber: toBanglaNumber(++n) } : s));
}

const POSITIONS = ['auto', 'left', 'center', 'right'];
const text = (v: any, max = 200) => String(v ?? '').trim().slice(0, max);

// Signers from the form: trimmed, empty ones dropped, at most 12.
function cleanPeople(list: any[]) {
  return list
    .map((p) => ({
      name: text(p?.name),
      lines: (Array.isArray(p?.lines) ? p.lines : [])
        .map((l: any) => (typeof l === 'string' ? { text: text(l) } : { text: text(l?.text), ...(l?.bold ? { bold: true } : {}) }))
        .filter((l: any) => l.text)
        .slice(0, 10),
      position: POSITIONS.includes(p?.position) ? p.position : 'auto',
    }))
    .filter((p) => p.name || p.lines.length)
    .slice(0, 12);
}

// The classic two signers (issued by on the left, approved by on the right)
// as a people list.
function legacyPeople(sig: any) {
  const i = sig.issuedBy || {};
  const a = sig.approvedBy || {};
  return cleanPeople([
    { name: i.name, lines: [i.designation, i.title, a.company], position: 'left' },
    { name: a.name, lines: [a.designation, a.company, a.onBehalfOf && { text: a.onBehalfOf, bold: true }].filter(Boolean), position: 'right' },
  ]);
}

const SEPARATED_STATUSES = ['resigned', 'terminated'];
const RESIGNED_ONLY_LETTERS = new Set(['experience_certificate', 'no_dues']);
// Every award-style certificate / crest is for employees who have left.
const RESIGNED_ONLY_CERTS = new Set(['experience', 'no_dues', 'appreciation', 'crest', 'custom']);

const newId = () => randomBytes(6).toString('hex');

@Injectable()
export class HrLetterService implements OnModuleInit {
  private readonly logger = new Logger(HrLetterService.name);

  constructor(
    @InjectModel(HrLetterTemplate.name) private readonly templateModel: Model<HrLetterTemplateDocument>,
    @InjectModel(EmployeeHrLetter.name) private readonly letterModel: Model<EmployeeHrLetterDocument>,
    @InjectModel(HrLetterAuditLog.name) private readonly auditModel: Model<HrLetterAuditLogDocument>,
    @InjectModel(HrLetterCounter.name) private readonly counterModel: Model<HrLetterCounterDocument>,
    @InjectModel(HrLetterLibrary.name) private readonly libraryModel: Model<HrLetterLibraryDocument>,
    @InjectModel(EmployeeCertificate.name) private readonly certificateModel: Model<EmployeeCertificateDocument>,
    @InjectModel(Employee.name) private readonly employeeModel: Model<EmployeeDocument>,
    @InjectModel(Setting.name) private readonly settingModel: Model<SettingDocument>,
    @InjectModel(Branch.name) private readonly branchModel: Model<BranchDocument>,
    @InjectModel(Task.name) private readonly taskModel: Model<TaskDocument>,
    private readonly access: HrAccessService,
    private readonly taskService: TaskService,
    private readonly push: PushService,
  ) {}

  private reminderTimer: NodeJS.Timeout | null = null;

  async onModuleInit() {
    await this.seedDefaultTemplates();
    await this.migrateIndexes();
    // Reply-deadline reminders: every 2 hours on an always-on server (the
    // daily /cron/run-reminders call covers serverless hosts). Each stage is
    // sent once, so running often is safe.
    this.reminderTimer = setInterval(() => {
      this.runDeadlineReminders().catch((e) => this.logger.warn(`Deadline reminders failed: ${(e as Error).message}`));
    }, 2 * 60 * 60 * 1000);
    this.reminderTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.reminderTimer) clearInterval(this.reminderTimer);
  }

  // ---------------------------------------------------------------------------
  // Setup
  // ---------------------------------------------------------------------------

  async seedDefaultTemplates() {
    try {
      for (const def of DEFAULT_HR_LETTER_TEMPLATES) {
        const exists = await this.templateModel.exists({ letterType: def.letterType, isDefault: true });
        if (!exists) {
          await this.templateModel.create({ ...def, isDefault: true, extraSectionsAdded: true, status: 'active' });
          this.logger.log(`Seeded default template for HR Letter: ${def.letterType}`);
        } else {
          await this.addMissingDefaultFields(def);
        }
      }
    } catch (err) {
      this.logger.error(`Error seeding default HR letter templates: ${(err as Error).message}`);
    }
  }

  // Adds info fields introduced in a later default (e.g. the asset
  // "description" row) to already-seeded templates, right after the field
  // they follow. Fields HR added, removed or reworded are left alone.
  private async addMissingDefaultFields(def: (typeof DEFAULT_HR_LETTER_TEMPLATES)[number]) {
    const LATER_FIELDS = ['assetDescription'];
    const templates = await this.templateModel.find({ letterType: def.letterType });
    for (const tpl of templates) {
      const keys = new Set((tpl.infoFields || []).map((f: any) => f.key));
      let changed = false;
      for (const key of LATER_FIELDS) {
        const idx = def.infoFields.findIndex((f) => f.key === key);
        if (idx < 0 || keys.has(key)) continue;
        const after = idx > 0 ? (tpl.infoFields || []).findIndex((f: any) => f.key === def.infoFields[idx - 1].key) : -1;
        tpl.infoFields.splice(after + 1, 0, def.infoFields[idx] as any);
        changed = true;
      }
      // Sections that gained a detailsKey in a later default. Only set when
      // the template never had one (an editor save stores '' to opt out).
      // Sections are plain objects (Mixed), so the list is rebuilt and set
      // as a whole; editing an item in place is not reliably saved.
      let sections: any[] = (tpl.sections || []).map((x: any) => ({ ...(x?.toObject ? x.toObject() : x) }));
      const fieldKeys = new Set((tpl.infoFields || []).map((f: any) => f.key));
      for (const ds of def.sections as any[]) {
        if (!ds.detailsKey || !fieldKeys.has(ds.detailsKey)) continue;
        const sec = sections.find((x) => x.titleBangla === ds.titleBangla);
        if (sec && (sec.detailsKey === undefined || sec.detailsKey === null)) {
          sec.detailsKey = ds.detailsKey;
          changed = true;
        }
      }
      // Optional extra sections, added once to every template of this type.
      if (!tpl.extraSectionsAdded) {
        sections = [...sections, ...extraSectionsFor(def.letterType, sections)];
        tpl.extraSectionsAdded = true;
        changed = true;
      }
      if (changed) {
        tpl.set('sections', sections);
        tpl.markModified('infoFields');
        tpl.markModified('sections');
        await tpl.save();
        this.logger.log(`Added new default fields to HR letter template: ${def.letterType}`);
      }
    }
  }

  // Older databases have a unique index on letterNumber alone, which made
  // every reissue (same number, next version) fail with a duplicate key.
  private async migrateIndexes() {
    try {
      const indexes = await this.letterModel.collection.indexes();
      const old = indexes.find((i: any) => i.unique && Object.keys(i.key || {}).join() === 'letterNumber');
      if (old?.name) {
        await this.letterModel.collection.dropIndex(old.name);
        this.logger.log(`Dropped legacy unique index ${old.name} on employee_hr_letters`);
      }
      await this.letterModel.createIndexes();
    } catch (err) {
      this.logger.error(`HR letter index migration failed: ${(err as Error).message}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Memo numbers  (e.g. MGP/HR/APT/2026/0001)
  // ---------------------------------------------------------------------------

  private async scanMaxSeq(prefix: string, year: number) {
    const pattern = new RegExp(`^${escapeRegex(prefix)}/${year}/(\\d+)$`);
    const rows = await this.letterModel.find({ letterNumber: pattern }, { letterNumber: 1 }).lean();
    return rows.reduce((max, r) => Math.max(max, Number(r.letterNumber.match(pattern)?.[1]) || 0), 0);
  }

  private format(prefix: string, year: number, seq: number) {
    return `${prefix}/${year}/${String(seq).padStart(4, '0')}`;
  }

  async peekNextNumber(prefix: string, year: number) {
    const counter = await this.counterModel.findOne({ key: `${prefix}/${year}` }).lean();
    const current = counter ? counter.seq : await this.scanMaxSeq(prefix, year);
    return this.format(prefix, year, current + 1);
  }

  private async allocateNumber(prefix: string, year: number) {
    const key = `${prefix}/${year}`;
    if (!(await this.counterModel.exists({ key }))) {
      // First letter on this counter: continue after any numbers issued
      // before counters existed. $max keeps concurrent initialisers safe.
      const max = await this.scanMaxSeq(prefix, year);
      await this.counterModel.updateOne({ key }, { $max: { seq: max } }, { upsert: true }).catch(() => undefined);
    }
    const doc = await this.counterModel.findOneAndUpdate({ key }, { $inc: { seq: 1 } }, { new: true, upsert: true });
    return this.format(prefix, year, doc!.seq);
  }

  async getNextLetterNumberPreview(letterType: string, letterDate?: string) {
    const template = await this.resolveTemplate(letterType);
    return this.peekNextNumber(template.memoPrefix, yearOf(letterDate));
  }

  // ---------------------------------------------------------------------------
  // Templates
  // ---------------------------------------------------------------------------

  // Adds the effective `type` to every info field so clients can render the
  // right input (date picker, amount, long text) without guessing.
  private withFieldTypes<T extends { infoFields?: any[] }>(tpl: T): T {
    if (!tpl) return tpl;
    return { ...tpl, infoFields: (tpl.infoFields || []).map((f) => ({ ...f, type: fieldTypeOf(f) })) };
  }

  private async resolveTemplate(letterType: string, templateId?: string): Promise<any> {
    if (templateId && Types.ObjectId.isValid(templateId)) {
      const byId = await this.templateModel.findById(templateId).lean();
      if (byId) return byId;
    }
    const template =
      (await this.templateModel.findOne({ letterType, isDefault: true, status: 'active' }).lean()) ||
      (await this.templateModel.findOne({ letterType, status: 'active' }).lean()) ||
      (await this.templateModel.findOne({ letterType }).lean());
    if (!template) throw new NotFoundException(`No template found for letter type "${letterType}"`);
    return template;
  }

  async getTemplateForType(letterType: string) {
    return this.withFieldTypes(await this.resolveTemplate(letterType));
  }

  async getAllTemplates() {
    const list = await this.templateModel.find().sort({ letterType: 1, isDefault: -1 }).lean();
    return list.map((t) => this.withFieldTypes(t));
  }

  async updateTemplate(id: string, dto: UpdateTemplateDto, actor: Actor, meta?: ReqMeta) {
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid template id');
    if (dto.infoFields) {
      const keys = dto.infoFields.map((f) => f.key);
      if (new Set(keys).size !== keys.length) throw new BadRequestException('Two information fields use the same key');
    }
    const template = await this.templateModel
      .findByIdAndUpdate(id, { $set: { ...dto, updatedBy: new Types.ObjectId(actor.id) } }, { new: true, runValidators: true })
      .lean();
    if (!template) throw new NotFoundException('Template not found');
    await this.logAction({ action: 'template_updated', performedBy: this.who(actor), metadata: { templateId: id, letterType: template.letterType, fields: Object.keys(dto) }, ...meta });
    return this.withFieldTypes(template);
  }

  // Restores a template's wording to the built-in default for its type.
  async resetTemplate(id: string, actor: Actor, meta?: ReqMeta) {
    const template = await this.templateModel.findById(id);
    if (!template) throw new NotFoundException('Template not found');
    const def = DEFAULT_HR_LETTER_TEMPLATES.find((d) => d.letterType === template.letterType);
    if (!def) throw new BadRequestException('No built-in default exists for this letter type');
    template.set({ ...def, extraSectionsAdded: true, acknowledgementText: def.acknowledgementText || '', defaultSignatories: FALLBACK_SIGNATORIES, updatedBy: new Types.ObjectId(actor.id) });
    await template.save();
    await this.logAction({ action: 'template_reset', performedBy: this.who(actor), metadata: { templateId: id, letterType: template.letterType }, ...meta });
    return this.withFieldTypes(template.toObject());
  }

  // Sample rendering of a template (optionally with unsaved edits) for the
  // template editor's preview.
  async previewTemplate(id: string, overrides?: UpdateTemplateDto) {
    const stored = await this.templateModel.findById(id).lean();
    if (!stored) throw new NotFoundException('Template not found');
    const template = { ...stored, ...(overrides || {}) };
    const sampleInput: Record<string, any> = {};
    for (const f of template.infoFields || []) {
      if (f.source === 'employee') continue;
      const type = fieldTypeOf(f);
      sampleInput[f.key] = f.defaultValue || (type === 'date' ? today() : type === 'money' ? '25000' : type === 'percent' ? '10' : `[${f.labelBangla}]`);
    }
    // The editor's sample shows every section, optional ones included.
    sampleInput.sectionChoice = Object.fromEntries((template.sections || []).map((s: any) => [s.titleBangla, (s.clauses || []).map((_: string, i: number) => i)]));
    return this.buildContentSnapshot(template, SAMPLE_EMPLOYEE, {
      letterNumber: await this.peekNextNumber(template.memoPrefix, yearOf()),
      letterDate: today(),
      effectiveDate: today(),
      inputData: sampleInput,
    });
  }

  // ---------------------------------------------------------------------------
  // Snapshot rendering
  // ---------------------------------------------------------------------------

  /**
   * Builds the immutable rendered snapshot stored with a letter. Past letters
   * never change when employee, template or company details change later.
   */
  private async buildContentSnapshot(
    template: any,
    employee: any,
    opts: {
      letterNumber: string;
      letterDate: string;
      effectiveDate?: string;
      inputData?: Record<string, any>;
      customSignatories?: LetterSignatoriesDto;
    },
  ) {
    const settings: any = (await this.settingModel.findOne().lean()) || {};
    const currency = settings.currencySymbol || '৳';
    const inputData = opts.inputData || {};

    // Letterhead branch: the one chosen on the form, else the employee's
    // primary branch (for transfers this is the branch issuing the order).
    // Items HR unticked on the form: info-table field keys, plus
    // '__branch' (branch line) and '__letterDate' (date line).
    const hidden = new Set<string>(Array.isArray(inputData.hiddenFields) ? inputData.hiddenFields.map(String) : []);
    const branchName = pick(inputData.branch, employee.branches?.[0]) || '';
    let branchInfo: any = null;
    if (branchName && !hidden.has('__branch')) {
      const b = await this.branchModel.findOne({ name: branchName }).lean();
      if (b) branchInfo = { name: b.name, address: b.address, phone: b.phone, website: b.website, email: (b as any).email || '', logo: (b as any).logo || '' };
    }

    // Info table: typed + formatted values.
    const formatted: Record<string, string> = {};
    const infoTable = (template.infoFields || []).map((field: any) => {
      const type = fieldTypeOf(field);
      let raw = inputData[field.key];
      if (raw === undefined || raw === null || raw === '') {
        if (field.source === 'employee' && field.employeeField) raw = employee[field.employeeField];
        if ((raw === undefined || raw === null || raw === '') && field.defaultValue) raw = field.defaultValue;
      }
      if (raw && typeof raw === 'object' && !Array.isArray(raw) && !(raw instanceof Date)) {
        raw = addressText(raw) || Object.values(raw).filter((v) => v && typeof v !== 'object').join(', ');
      }
      const value = formatFieldValue(type, raw, currency);
      formatted[field.key] = value;
      return { key: field.key, labelBangla: field.labelBangla, labelEnglish: field.labelEnglish, type, value: value || '—' };
    });

    const letterDateDisplay = formatBanglaDate(opts.letterDate) || opts.letterDate;
    const effectiveDate = opts.effectiveDate || inputData.effectiveDate || opts.letterDate;
    const effectiveDateDisplay = formatBanglaDate(effectiveDate) || effectiveDate;
    const designation = pick(inputData.newDesignation, inputData.designation, employee.jobPosition) || '';
    const department = pick(inputData.department, employee.department) || '';

    // Placeholders available to the subject and to every clause, e.g.
    // "{{employeeName}}", "{{newDesignation}}", "{{effectiveDate}}".
    const vars: Record<string, any> = {
      ...inputData,
      ...formatted,
      employeeName: employee.name,
      employeeId: employee.employeeId || '',
      employeeCode: employee.employeeId || '',
      designation,
      department,
      branch: branchName,
      letterNumber: opts.letterNumber,
      letterDate: letterDateDisplay,
      effectiveDate: effectiveDateDisplay,
      companyName: settings.companyName || 'Multi Gym Premium & Multi Gym',
    };

    // A section may print an info field's typed text (detailsKey); that field
    // then appears only there, not again in the information table.
    // The typed text becomes the whole body of that section (it replaces the
    // template's opening paragraph); with no text the section is left out.
    const fieldKeys = new Set((template.infoFields || []).map((f: any) => f.key));
    const ownSections = (template.sections || []).map((s: any) => ({ ...s, detailsKey: s.detailsKey && fieldKeys.has(s.detailsKey) ? s.detailsKey : '' }));
    const movedKeys = new Set<string>(ownSections.map((s: any) => s.detailsKey).filter(Boolean));
    const detailsOf = (s: any) => (s.detailsKey ? String(formatted[s.detailsKey] || '').trim() : '');
    const sections = pickSections(ownSections, inputData.sectionChoice, detailsOf, { sections: inputData.sectionOrder, clauses: inputData.clauseOrder }).map((s: any) => {
      const details = detailsOf(s);
      return {
        sectionNumber: s.sectionNumber,
        titleBangla: fillPlaceholders(s.titleBangla, vars),
        titleEnglish: s.titleEnglish,
        introText: details ? '' : fillPlaceholders(s.introText, vars),
        ...(details ? { details } : {}),
        clauses: (s.clauses || []).map((c: string) => fillPlaceholders(c, vars)),
      };
    });

    const custom = opts.customSignatories || {};
    const defaults = template.defaultSignatories || {};
    const signatories = {
      issuedBy: {
        name: pick(custom.issuedBy?.name, defaults.issuedBy?.name, FALLBACK_SIGNATORIES.issuedBy.name),
        designation: pick(custom.issuedBy?.designation, defaults.issuedBy?.designation, FALLBACK_SIGNATORIES.issuedBy.designation),
        title: pick(custom.issuedBy?.title, defaults.issuedBy?.title, '') || '',
      },
      approvedBy: {
        name: pick(custom.approvedBy?.name, defaults.approvedBy?.name, FALLBACK_SIGNATORIES.approvedBy.name),
        designation: pick(custom.approvedBy?.designation, defaults.approvedBy?.designation, FALLBACK_SIGNATORIES.approvedBy.designation),
        company: pick(custom.approvedBy?.company, defaults.approvedBy?.company, FALLBACK_SIGNATORIES.approvedBy.company),
        onBehalfOf: pick(custom.approvedBy?.onBehalfOf, defaults.approvedBy?.onBehalfOf, FALLBACK_SIGNATORIES.approvedBy.onBehalfOf),
      },
      // An explicit (even empty) list from the form wins over the defaults.
      copyTo: (Array.isArray(custom.copyTo) ? custom.copyTo : defaults.copyTo?.length ? defaults.copyTo : FALLBACK_SIGNATORIES.copyTo)
        .map((c: string) => String(c || '').trim())
        .filter(Boolean),
    };
    const people = Array.isArray(custom.people) ? cleanPeople(custom.people) : legacyPeople(signatories);

    return {
      company: {
        name: settings.companyName || 'MULTI GYM PREMIUM & MULTI GYM',
        tagline: settings.companyTagline || 'Multi Gym Premium | Multi Gym | Power FiT',
        brands: 'Multi Gym Premium  |  Multi Gym  |  Power FiT',
        logo: settings.logo || '',
        address: settings.address || '',
        phone: settings.phone || '',
        email: settings.email || '',
        website: settings.website || '',
      },
      branch: branchInfo,
      letterMeta: {
        letterType: template.letterType,
        letterNumber: opts.letterNumber,
        letterDate: opts.letterDate,
        letterDateDisplay,
        showDate: !hidden.has('__letterDate'),
        effectiveDate,
        effectiveDateDisplay,
        titleBangla: template.titleBangla,
        titleEnglish: template.titleEnglish,
        documentKind: template.documentKind || (CERTIFICATE_TYPES.has(template.letterType) ? 'certificate' : 'letter'),
        subject: fillPlaceholders(template.subjectTemplate, vars),
      },
      recipient: {
        employeeId: employee.employeeId,
        name: employee.name,
        fatherOrHusbandName: inputData.fatherOrHusbandName || '',
        designation,
        department,
        branch: branchName,
        joiningDate: formatBanglaDate(employee.joiningDate) || employee.joiningDate || '',
        phone: employee.mobileNumber,
        presentAddress: addressText(employee.presentAddress),
        permanentAddress: addressText(employee.permanentAddress),
        nidPassport: employee.nidPassport,
      },
      infoTable: infoTable.filter((row) => !movedKeys.has(row.key) && !hidden.has(row.key)),
      sections,
      signatories: { ...signatories, people },
      acknowledgementRequired: template.hasEmployeeAcknowledgment !== false,
      acknowledgementText: template.acknowledgementText || '',
    };
  }

  // ---------------------------------------------------------------------------
  // After issue: phone alert, reply task, deadline reminders
  // ---------------------------------------------------------------------------

  // The reply deadline a letter carries (show cause: "জবাব দাখিলের শেষ
  // তারিখ"), as YYYY-MM-DD, or '' when it has none.
  private deadlineOf(letter: any): string {
    const raw = toLatinDigits(String(letter?.inputData?.responseDeadline || '')).trim();
    return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : '';
  }

  /**
   * Runs once a letter is officially issued: tells the employee's phone and,
   * when the letter has a reply deadline and HR ticked "create a task" on
   * the form (inputData.replyTask), creates the reply task for them.
   * Never fails the issue itself.
   */
  private async afterIssue(letter: any, actor: Actor) {
    const title = letter.contentSnapshot?.letterMeta?.titleBangla || 'HR letter';
    const deadline = this.deadlineOf(letter);
    try {
      await this.push.sendToEmployees([letter.employeeId], {
        title: `নতুন পত্র: ${title}`,
        body: deadline
          ? `স্মারক নং ${letter.letterNumber}। জবাব দাখিলের শেষ তারিখ ${formatBanglaDate(deadline) || deadline}।`
          : `স্মারক নং ${letter.letterNumber}। My Letters-এ দেখুন।`,
        data: { url: `/letter/${letter._id}`, letterId: String(letter._id) },
      });
    } catch {
      // push is best effort
    }

    if (!deadline || letter.inputData?.replyTask === false || letter.replyTaskId) return;
    try {
      const task: any = await this.taskService.createTask(
        {
          title: `${title}-এর লিখিত জবাব দাখিল (${letter.letterNumber})`,
          description: `${letter.contentSnapshot?.letterMeta?.subject || title}\n\nস্মারক নং ${letter.letterNumber}-এর বিষয়ে আপনার লিখিত জবাব ${formatBanglaDate(deadline) || deadline} তারিখের মধ্যে Manager: Admin & HR বরাবর দাখিল করুন। জবাব জমা দিয়ে কাজটি Submit করুন।`,
          instructionSource: InstructionSource.ADMIN_HR,
          assigneeIds: [String(letter.employeeId)],
          branch: letter.branch || undefined,
          department: letter.department || undefined,
          category: 'HR Letter Reply',
          priority: TaskPriority.HIGH,
          deadline: `${deadline}T17:59:00.000Z`, // 23:59 in Bangladesh
          approvalRequired: true,
          completionProofRequired: false,
          relatedEmployeeId: String(letter.employeeId),
          remarks: `Created automatically from HR letter ${letter.letterNumber}`,
          // The letter sends its own deadline reminders (see below).
          reminderSchedule: [],
        } as any,
        { id: actor.id, role: actor.role },
      );
      const taskId = task?._id || task?.data?._id;
      if (taskId) await this.letterModel.updateOne({ _id: letter._id }, { $set: { replyTaskId: taskId } });
    } catch (e) {
      this.logger.warn(`Reply task for ${letter.letterNumber} not created: ${(e as Error).message}`);
    }
  }

  /**
   * Phone reminders before a letter's reply deadline: 2 days before, 1 day
   * before, on the day, and once when it has passed (also to the HR person
   * who issued it). Stops when the letter is cancelled or the reply task is
   * submitted / completed. Only sends between 9 am and 9 pm (Bangladesh).
   */
  async runDeadlineReminders() {
    const localHour = (new Date().getUTCHours() + 6) % 24;
    if (localHour < 9 || localHour >= 21) return { sent: 0, skipped: 'outside 9am-9pm' };
    const today = todayStr();
    const letters = await this.letterModel
      .find({ status: 'generated', deadlineDone: { $ne: true }, 'inputData.responseDeadline': { $exists: true, $nin: ['', null] } })
      .limit(500);
    let sent = 0;
    for (const letter of letters) {
      const deadline = this.deadlineOf(letter);
      if (!deadline) continue;

      if (letter.replyTaskId) {
        const task: any = await this.taskModel.findById(letter.replyTaskId, { status: 1 }).lean();
        const replied = task && [TaskStatus.SUBMITTED, TaskStatus.UNDER_REVIEW, TaskStatus.WAITING_FOR_APPROVAL, TaskStatus.COMPLETED, TaskStatus.APPROVED, TaskStatus.CANCELLED].includes(task.status);
        if (replied) {
          await this.letterModel.updateOne({ _id: letter._id }, { $set: { deadlineDone: true } });
          continue;
        }
      }

      const stage = today === addDays(deadline, -2) ? 'd2' : today === addDays(deadline, -1) ? 'd1' : today === deadline ? 'd0' : today > deadline ? 'over' : '';
      if (!stage || (letter.deadlineReminders || []).includes(stage)) {
        if (today > addDays(deadline, 3)) await this.letterModel.updateOne({ _id: letter._id }, { $set: { deadlineDone: true } });
        continue;
      }

      const title = letter.contentSnapshot?.letterMeta?.titleBangla || 'HR letter';
      const due = formatBanglaDate(deadline) || deadline;
      const body =
        stage === 'd2'
          ? `${title} (${letter.letterNumber})-এর জবাব দাখিলের আর ২ দিন বাকি — শেষ তারিখ ${due}।`
          : stage === 'd1'
            ? `আগামীকাল ${due} জবাব দাখিলের শেষ দিন — ${title} (${letter.letterNumber})।`
            : stage === 'd0'
              ? `আজ ${title} (${letter.letterNumber})-এর জবাব দাখিলের শেষ দিন।`
              : `${title} (${letter.letterNumber})-এর জবাব দাখিলের সময় (${due}) শেষ হয়েছে। দ্রুত Admin & HR-এর সাথে যোগাযোগ করুন।`;
      const data = { url: letter.replyTaskId ? `/task/${letter.replyTaskId}` : `/letter/${letter._id}`, letterId: String(letter._id) };
      const r = await this.push.sendToEmployees([letter.employeeId], { title: stage === 'over' ? 'জবাব দাখিলের সময় শেষ' : 'জবাব দাখিলের রিমাইন্ডার', body, data });
      sent += r.sent;

      if (stage === 'over' && letter.generatedBy?.id) {
        await this.push.sendToEmployees([letter.generatedBy.id], {
          title: 'জবাব পাওয়া যায়নি',
          body: `${letter.employeeName}-এর ${title} (${letter.letterNumber})-এর জবাব দাখিলের সময় ${due} শেষ হয়েছে।`,
          data: { letterId: String(letter._id) },
        });
      }
      await this.letterModel.updateOne({ _id: letter._id }, { $addToSet: { deadlineReminders: stage }, ...(stage === 'over' ? { $set: { deadlineDone: true } } : {}) });
    }
    return { sent, checked: letters.length };
  }

  // ---------------------------------------------------------------------------
  // Certificates (landscape award style)
  // ---------------------------------------------------------------------------

  // Experience / No Dues are for employees who have left (status resigned or
  // terminated in their profile).
  private assertSeparatedFor(letterType: string, employee: any) {
    if (RESIGNED_ONLY_LETTERS.has(letterType) && !SEPARATED_STATUSES.includes(employee?.status)) {
      throw new BadRequestException(`${employee?.name || 'This employee'} has not resigned — mark them as resigned in their profile before issuing this certificate.`);
    }
  }

  private static CERT_PREFIX: Record<string, string> = { experience: 'MGP/CRT/EXP', no_dues: 'MGP/CRT/NDC', appreciation: 'MGP/CRT/APR', crest: 'MGP/CRT/CRS', custom: 'MGP/CRT/GEN' };

  async getCertificateSettings() {
    return (await this.getLibrary())?.certificates || {};
  }

  async saveCertificateSettings(body: Record<string, any>) {
    // Stored as given (wording per type, signers, colour, logo URL) with a size cap.
    const json = JSON.stringify(body || {});
    if (json.length > 60000) throw new BadRequestException('Certificate settings are too large');
    await this.getLibrary();
    const doc = await this.libraryModel.findOneAndUpdate({ key: 'default' }, { $set: { certificates: JSON.parse(json) } }, { new: true }).lean();
    return doc?.certificates || {};
  }

  async listCertificates(actor: Actor, q: { employeeId?: string; type?: string; limit?: number }) {
    const filter: Record<string, any> = {};
    if (q.employeeId && Types.ObjectId.isValid(q.employeeId)) filter.employeeId = new Types.ObjectId(q.employeeId);
    if (q.type) filter.type = q.type;
    if (actor.scope === 'branch') filter.branch = { $in: actor.branches };
    if (actor.scope === 'self') filter.employeeId = new Types.ObjectId(actor.id);
    return this.certificateModel.find(filter).sort({ createdAt: -1 }).limit(Math.min(Number(q.limit) || 100, 500)).lean();
  }

  // Issues one certificate per employee, each with its own number.
  async issueCertificates(dto: IssueCertificatesDto, actor: Actor) {
    const ids = [...new Set(dto.items.map((i) => i.employeeId))].filter((id) => Types.ObjectId.isValid(id));
    const people = await this.employeeModel.find({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) } }, { name: 1, employeeId: 1, jobPosition: 1, branches: 1, status: 1 }).lean();
    const byId = new Map(people.map((p: any) => [String(p._id), p]));
    const prefix = HrLetterService.CERT_PREFIX[dto.type] || HrLetterService.CERT_PREFIX.custom;
    const year = Number(dto.issueDate.slice(0, 4)) || new Date().getFullYear();
    const created: any[] = [];
    for (const item of dto.items) {
      const emp: any = byId.get(item.employeeId);
      if (!emp) continue;
      this.access.assertCanAccess(actor, String(emp._id), emp.branches);
      if (RESIGNED_ONLY_CERTS.has(dto.type) && !SEPARATED_STATUSES.includes(emp.status)) {
        throw new BadRequestException(`${emp.name} has not resigned — this certificate is only for employees who have left.`);
      }
      const certificateNo = await this.allocateNumber(prefix, year);
      created.push(
        await this.certificateModel.create({
          certificateNo,
          type: dto.type,
          employeeId: emp._id,
          employeeName: emp.name,
          employeeCode: emp.employeeId,
          designation: emp.jobPosition,
          branch: emp.branches?.[0] || '',
          title: dto.title.trim(),
          presentedLine: (dto.presentedLine || '').trim(),
          body: item.body.trim(),
          details: item.details && JSON.stringify(item.details).length < 4000 ? item.details : {},
          signers: dto.signers,
          issueDate: dto.issueDate,
          style: dto.style || {},
          issuedBy: this.who(actor),
        }),
      );
    }
    if (!created.length) throw new BadRequestException('No valid employees to issue certificates to');
    return created.map((c) => c.toObject());
  }

  async cancelCertificate(id: string, reason: string, actor: Actor) {
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid certificate id');
    const cert = await this.certificateModel.findById(id);
    if (!cert) throw new NotFoundException('Certificate not found');
    this.access.assertCanAccess(actor, String(cert.employeeId), cert.branch);
    cert.set({ status: 'cancelled', cancelReason: String(reason || '').slice(0, 300) });
    await cert.save();
    return cert.toObject();
  }

  // ---------------------------------------------------------------------------
  // Saved signers and "Copy to" list
  // ---------------------------------------------------------------------------

  // Created on first use from the built-in signers and every template's
  // default "Copy to" entries.
  async getLibrary() {
    const existing = await this.libraryModel.findOne({ key: 'default' }).lean();
    if (existing) return existing;
    const templates = await this.templateModel.find({}, { defaultSignatories: 1 }).lean();
    const copy = new Set<string>(FALLBACK_SIGNATORIES.copyTo);
    for (const t of templates) for (const c of (t as any).defaultSignatories?.copyTo || []) if (String(c).trim()) copy.add(String(c).trim());
    const signatories = legacyPeople(FALLBACK_SIGNATORIES).map((p) => ({ id: newId(), name: p.name, lines: p.lines }));
    return this.libraryModel
      .findOneAndUpdate({ key: 'default' }, { $setOnInsert: { key: 'default', signatories, copyToOptions: [...copy] } }, { upsert: true, new: true })
      .lean();
  }

  async updateLibrary(dto: UpdateLetterLibraryDto) {
    const set: Record<string, any> = {};
    if (dto.signatories) {
      set.signatories = cleanPeople(dto.signatories)
        .map((p, i) => ({ id: text(dto.signatories![i]?.id, 60) || newId(), name: p.name, lines: p.lines }))
        .filter((p) => p.name);
    }
    if (dto.copyToOptions) set.copyToOptions = [...new Set(dto.copyToOptions.map((c) => text(c, 300)).filter(Boolean))];
    if (dto.idCard) {
      set.idCard = Object.fromEntries(
        Object.entries(dto.idCard)
          .filter(([k, v]) => /^[a-zA-Z]{1,40}$/.test(k) && (typeof v === 'string' || typeof v === 'boolean'))
          .map(([k, v]) => [k, typeof v === 'string' ? text(v, 400) : v]),
      );
    }
    await this.getLibrary();
    return this.libraryModel.findOneAndUpdate({ key: 'default' }, { $set: set }, { new: true }).lean();
  }

  /**
   * Employees for Employee Documents and ID cards, within the actor's branch
   * scope: profile fields the documents and the card print (blood group,
   * contact) plus separation dates. Resigned staff are included on request.
   */
  async documentPeople(actor: Actor, opts: { includeInactive?: boolean; branch?: string } = {}) {
    const filter: Record<string, any> = { ...this.access.scopeFilter(actor, '_id', 'branches') };
    if (!opts.includeInactive) filter.status = { $nin: ['resigned', 'terminated', 'inactive'] };
    if (opts.branch) filter.branches = actor.scope === 'branch' ? { $in: actor.branches.filter((b) => b === opts.branch) } : opts.branch;
    const data = await this.employeeModel
      .find(filter)
      .select('name employeeId photo jobPosition department branches status bloodGroup mobileNumber email joiningDate resignationDate lastWorkingDate employeeType')
      .sort({ name: 1 })
      .lean();
    return data;
  }

  // ---------------------------------------------------------------------------
  // Letters
  // ---------------------------------------------------------------------------

  private who(actor: Actor): Who {
    return { id: Types.ObjectId.isValid(actor.id) ? new Types.ObjectId(actor.id) : actor.id, name: actor.name, role: actor.role };
  }

  private async loadEmployeeFor(actor: Actor, employeeId: string) {
    if (!Types.ObjectId.isValid(employeeId)) throw new BadRequestException('Invalid employee');
    const employee: any = await this.employeeModel.findById(employeeId).select('-password').lean();
    if (!employee) throw new NotFoundException('Employee not found');
    this.access.assertCanAccess(actor, String(employee._id), employee.branches);
    return employee;
  }

  private async loadLetterFor(actor: Actor, id: string) {
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid letter id');
    const letter = await this.letterModel.findById(id);
    if (!letter) throw new NotFoundException('HR letter not found');
    this.access.assertCanAccess(actor, String(letter.employeeId), letter.branch);
    return letter;
  }

  private baseInput(dto: { inputData?: any; branch?: string; department?: string; designation?: string }, employee: any, prev: any = {}) {
    return {
      ...prev,
      ...(dto.inputData || {}),
      branch: pick(dto.branch, dto.inputData?.branch, prev.branch, employee.branches?.[0]) || '',
      department: pick(dto.department, dto.inputData?.department, prev.department, employee.department) || '',
      designation: pick(dto.designation, dto.inputData?.designation, prev.designation, employee.jobPosition) || '',
    };
  }

  private fileNameFor(employee: any, letterType: string, letterNumber: string, version = 1) {
    return `${employee.employeeId || 'EMP'}_${letterType}_${letterNumber.replace(/[/]/g, '-')}${version > 1 ? `_v${version}` : ''}.pdf`;
  }

  private draftNumber(prefix: string) {
    return `DRAFT-${prefix.replace(/[/]/g, '-')}-${randomBytes(3).toString('hex').toUpperCase()}`;
  }

  async previewLetter(dto: PreviewLetterDto, actor: Actor) {
    const employee = await this.loadEmployeeFor(actor, dto.employeeId);
    const template = await this.resolveTemplate(dto.letterType, dto.templateId);
    const letterDate = dto.letterDate || today();
    let letterNumber = await this.peekNextNumber(template.memoPrefix, yearOf(letterDate));
    if (dto.draftId && Types.ObjectId.isValid(dto.draftId)) {
      const draft = await this.letterModel.findById(dto.draftId, { letterNumber: 1, status: 1 }).lean();
      if (draft && draft.status !== 'draft') letterNumber = draft.letterNumber;
    }
    const snapshot = await this.buildContentSnapshot(template, employee, {
      letterNumber,
      letterDate,
      effectiveDate: dto.effectiveDate,
      inputData: this.baseInput(dto, employee),
      customSignatories: dto.customSignatories,
    });
    return { snapshot, nextLetterNumber: letterNumber };
  }

  async createLetter(dto: CreateLetterDto, actor: Actor, meta?: ReqMeta) {
    const employee = await this.loadEmployeeFor(actor, dto.employeeId);
    if (dto.status !== 'draft') this.assertSeparatedFor(dto.letterType, employee);
    const template = await this.resolveTemplate(dto.letterType, dto.templateId);
    const isDraft = dto.status === 'draft';
    const inputData = this.baseInput(dto, employee);

    // A unique-index clash can only come from a manual data edit; retry once
    // with a fresh number rather than failing the user.
    for (let attempt = 0; attempt < 2; attempt++) {
      const letterNumber = isDraft ? this.draftNumber(template.memoPrefix) : await this.allocateNumber(template.memoPrefix, yearOf(dto.letterDate));
      const contentSnapshot = await this.buildContentSnapshot(template, employee, {
        letterNumber,
        letterDate: dto.letterDate,
        effectiveDate: dto.effectiveDate,
        inputData,
        customSignatories: dto.customSignatories,
      });
      try {
        const letter = await this.letterModel.create({
          employeeId: employee._id,
          employeeCode: employee.employeeId,
          employeeName: employee.name,
          employeePhoto: employee.photo,
          letterType: template.letterType,
          letterNumber,
          letterDate: dto.letterDate,
          effectiveDate: dto.effectiveDate || dto.letterDate,
          templateId: template._id,
          branch: inputData.branch,
          department: inputData.department,
          designation: inputData.designation,
          status: isDraft ? 'draft' : 'generated',
          version: 1,
          inputData,
          contentSnapshot,
          fileName: this.fileNameFor(employee, template.letterType, letterNumber),
          remarks: dto.remarks || '',
          generatedBy: this.who(actor),
          generatedAt: new Date(),
          issuedAt: isDraft ? null : new Date(),
        });
        await this.logAction({
          letterId: letter._id,
          letterNumber,
          employeeId: employee._id,
          employeeName: employee.name,
          action: isDraft ? 'created' : 'generated',
          performedBy: this.who(actor),
          metadata: { letterType: template.letterType, status: letter.status },
          ...meta,
        });
        if (!isDraft) await this.afterIssue(letter, actor);
        return letter;
      } catch (err: any) {
        if (err?.code !== 11000 || attempt === 1) throw err;
      }
    }
    throw new BadRequestException('Could not allocate a letter number, please try again');
  }

  async updateDraft(id: string, dto: UpdateDraftDto, actor: Actor, meta?: ReqMeta) {
    const letter = await this.loadLetterFor(actor, id);
    if (letter.status !== 'draft') throw new BadRequestException('Only drafts can be edited. Use "Reissue" to change an issued letter.');
    const employee = await this.loadEmployeeFor(actor, String(letter.employeeId));
    const template = await this.resolveTemplate(letter.letterType, dto.templateId || String(letter.templateId || ''));
    const inputData = this.baseInput(dto, employee, letter.inputData || {});
    const letterDate = dto.letterDate || letter.letterDate;
    const effectiveDate = dto.effectiveDate || letter.effectiveDate;

    letter.set({
      letterDate,
      effectiveDate,
      branch: inputData.branch,
      department: inputData.department,
      designation: inputData.designation,
      inputData,
      remarks: dto.remarks ?? letter.remarks,
      contentSnapshot: await this.buildContentSnapshot(template, employee, {
        letterNumber: letter.letterNumber,
        letterDate,
        effectiveDate,
        inputData,
        customSignatories: dto.customSignatories || letter.contentSnapshot?.signatories,
      }),
      updatedBy: this.who(actor),
    });
    letter.markModified('inputData');
    letter.markModified('contentSnapshot');
    await letter.save();
    await this.logAction({ letterId: letter._id, letterNumber: letter.letterNumber, employeeId: letter.employeeId, employeeName: letter.employeeName, action: 'updated', performedBy: this.who(actor), ...meta });
    return letter;
  }

  // Turns a draft into an official letter with the next memo number.
  async issueDraft(id: string, actor: Actor, meta?: ReqMeta) {
    const draft = await this.loadLetterFor(actor, id);
    if (draft.status !== 'draft') throw new BadRequestException('This letter has already been issued');
    const employee = await this.loadEmployeeFor(actor, String(draft.employeeId));
    this.assertSeparatedFor(draft.letterType, employee);
    const template = await this.resolveTemplate(draft.letterType, String(draft.templateId || ''));
    const letterNumber = await this.allocateNumber(template.memoPrefix, yearOf(draft.letterDate));
    const contentSnapshot = await this.buildContentSnapshot(template, employee, {
      letterNumber,
      letterDate: draft.letterDate,
      effectiveDate: draft.effectiveDate,
      inputData: draft.inputData,
      customSignatories: draft.contentSnapshot?.signatories,
    });
    // Conditional update: a double click issues once; the second call
    // finds the letter no longer a draft.
    const issued = await this.letterModel.findOneAndUpdate(
      { _id: draft._id, status: 'draft' },
      {
        $set: {
          status: 'generated',
          letterNumber,
          contentSnapshot,
          fileName: this.fileNameFor(employee, draft.letterType, letterNumber),
          issuedAt: new Date(),
          updatedBy: this.who(actor),
        },
      },
      { new: true },
    );
    if (!issued) throw new BadRequestException('This letter has already been issued');
    await this.logAction({ letterId: issued._id, letterNumber, employeeId: issued.employeeId, employeeName: issued.employeeName, action: 'issued', performedBy: this.who(actor), metadata: { draftNumber: draft.letterNumber }, ...meta });
    await this.afterIssue(issued, actor);
    return issued;
  }

  /**
   * Reissue (version control): keeps the original as "superseded" and
   * creates version N+1 with the same memo number.
   */
  async reissueLetter(id: string, dto: ReissueLetterDto, actor: Actor, meta?: ReqMeta) {
    const existing = await this.loadLetterFor(actor, id);
    if (existing.status === 'draft') throw new BadRequestException('Drafts are edited directly — reissue applies to issued letters');
    if (existing.status === 'cancelled') throw new BadRequestException('A cancelled letter cannot be reissued');
    if (existing.status === 'reissued') throw new BadRequestException('A newer version of this letter exists. Open the latest version to reissue it.');

    const employee = await this.loadEmployeeFor(actor, String(existing.employeeId));
    const template = await this.resolveTemplate(existing.letterType, String(existing.templateId || ''));
    const nextVersion = (existing.version || 1) + 1;
    const letterDate = dto.letterDate || existing.letterDate;
    const effectiveDate = dto.effectiveDate || existing.effectiveDate;
    const inputData = this.baseInput({ inputData: dto.inputData }, employee, existing.inputData || {});

    const reissued = await this.letterModel.create({
      employeeId: employee._id,
      employeeCode: employee.employeeId,
      employeeName: employee.name,
      employeePhoto: employee.photo,
      letterType: existing.letterType,
      letterNumber: existing.letterNumber,
      letterDate,
      effectiveDate,
      templateId: template._id,
      branch: inputData.branch,
      department: inputData.department,
      designation: inputData.designation,
      status: 'generated',
      version: nextVersion,
      parentLetterId: existing._id,
      inputData,
      contentSnapshot: await this.buildContentSnapshot(template, employee, {
        letterNumber: existing.letterNumber,
        letterDate,
        effectiveDate,
        inputData,
        customSignatories: dto.customSignatories || existing.contentSnapshot?.signatories,
      }),
      fileName: this.fileNameFor(employee, existing.letterType, existing.letterNumber, nextVersion),
      remarks: dto.remarks || existing.remarks,
      reissueReason: dto.reissueReason,
      generatedBy: this.who(actor),
      generatedAt: new Date(),
      issuedAt: new Date(),
      replyTaskId: existing.replyTaskId || null,
      deadlineReminders: existing.deadlineReminders || [],
      deadlineDone: !!existing.deadlineDone,
    });

    // Only mark the old version superseded once the new one exists.
    existing.status = 'reissued';
    await existing.save();

    await this.logAction({
      letterId: reissued._id,
      letterNumber: reissued.letterNumber,
      employeeId: employee._id,
      employeeName: employee.name,
      action: 'reissued',
      performedBy: this.who(actor),
      metadata: { previousLetterId: existing._id, version: nextVersion, reissueReason: dto.reissueReason },
      ...meta,
    });
    return reissued;
  }

  async cancelLetter(id: string, reason: string, actor: Actor, meta?: ReqMeta) {
    const letter = await this.loadLetterFor(actor, id);
    if (!ISSUED_STATUSES.includes(letter.status)) {
      throw new BadRequestException(letter.status === 'draft' ? 'Drafts can simply be deleted' : 'Only the current issued version can be cancelled');
    }
    letter.set({ status: 'cancelled', cancelledAt: new Date(), cancelReason: reason, cancelledBy: this.who(actor), deadlineDone: true });
    await letter.save();
    if (letter.replyTaskId) {
      await this.taskModel
        .updateOne(
          { _id: letter.replyTaskId, status: { $nin: [TaskStatus.COMPLETED, TaskStatus.APPROVED, TaskStatus.CANCELLED] } },
          { $set: { status: TaskStatus.CANCELLED, cancellationReason: `Letter ${letter.letterNumber} cancelled: ${reason}`, cancelledAt: new Date(), cancelledBy: new Types.ObjectId(actor.id) } },
        )
        .catch(() => null);
    }
    await this.logAction({ letterId: letter._id, letterNumber: letter.letterNumber, employeeId: letter.employeeId, employeeName: letter.employeeName, action: 'cancelled', performedBy: this.who(actor), metadata: { reason }, ...meta });
    return letter;
  }

  // Drafts can be deleted by anyone with delete permission; issued letters
  // are official records — only a super admin may hard-delete them.
  async deleteLetter(id: string, actor: Actor, meta?: ReqMeta) {
    const letter = await this.loadLetterFor(actor, id);
    if (letter.status !== 'draft' && !actor.isSuperAdmin) {
      throw new ForbiddenException('Issued letters cannot be deleted. Cancel the letter instead so its record is kept.');
    }
    await this.logAction({
      letterId: letter._id,
      letterNumber: letter.letterNumber,
      employeeId: letter.employeeId,
      employeeName: letter.employeeName,
      action: 'deleted',
      performedBy: this.who(actor),
      metadata: { letterType: letter.letterType, status: letter.status, version: letter.version },
      ...meta,
    });
    await letter.deleteOne();
    return { success: true, message: letter.status === 'draft' ? 'Draft deleted' : 'Letter deleted' };
  }

  async getLetterById(id: string, actor: Actor) {
    const doc = await this.loadLetterFor(actor, id);
    const letter = doc.toObject();
    const [versions, auditLogs] = await Promise.all([
      letter.status === 'draft'
        ? Promise.resolve([])
        : this.letterModel
            .find({ letterNumber: letter.letterNumber }, { version: 1, status: 1, letterDate: 1, generatedBy: 1, reissueReason: 1, createdAt: 1 })
            .sort({ version: 1 })
            .lean(),
      this.auditModel
        .find({ $or: [{ letterId: letter._id }, { letterNumber: letter.letterNumber }] }, { userAgent: 0 })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
    ]);
    return { letter, versions, auditLogs };
  }

  private scopeMatch(actor: Actor): Record<string, any> {
    if (actor.scope === 'self') return { employeeId: new Types.ObjectId(actor.id) };
    if (actor.scope === 'branch') return { branch: { $in: actor.branches } };
    return {};
  }

  async queryLetters(query: QueryLetterDto, actor: Actor) {
    const page = Math.max(1, parseInt(query.page || '1', 10) || 1);
    const limit = Math.max(1, Math.min(100, parseInt(query.limit || '10', 10) || 10));
    const filter: any = { ...this.scopeMatch(actor) };

    if (query.search) {
      // Already regex-escaped by the global sanitizeRequest middleware.
      const re = new RegExp(query.search.trim(), 'i');
      filter.$or = [{ employeeName: re }, { employeeCode: re }, { letterNumber: re }, { 'contentSnapshot.letterMeta.subject': re }];
    }
    if (query.letterType && query.letterType !== 'all') filter.letterType = query.letterType;
    const branches = this.access.resolveBranchFilter(actor, query.branch);
    if (branches) filter.branch = { $in: branches };
    if (query.department && query.department !== 'all') filter.department = query.department;
    if (query.employeeId && Types.ObjectId.isValid(query.employeeId)) filter.employeeId = new Types.ObjectId(query.employeeId);

    // Superseded versions are hidden unless asked for; "issued" covers both
    // stored spellings of an official letter.
    const status = query.status || 'all';
    if (status === 'issued' || status === 'generated') filter.status = { $in: ISSUED_STATUSES };
    else if (status === 'all_versions') {
      /* everything */
    } else if (status !== 'all') filter.status = status;
    else filter.status = { $ne: 'reissued' };

    if (query.startDate || query.endDate) {
      filter.letterDate = {};
      if (query.startDate) filter.letterDate.$gte = query.startDate;
      if (query.endDate) filter.letterDate.$lte = query.endDate;
    }

    const sortField = SORTABLE.has(query.sortBy || '') ? (query.sortBy as string) : 'createdAt';
    const sort: any = { [sortField]: query.sortOrder === 'asc' ? 1 : -1, _id: -1 };

    const [items, totalItems] = await Promise.all([
      this.letterModel.find(filter, LIST_FIELDS).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
      this.letterModel.countDocuments(filter),
    ]);
    return {
      items,
      pagination: { currentPage: page, itemsPerPage: limit, totalItems, totalPages: Math.ceil(totalItems / limit) || 1 },
    };
  }

  async getEmployeeLetters(employeeId: string, actor: Actor) {
    const employee = await this.loadEmployeeFor(actor, employeeId);
    return this.letterModel
      .find({ employeeId: employee._id, status: { $ne: 'reissued' } }, LIST_FIELDS)
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
  }

  async getStats(actor: Actor) {
    const scope = this.scopeMatch(actor);
    const month = today().slice(0, 7);
    const [issued, drafts, cancelled, thisMonth, byType] = await Promise.all([
      this.letterModel.countDocuments({ ...scope, status: { $in: ISSUED_STATUSES } }),
      this.letterModel.countDocuments({ ...scope, status: 'draft' }),
      this.letterModel.countDocuments({ ...scope, status: 'cancelled' }),
      this.letterModel.countDocuments({ ...scope, status: { $in: ISSUED_STATUSES }, letterDate: { $regex: `^${month}` } }),
      this.letterModel.aggregate([{ $match: { ...scope, status: { $in: ISSUED_STATUSES } } }, { $group: { _id: '$letterType', count: { $sum: 1 } } }]),
    ]);
    return {
      totalLetters: issued + drafts + cancelled,
      issuedLetters: issued,
      activeDrafts: drafts,
      cancelledLetters: cancelled,
      thisMonthCount: thisMonth,
      byType: byType.reduce((acc: any, cur: any) => ({ ...acc, [cur._id]: cur.count }), {}),
    };
  }

  // ---------------------------------------------------------------------------
  // Letters raised by other modules (asset handover / return)
  // ---------------------------------------------------------------------------

  /**
   * Issues an official letter on behalf of another module. The caller has
   * already checked its own permission (e.g. "assets" edit), so HR-letter
   * branch scoping is not applied here. `inputData` fills the template's
   * custom info fields; `source` links the letter back to its record.
   */
  async createSystemLetter(params: {
    employeeId: string;
    letterType: string;
    letterDate: string;
    inputData: Record<string, any>;
    source: { module: string; refId: any };
    actor: Actor;
    remarks?: string;
    meta?: ReqMeta;
  }) {
    if (!Types.ObjectId.isValid(params.employeeId)) throw new BadRequestException('Invalid employee');
    const employee: any = await this.employeeModel.findById(params.employeeId).select('-password').lean();
    if (!employee) throw new NotFoundException('Employee not found');
    const template = await this.resolveTemplate(params.letterType);
    const letterDate = /^\d{4}-\d{2}-\d{2}$/.test(params.letterDate || '') ? params.letterDate : today();
    const inputData = this.baseInput({ inputData: params.inputData }, employee);

    for (let attempt = 0; attempt < 2; attempt++) {
      const letterNumber = await this.allocateNumber(template.memoPrefix, yearOf(letterDate));
      const contentSnapshot = await this.buildContentSnapshot(template, employee, { letterNumber, letterDate, effectiveDate: letterDate, inputData });
      try {
        const letter = await this.letterModel.create({
          employeeId: employee._id,
          employeeCode: employee.employeeId,
          employeeName: employee.name,
          employeePhoto: employee.photo,
          letterType: template.letterType,
          letterNumber,
          letterDate,
          effectiveDate: letterDate,
          templateId: template._id,
          branch: inputData.branch,
          department: inputData.department,
          designation: inputData.designation,
          status: 'generated',
          version: 1,
          inputData,
          contentSnapshot,
          fileName: this.fileNameFor(employee, template.letterType, letterNumber),
          remarks: params.remarks || '',
          source: { module: params.source.module, refId: new Types.ObjectId(String(params.source.refId)) },
          generatedBy: this.who(params.actor),
          generatedAt: new Date(),
          issuedAt: new Date(),
        });
        await this.logAction({
          letterId: letter._id,
          letterNumber,
          employeeId: employee._id,
          employeeName: employee.name,
          action: 'generated',
          performedBy: this.who(params.actor),
          metadata: { letterType: template.letterType, source: params.source.module },
          ...params.meta,
        });
        return letter;
      } catch (err: any) {
        if (err?.code !== 11000 || attempt === 1) throw err;
      }
    }
    throw new BadRequestException('Could not allocate a letter number, please try again');
  }

  // Light summaries for showing letter chips next to the records that raised them.
  async getLettersBySource(refIds: any[]) {
    const ids = refIds.filter((x) => x && Types.ObjectId.isValid(String(x))).map((x) => new Types.ObjectId(String(x)));
    if (!ids.length) return [];
    return this.letterModel
      .find({ 'source.refId': { $in: ids }, status: { $ne: 'reissued' } }, { letterType: 1, letterNumber: 1, letterDate: 1, status: 1, version: 1, signedCopy: 1, source: 1, inputData: 1, createdAt: 1 })
      .sort({ createdAt: 1 })
      .lean();
  }

  // ---------------------------------------------------------------------------
  // Signed copy (employee signs the printed letter, HR scans and uploads it)
  // ---------------------------------------------------------------------------

  /** `skipAccess` is for callers that already authorised the user (asset module). */
  async setSignedCopy(id: string, file: { url: string; fileName?: string } | null, actor: Actor, meta?: ReqMeta, skipAccess = false) {
    let letter: EmployeeHrLetterDocument | null;
    if (skipAccess) {
      if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid letter id');
      letter = await this.letterModel.findById(id);
      if (!letter) throw new NotFoundException('HR letter not found');
    } else {
      letter = await this.loadLetterFor(actor, id);
    }
    if (file && !ISSUED_STATUSES.includes(letter.status)) {
      throw new BadRequestException('A signed copy can only be attached to the current issued letter');
    }
    const previous = letter.signedCopy?.url || '';
    letter.signedCopy = file
      ? { url: file.url, fileName: file.fileName || letter.fileName || 'signed-letter.pdf', uploadedAt: new Date(), uploadedBy: this.who(actor) as any }
      : null;
    letter.markModified('signedCopy');
    await letter.save();
    await this.logAction({
      letterId: letter._id,
      letterNumber: letter.letterNumber,
      employeeId: letter.employeeId,
      employeeName: letter.employeeName,
      action: file ? 'signed_uploaded' : 'signed_removed',
      performedBy: this.who(actor),
      metadata: { fileName: file?.fileName, replaced: !!(file && previous) },
      ...meta,
    });
    return letter;
  }

  // ---------------------------------------------------------------------------
  // Employee self-service
  // ---------------------------------------------------------------------------

  private myFilter(actor: Actor) {
    if (!Types.ObjectId.isValid(actor.id)) throw new ForbiddenException('Not authenticated');
    return { employeeId: new Types.ObjectId(actor.id), status: { $in: MY_STATUSES } };
  }

  async getMyLetters(actor: Actor) {
    return this.letterModel.find(this.myFilter(actor), MY_LIST_FIELDS).sort({ letterDate: -1, createdAt: -1 }).limit(200).lean();
  }

  async getMyLetter(id: string, actor: Actor) {
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid letter id');
    const letter: any = await this.letterModel.findOne({ _id: new Types.ObjectId(id), ...this.myFilter(actor) }, MY_HIDDEN_FIELDS).lean();
    if (!letter) throw new NotFoundException('Letter not found');
    // Once HR has uploaded the signed copy, that is the employee's copy: the
    // unsigned letter body and its file are not sent, only the title line.
    if (letter.signedCopy?.url) {
      const { letterMeta } = letter.contentSnapshot || {};
      return { ...letter, contentSnapshot: { letterMeta }, fileUrl: undefined, signedOnly: true };
    }
    return letter;
  }

  async logMyAction(id: string, action: string, actor: Actor, meta?: ReqMeta) {
    const letter = await this.getMyLetter(id, actor);
    await this.logAction({ letterId: letter._id, letterNumber: letter.letterNumber, employeeId: letter.employeeId, employeeName: letter.employeeName, action, performedBy: this.who(actor), metadata: { selfService: true }, ...meta });
  }

  // ---------------------------------------------------------------------------
  // Audit trail
  // ---------------------------------------------------------------------------

  async logAction(data: {
    letterId?: Types.ObjectId;
    letterNumber?: string;
    employeeId?: Types.ObjectId;
    employeeName?: string;
    action: string;
    performedBy: Who;
    metadata?: Record<string, any>;
    ip?: string;
    userAgent?: string;
  }) {
    try {
      await this.auditModel.create({
        letterId: data.letterId,
        letterNumber: data.letterNumber,
        employeeId: data.employeeId,
        employeeName: data.employeeName,
        action: data.action,
        performedBy: data.performedBy,
        metadata: data.metadata || {},
        ipAddress: data.ip || '',
        userAgent: data.userAgent || '',
      });
    } catch (err) {
      this.logger.error(`Failed to create audit log: ${(err as Error).message}`);
    }
  }

  async logClientAction(id: string, action: string, actor: Actor, meta?: ReqMeta) {
    const letter = await this.loadLetterFor(actor, id);
    await this.logAction({ letterId: letter._id, letterNumber: letter.letterNumber, employeeId: letter.employeeId, employeeName: letter.employeeName, action, performedBy: this.who(actor), ...meta });
  }

  async getAuditLogs(
    opts: { page?: number; limit?: number; search?: string; action?: string; startDate?: string; endDate?: string },
    actor: Actor,
  ) {
    const page = Math.max(1, opts.page || 1);
    const limit = Math.max(1, Math.min(100, opts.limit || 20));
    const filter: any = {};
    if (actor.scope === 'self') filter.employeeId = new Types.ObjectId(actor.id);
    else if (actor.scope === 'branch') {
      const ids = await this.employeeModel.find({ branches: { $in: actor.branches } }, { _id: 1 }).lean();
      filter.employeeId = { $in: ids.map((e) => e._id) };
    }
    if (opts.search) {
      const re = new RegExp(opts.search.trim(), 'i');
      filter.$or = [{ letterNumber: re }, { employeeName: re }, { action: re }, { 'performedBy.name': re }];
    }
    if (opts.action && opts.action !== 'all') filter.action = opts.action;
    if (opts.startDate || opts.endDate) {
      filter.createdAt = {};
      if (opts.startDate) filter.createdAt.$gte = new Date(`${opts.startDate}T00:00:00+06:00`);
      if (opts.endDate) filter.createdAt.$lte = new Date(`${opts.endDate}T23:59:59.999+06:00`);
    }
    const [items, total] = await Promise.all([
      this.auditModel.find(filter, { userAgent: 0 }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.auditModel.countDocuments(filter),
    ]);
    return {
      items,
      pagination: { currentPage: page, itemsPerPage: limit, totalItems: total, totalPages: Math.ceil(total / limit) || 1 },
    };
  }
}
