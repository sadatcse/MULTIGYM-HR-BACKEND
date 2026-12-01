import { Module } from '@nestjs/common';
import { TaskModule } from '../task/task.module';
import { AccountabilityModule } from '../accountability/accountability.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { HrLetterModule } from '../hr-letter/hr-letter.module';
import { CronController } from './cron.controller';

@Module({
  imports: [TaskModule, AccountabilityModule, AttendanceModule, HrLetterModule],
  controllers: [CronController],
})
export class CronModule {}
