import 'colors';
import { MiddlewareConsumer, Module, NestModule, OnModuleInit } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { InjectConnection, MongooseModule } from '@nestjs/mongoose';
import { JwtModule } from '@nestjs/jwt';
import { Connection } from 'mongoose';
import { AppController } from './app.controller';
import { EmployeeModule } from './modules/user/user.module';
import { VendorModule } from './modules/vendor/vendor.module';
import { VendorCategoryModule } from './modules/vendor-category/vendor-category.module';
import { ProductCategoryModule } from './modules/product-category/product-category.module';
import { TransactionLogModule } from './modules/transaction-log/transaction-log.module';
import {
  TransactionLog,
  TransactionLogSchema,
} from './modules/transaction-log/schemas/transaction-log.schema';
import { TransactionLoggerMiddleware } from './common/middleware/transaction-logger.middleware';
import { sanitizeRequest } from './common/helpers/sanitize.helper';
import { RolePermissionModule } from './modules/role-permission/role-permission.module';
import { DepartmentModule } from './modules/department/department.module';
import { RoleModule } from './modules/role/role.module';
import { BranchModule } from './modules/branch/branch.module';
import { JobPositionModule } from './modules/job-position/job-position.module';
import { ShiftModule } from './modules/shift/shift.module';
import { SettingModule } from './modules/setting/setting.module';
import { GymCalendarModule } from './modules/gym-calendar/gym-calendar.module';
import { ChatModule } from './modules/chat/chat.module';
import { UploadModule } from './modules/upload/upload.module';
import { AssetTypeModule } from './modules/asset-type/asset-type.module';
import { AssetLocationModule } from './modules/asset-location/asset-location.module';
import { GymAssetModule } from './modules/gym-asset/gym-asset.module';
import { AssetModule } from './modules/asset/asset.module';
import { AssetAssignmentModule } from './modules/asset-assignment/asset-assignment.module';
import { AssetTransactionModule } from './modules/asset-transaction/asset-transaction.module';

// 7 New HR Enterprise Modules
import { LeaveTypeModule } from './modules/leave-type/leave-type.module';
import { WorkScheduleModule } from './modules/work-schedule/work-schedule.module';
import { LatePolicyModule } from './modules/late-policy/late-policy.module';
import { AdvancePolicyModule } from './modules/advance-policy/advance-policy.module';
import { ProxyDutyModule } from './modules/proxy-duty/proxy-duty.module';
import { OvertimeModule } from './modules/overtime/overtime.module';
import { BonusPolicyModule } from './modules/bonus-policy/bonus-policy.module';
import { NoticeModule } from './modules/notice/notice.module';
import { TaskModule } from './modules/task/task.module';
import { AccountabilityModule } from './modules/accountability/accountability.module';
import { ManagementPersonModule } from './modules/management-person/management-person.module';
import { MaintenanceModule } from './modules/maintenance/maintenance.module';
import { CronModule } from './modules/cron/cron.module';
import { HrLetterModule } from './modules/hr-letter/hr-letter.module';

// HR operations modules: config/scoping, career history, attendance &
// devices, duty roster, leave workflow, payroll, requisitions, discipline
// and the combined HR dashboard.
import { HrConfigModule } from './modules/hr-config/hr-config.module';
import { PushModule } from './modules/push/push.module';
import { EmployeeHistoryModule } from './modules/employee-history/employee-history.module';
import { RosterModule } from './modules/roster/roster.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { LeaveModule } from './modules/leave/leave.module';
import { PayrollModule } from './modules/payroll/payroll.module';
import { PayrollPolicyModule } from './modules/payroll-policy/payroll-policy.module';
import { DutyOvertimeModule } from './modules/duty-overtime/duty-overtime.module';
import { DutyPlanModule } from './modules/duty-plan/duty-plan.module';
import { RequisitionModule } from './modules/requisition/requisition.module';
import { DisciplineModule } from './modules/discipline/discipline.module';
import { HrDashboardModule } from './modules/hr-dashboard/hr-dashboard.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        uri: config.get<string>('MONGO_URI'),
      }),
    }),
    JwtModule.registerAsync({
      global: true,
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: '24h' },
      }),
    }),
    MongooseModule.forFeature([{ name: TransactionLog.name, schema: TransactionLogSchema }]),
    EmployeeModule,
    VendorModule,
    VendorCategoryModule,
    ProductCategoryModule,
    TransactionLogModule,
    RolePermissionModule,
    DepartmentModule,
    RoleModule,
    BranchModule,
    JobPositionModule,
    ShiftModule,
    SettingModule,
    GymCalendarModule,
    ChatModule,
    UploadModule,
    AssetTypeModule,
    AssetLocationModule,
    GymAssetModule,
    AssetModule,
    AssetAssignmentModule,
    AssetTransactionModule,
    LeaveTypeModule,
    WorkScheduleModule,
    LatePolicyModule,
    AdvancePolicyModule,
    ProxyDutyModule,
    OvertimeModule,
    BonusPolicyModule,
    NoticeModule,
    TaskModule,
    AccountabilityModule,
    ManagementPersonModule,
    MaintenanceModule,
    CronModule,
    HrLetterModule,
    HrConfigModule,
    PushModule,
    EmployeeHistoryModule,
    RosterModule,
    AttendanceModule,
    LeaveModule,
    PayrollModule,
    PayrollPolicyModule,
    DutyOvertimeModule,
    DutyPlanModule,
    RequisitionModule,
    DisciplineModule,
    HrDashboardModule,
  ],
  controllers: [AppController],
  providers: [TransactionLoggerMiddleware],
})
export class AppModule implements NestModule, OnModuleInit {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  onModuleInit() {
    console.log(
      `MongoDB connected successfully to cluster database: ${this.connection.name}`.cyan.bold,
    );
  }

  configure(consumer: MiddlewareConsumer) {
    consumer.apply(sanitizeRequest, TransactionLoggerMiddleware).forRoutes('*');
  }
}
