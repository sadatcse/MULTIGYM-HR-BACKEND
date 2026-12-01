import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Employee, EmployeeDocument } from '../user/schemas/employee.schema';

export type PushMessage = { title: string; body: string; data?: Record<string, any> };

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const TOKEN_RE = /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/;

/**
 * Mobile push notifications through the Expo push service. The app registers
 * each device's Expo push token on the employee (pushTokens); tokens Expo
 * reports as no longer registered are removed. Failures are logged, never
 * thrown, so a push problem can't break the action that triggered it.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);

  constructor(@InjectModel(Employee.name) private readonly employeeModel: Model<EmployeeDocument>) {}

  isValidToken(token: string) {
    return TOKEN_RE.test(String(token || ''));
  }

  async addToken(employeeId: string, token: string) {
    if (!this.isValidToken(token)) return false;
    // A device belongs to one signed-in employee at a time.
    await this.employeeModel.updateMany({ pushTokens: token, _id: { $ne: new Types.ObjectId(employeeId) } }, { $pull: { pushTokens: token } });
    await this.employeeModel.updateOne({ _id: new Types.ObjectId(employeeId) }, { $addToSet: { pushTokens: token } });
    return true;
  }

  async removeToken(employeeId: string, token: string) {
    await this.employeeModel.updateOne({ _id: new Types.ObjectId(employeeId) }, { $pull: { pushTokens: token } });
  }

  async sendToEmployees(employeeIds: Array<string | Types.ObjectId>, msg: PushMessage) {
    const ids = employeeIds.filter(Boolean).map((id) => new Types.ObjectId(String(id)));
    if (!ids.length) return { sent: 0 };
    const people = await this.employeeModel.find({ _id: { $in: ids } }, { pushTokens: 1 }).lean();
    const tokens = [...new Set(people.flatMap((p: any) => p.pushTokens || []))].filter((t) => this.isValidToken(t));
    return this.sendToTokens(tokens, msg);
  }

  async sendToTokens(tokens: string[], msg: PushMessage) {
    let sent = 0;
    for (let i = 0; i < tokens.length; i += 100) {
      const batch = tokens.slice(i, i + 100);
      const body = batch.map((to) => ({ to, title: msg.title, body: msg.body, data: msg.data || {}, sound: 'default', channelId: 'default', priority: 'high' }));
      try {
        const res = await fetch(EXPO_PUSH_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(body),
        });
        const json: any = await res.json().catch(() => ({}));
        if (!res.ok) {
          this.logger.warn(`Expo push failed (${res.status}): ${JSON.stringify(json?.errors || json).slice(0, 300)}`);
          continue;
        }
        const tickets: any[] = json?.data || [];
        const dead = batch.filter((_, k) => tickets[k]?.status === 'error' && tickets[k]?.details?.error === 'DeviceNotRegistered');
        sent += tickets.filter((t) => t?.status === 'ok').length;
        if (dead.length) await this.employeeModel.updateMany({ pushTokens: { $in: dead } }, { $pull: { pushTokens: { $in: dead } } });
      } catch (e) {
        this.logger.warn(`Expo push request error: ${(e as Error).message}`);
      }
    }
    return { sent };
  }
}
