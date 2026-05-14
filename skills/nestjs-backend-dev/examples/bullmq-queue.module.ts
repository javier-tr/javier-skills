// Full BullMQ module setup — email queue example
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue, Job } from 'bullmq';

// ─── Queue name constant ───────────────────────────────────────────────────────
export const EMAIL_QUEUE = 'email';

// ─── Producer ─────────────────────────────────────────────────────────────────
@Injectable()
export class EmailQueue {
  constructor(@InjectQueue(EMAIL_QUEUE) private queue: Queue) {}

  async sendWelcome(userId: string, email: string) {
    return this.queue.add(
      'welcome',
      { userId, email },
      { attempts: 5, backoff: { type: 'exponential', delay: 2000 } },
    );
  }

  async sendPasswordReset(email: string, token: string) {
    return this.queue.add(
      'password-reset',
      { email, token },
      { attempts: 3, priority: 1, removeOnComplete: true },
    );
  }

  async scheduleDigest(userId: string, sendAt: Date) {
    const delay = sendAt.getTime() - Date.now();
    return this.queue.add('digest', { userId }, { delay });
  }
}

// ─── Processor ────────────────────────────────────────────────────────────────
@Processor(EMAIL_QUEUE, { concurrency: 5 })
export class EmailProcessor extends WorkerHost {
  constructor(private readonly mailerService: MailerService) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case 'welcome':
        await this.mailerService.sendWelcome(job.data);
        break;
      case 'password-reset':
        await this.mailerService.sendPasswordReset(job.data);
        break;
      case 'digest':
        await this.mailerService.sendDigest(job.data.userId);
        break;
      default:
        throw new Error(`Unknown job name: ${job.name}`);
    }
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job) {
    console.log(`[${EMAIL_QUEUE}] Job ${job.id} (${job.name}) completed`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, error: Error) {
    console.error(
      `[${EMAIL_QUEUE}] Job ${job.id} (${job.name}) failed [attempt ${job.attemptsMade}/${job.opts.attempts}]:`,
      error.message,
    );
  }
}

// ─── Module ───────────────────────────────────────────────────────────────────
@Module({
  imports: [
    BullModule.forFeature({ name: EMAIL_QUEUE }),
  ],
  providers: [EmailQueue, EmailProcessor],
  exports: [EmailQueue],
})
export class EmailModule {}

// ─── AppModule root registration (goes in app.module.ts) ─────────────────────
// BullModule.forRootAsync({
//   imports: [ConfigModule],
//   useFactory: (config: ConfigService) => ({
//     connection: {
//       host: config.get('REDIS_HOST', 'localhost'),
//       port: config.get<number>('REDIS_PORT', 6379),
//       password: config.get('REDIS_PASSWORD'),
//     },
//     defaultJobOptions: {
//       removeOnComplete: { count: 200 },
//       removeOnFail: { count: 500 },
//     },
//   }),
//   inject: [ConfigService],
// }),
