import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';

function controller(secret?: string) {
  const purge = jest.fn().mockResolvedValue(3);
  const tasks = { purgeRefreshSessions: purge } as unknown as TasksService;
  const config = { get: () => secret } as unknown as ConfigService;
  return { purge, ctrl: new TasksController(tasks, config) };
}

describe('TasksController', () => {
  it('hides the route when CRON_SECRET is not configured', async () => {
    const { ctrl, purge } = controller(undefined);
    await expect(ctrl.cleanupSessions('Bearer anything')).rejects.toBeInstanceOf(NotFoundException);
    expect(purge).not.toHaveBeenCalled();
  });

  it('rejects a missing or wrong secret', async () => {
    const { ctrl, purge } = controller('s3cret-value-for-cron-jobs');
    await expect(ctrl.cleanupSessions(undefined)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(ctrl.cleanupSessions('Bearer wrong')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(purge).not.toHaveBeenCalled();
  });

  it('runs the cleanup with the right secret', async () => {
    const { ctrl } = controller('s3cret-value-for-cron-jobs');
    await expect(ctrl.cleanupSessions('Bearer s3cret-value-for-cron-jobs')).resolves.toEqual({ ok: true, removed: 3 });
  });
});
