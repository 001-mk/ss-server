import { Controller, Get, Headers, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { createHash, timingSafeEqual } from 'crypto';
import { TasksService } from './tasks.service';

function sameSecret(given: string, expected: string) {
  // Hash both sides so the comparison takes the same time whatever the lengths.
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Entry points for scheduled jobs on serverless hosting. Vercel Cron (see vercel.json) calls them
 * with "Authorization: Bearer <CRON_SECRET>". Without CRON_SECRET the routes do not exist.
 */
@ApiExcludeController()
@SkipThrottle()
@Controller('tasks')
export class TasksController {
  constructor(
    private readonly tasks: TasksService,
    private readonly config: ConfigService,
  ) {}

  private authorize(authorization: string | undefined) {
    const secret = this.config.get<string>('CRON_SECRET');
    if (!secret) throw new NotFoundException();
    if (!authorization || !sameSecret(authorization, `Bearer ${secret}`)) throw new UnauthorizedException();
  }

  @Get('cleanup-sessions')
  async cleanupSessions(@Headers('authorization') authorization?: string) {
    this.authorize(authorization);
    const removed = await this.tasks.purgeRefreshSessions();
    return { ok: true, removed };
  }
}
