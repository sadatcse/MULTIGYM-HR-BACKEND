import { Body, Controller, Delete, Global, Module, Post, Req, UseGuards } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { Employee, EmployeeSchema } from '../user/schemas/employee.schema';
import { PushService } from './push.service';

class PushTokenDto {
  @IsString()
  @MaxLength(200)
  token: string;
}

// The mobile app registers its Expo push token after sign-in and removes it
// on sign-out.
@Controller('push')
@UseGuards(JwtAuthGuard)
export class PushController {
  constructor(private readonly push: PushService) {}

  @Post('token')
  async register(@Body() dto: PushTokenDto, @Req() req: any) {
    const ok = await this.push.addToken(req.user?.id, dto.token);
    return { success: ok };
  }

  @Delete('token')
  async unregister(@Body() dto: PushTokenDto, @Req() req: any) {
    await this.push.removeToken(req.user?.id, dto.token);
    return { success: true };
  }
}

// Global so any feature (HR letters, tasks …) can notify phones.
@Global()
@Module({
  imports: [MongooseModule.forFeature([{ name: Employee.name, schema: EmployeeSchema }])],
  controllers: [PushController],
  providers: [PushService],
  exports: [PushService],
})
export class PushModule {}
