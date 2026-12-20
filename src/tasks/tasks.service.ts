import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';

const REVOKED_SESSION_RETENTION_DAYS = 7;

/**
 * Background housekeeping. On a long-running server (PM2) the jobs run in-process; with several
 * instances each one runs them, which is safe because every update is conditional. Serverless
 * functions (Vercel) are not running between requests, so there the same jobs are triggered by
 * Vercel Cron through TasksController.
 */
@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM, { name: 'refresh-session-cleanup', disabled: !!process.env.VERCEL })
  async scheduledPurgeRefreshSessions() {
    try {
      await this.purgeRefreshSessions();
    } catch (error) {
      this.logger.error('Refresh session cleanup failed', error instanceof Error ? error.stack : String(error));
    }
  }

  /** Every token refresh creates a session row; remove the dead ones. Returns how many were removed. */
  async purgeRefreshSessions() {
    const cutoff = new Date(Date.now() - REVOKED_SESSION_RETENTION_DAYS * 86_400_000);
    const { count } = await this.prisma.refreshSession.deleteMany({
      where: { OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { lt: cutoff } }] },
    });
    if (count) this.logger.log(`Removed ${count} expired or revoked refresh session(s)`);
    return count;
  }
}
