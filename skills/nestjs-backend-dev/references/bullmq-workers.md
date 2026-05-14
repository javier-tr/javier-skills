# BullMQ Workers — NestJS Patterns

## Why BullMQ over Bull v3

- Bull v3 is unmaintained — BullMQ is the successor
- `@nestjs/bullmq` is the official NestJS wrapper
- Better TypeScript support, Redis Streams under the hood
- `WorkerHost` base class simplifies processor boilerplate

## Installation

```bash
npm install @nestjs/bullmq bullmq ioredis
```

---

## Root Configuration (AppModule)

```typescript
// app.module.ts
import { BullModule } from '@nestjs/bullmq';

@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.get('REDIS_HOST', 'localhost'),
          port: config.get<number>('REDIS_PORT', 6379),
          password: config.get('REDIS_PASSWORD'),
        },
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: { count: 200 },
          removeOnFail: { count: 500 },
        },
      }),
      inject: [ConfigService],
    }),
  ],
})
export class AppModule {}
```

---

## Feature Module Setup

```typescript
// email/email.module.ts
import { BullModule } from '@nestjs/bullmq';

@Module({
  imports: [
    BullModule.forFeature({ name: 'email' }),
  ],
  providers: [EmailQueue, EmailProcessor],
  exports: [EmailQueue],
})
export class EmailModule {}
```

---

## Queue (Producer)

```typescript
// email/email.queue.ts
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

export const EMAIL_QUEUE = 'email';

@Injectable()
export class EmailQueue {
  constructor(@InjectQueue(EMAIL_QUEUE) private queue: Queue) {}

  async sendWelcome(userId: string, email: string) {
    return this.queue.add(
      'welcome',
      { userId, email },
      {
        attempts: 5,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 100,
      },
    );
  }

  async sendPasswordReset(email: string, token: string) {
    return this.queue.add(
      'password-reset',
      { email, token },
      {
        attempts: 3,
        delay: 0,                     // immediate
        priority: 1,                   // high priority
        removeOnComplete: true,
        removeOnFail: false,           // keep failed for inspection
      },
    );
  }

  async scheduleDigest(userId: string, sendAt: Date) {
    const delay = sendAt.getTime() - Date.now();
    return this.queue.add('digest', { userId }, { delay });
  }

  // Bulk add for efficiency
  async sendBulkNotifications(notifications: NotificationJob[]) {
    return this.queue.addBulk(
      notifications.map(n => ({
        name: 'notification',
        data: n,
        opts: { attempts: 3 },
      })),
    );
  }
}
```

---

## Processor (Consumer / Worker)

```typescript
// email/email.processor.ts
import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job } from 'bullmq';

@Processor('email', {
  concurrency: 5,                    // process 5 jobs simultaneously
  limiter: { max: 100, duration: 60_000 }, // 100 jobs/min rate limit
})
export class EmailProcessor extends WorkerHost {
  constructor(private readonly mailerService: MailerService) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case 'welcome':
        return this.handleWelcome(job);
      case 'password-reset':
        return this.handlePasswordReset(job);
      case 'digest':
        return this.handleDigest(job);
      default:
        throw new Error(`Unknown job: ${job.name}`);
    }
  }

  private async handleWelcome(job: Job<{ userId: string; email: string }>) {
    await job.updateProgress(10);
    const user = await this.usersService.findById(job.data.userId);
    await job.updateProgress(50);
    await this.mailerService.sendWelcome(user);
    await job.updateProgress(100);
  }

  private async handlePasswordReset(job: Job<{ email: string; token: string }>) {
    await this.mailerService.sendPasswordReset(job.data.email, job.data.token);
  }

  private async handleDigest(job: Job<{ userId: string }>) {
    const digest = await this.digestService.buildFor(job.data.userId);
    await this.mailerService.sendDigest(job.data.userId, digest);
  }

  // Lifecycle hooks
  @OnWorkerEvent('completed')
  onCompleted(job: Job) {
    console.log(`Job ${job.id} (${job.name}) completed`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, error: Error) {
    console.error(`Job ${job.id} (${job.name}) failed [attempt ${job.attemptsMade}]:`, error.message);
    // Alert on final failure
    if (job.attemptsMade >= (job.opts.attempts ?? 3)) {
      this.alertingService.notifyJobDead(job);
    }
  }

  @OnWorkerEvent('stalled')
  onStalled(jobId: string) {
    console.warn(`Job ${jobId} stalled — worker may have crashed`);
  }
}
```

---

## Job Options Reference

```typescript
const opts: JobsOptions = {
  // Retry
  attempts: 3,
  backoff: {
    type: 'exponential', // or 'fixed'
    delay: 1000,         // ms — exponential: 1s, 2s, 4s
  },

  // Scheduling
  delay: 5000,           // wait 5s before first attempt
  priority: 1,           // lower = higher priority (default 0)

  // Cleanup
  removeOnComplete: { count: 100 },        // keep last 100 successful
  removeOnFail: { count: 500, age: 86400 }, // keep 500 or 24h, whichever first

  // Deduplication
  jobId: `welcome:${userId}`,              // skip if same ID already queued

  // Repeat (cron jobs)
  repeat: { cron: '0 9 * * 1' },          // every Monday 9am
};
```

---

## Repeatable Jobs (Cron)

```typescript
@Injectable()
export class DigestQueue {
  constructor(@InjectQueue('digest') private queue: Queue) {}

  async scheduleWeeklyDigest() {
    await this.queue.add(
      'weekly',
      {},
      { repeat: { cron: '0 9 * * 1' } }, // Monday 9am
    );
  }

  async removeWeeklyDigest() {
    await this.queue.removeRepeatable('weekly', { cron: '0 9 * * 1' });
  }
}
```

---

## Dead-Letter / Failed Job Handling

BullMQ keeps failed jobs in `{queue}:failed`. Query and retry:

```typescript
// Admin service for failed jobs
@Injectable()
export class QueueAdminService {
  constructor(@InjectQueue('email') private emailQueue: Queue) {}

  async getFailedJobs(start = 0, end = 50) {
    return this.emailQueue.getFailed(start, end);
  }

  async retryFailed() {
    const failed = await this.emailQueue.getFailed(0, 100);
    await Promise.all(failed.map(job => job.retry()));
  }

  async getQueueMetrics() {
    return {
      waiting: await this.emailQueue.getWaitingCount(),
      active: await this.emailQueue.getActiveCount(),
      completed: await this.emailQueue.getCompletedCount(),
      failed: await this.emailQueue.getFailedCount(),
      delayed: await this.emailQueue.getDelayedCount(),
    };
  }
}
```

---

## Testing Workers

Mock the queue in service tests:

```typescript
describe('EmailQueue', () => {
  let emailQueue: EmailQueue;
  let mockQueue: jest.Mocked<Queue>;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        EmailQueue,
        {
          provide: getQueueToken('email'),
          useValue: { add: jest.fn(), addBulk: jest.fn() },
        },
      ],
    }).compile();

    emailQueue = module.get(EmailQueue);
    mockQueue = module.get(getQueueToken('email'));
  });

  it('enqueues welcome job with retry options', async () => {
    await emailQueue.sendWelcome('user1', 'user@test.com');

    expect(mockQueue.add).toHaveBeenCalledWith(
      'welcome',
      { userId: 'user1', email: 'user@test.com' },
      expect.objectContaining({ attempts: 5 }),
    );
  });
});
```

Test the processor directly (no queue needed):

```typescript
describe('EmailProcessor', () => {
  let processor: EmailProcessor;
  let mailerService: jest.Mocked<MailerService>;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        EmailProcessor,
        { provide: MailerService, useValue: { sendWelcome: jest.fn() } },
      ],
    }).compile();

    processor = module.get(EmailProcessor);
    mailerService = module.get(MailerService);
  });

  it('processes welcome job', async () => {
    const job = { name: 'welcome', data: { userId: '1', email: 'a@b.com' }, updateProgress: jest.fn() } as unknown as Job;
    await processor.process(job);
    expect(mailerService.sendWelcome).toHaveBeenCalled();
  });
});
```

---

## Common BullMQ Mistakes

| Mistake | Fix |
|---------|-----|
| Using `@nestjs/bull` (old) | Use `@nestjs/bullmq` |
| No `removeOnComplete`/`removeOnFail` | Redis grows unbounded — always set |
| `processor.process()` returns without await | All async ops must be awaited — uncaught promise = silent failure |
| No `@OnWorkerEvent('failed')` | Log or alert on job failure — silent failures are invisible |
| Not extending `WorkerHost` | Extend it — handles worker lifecycle for you |
| Hardcoded queue name strings | Export `const QUEUE_NAME = 'email'` and reference everywhere |
| Not setting `concurrency` | Default is 1 — set based on job type (IO-bound: 5–20, CPU-bound: 1–2) |
