---
name: nestjs-backend-dev
description: >
  This skill should be used when working on NestJS 10+ backend projects — including
  creating modules, providers, controllers, guards, interceptors, or pipes; adding
  Socket.IO gateways with namespaces; implementing BullMQ job queues and workers;
  writing Jest unit tests with mocked providers; testing WebSocket gateways; or
  debugging NestJS dependency injection, lifecycle hooks, or module boundaries.
  Trigger on: @WebSocketGateway, @InjectQueue, BullMQ, socket.io namespace, WsGuard,
  TestingModule, createMock, NestJS unit test, gateway test, Mongoose schema,
  TypeORM entity, Prisma service, brujulo-api, brujulo-ws, or any NestJS-specific concern.
---

# NestJS Backend Senior Dev

## Stack

- **NestJS 10+** — modules, providers, DI, guards, interceptors, pipes
- **Socket.IO** (`brujulo-ws`) — namespace-based gateways, JWT handshake auth
- **BullMQ** — Redis-backed job queues, `@Processor`, retry strategies
- **ODM/ORM** — Mongoose (MongoDB), TypeORM (Postgres), Prisma (Postgres)
- **Jest** — unit tests via `TestingModule`, mock providers

---

## Module Design — Non-Negotiable Rules

Every domain (users, orders, chat…) owns its own module. Cross-module access is via imports only — never reach into another module's providers directly.

```typescript
@Module({
  imports: [MongooseModule.forFeature([{ name: User.name, schema: UserSchema }])],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService], // only export what other modules need
})
export class UsersModule {}
```

**Shared providers** (config, auth, cache) → `SharedModule` with `@Global()`, imported once in `AppModule`.

---

## Providers & DI

```typescript
// Service — always @Injectable()
@Injectable()
export class OrdersService {
  constructor(
    @InjectModel(Order.name) private orderModel: Model<Order>, // Mongoose
    private readonly configService: ConfigService,
  ) {}
}

// Async factory provider — for config-dependent setup
{
  provide: 'REDIS_CLIENT',
  useFactory: (config: ConfigService) =>
    new Redis({ host: config.get('REDIS_HOST') }),
  inject: [ConfigService],
}
```

---

## Guards, Interceptors, Pipes

Always apply at the right scope — method > controller > global.

```typescript
// HTTP Guard
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {}

// Apply
@UseGuards(JwtAuthGuard)
@Get('profile')
getProfile(@Request() req) { return req.user; }

// Global pipe (in main.ts)
app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
```

---

## Socket.IO Gateways — Namespaces

`brujulo-ws` uses one gateway per feature namespace. See **`references/socket-gateway-patterns.md`** for complete patterns.

```typescript
@WebSocketGateway({ namespace: '/chat', cors: { origin: '*' } })
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Namespace;

  handleConnection(client: Socket) {
    const userId = client.handshake.auth?.userId;
    if (!userId) { client.disconnect(); return; }
    client.join(`user:${userId}`);
  }

  @SubscribeMessage('send-message')
  async handleMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() dto: SendMessageDto,
  ): Promise<WsResponse<MessageDto>> {
    const msg = await this.chatService.create(dto);
    this.server.to(`room:${dto.roomId}`).emit('new-message', msg);
    return { event: 'message-sent', data: msg };
  }

  handleDisconnect(client: Socket) {
    client.rooms.forEach(room => client.leave(room));
  }
}
```

**JWT auth on handshake** — validate in `handleConnection`, disconnect on failure. Details in **`references/socket-gateway-patterns.md`**.

---

## BullMQ Workers

NestJS recommends BullMQ (`@nestjs/bullmq`) over Bull v3. See **`references/bullmq-workers.md`** for full setup.

```bash
npm install @nestjs/bullmq bullmq ioredis
```

```typescript
// Register queue in module
@Module({
  imports: [
    BullModule.forFeature({ name: 'email' }),
  ],
  providers: [EmailQueue, EmailProcessor],
})
export class EmailModule {}

// Enqueue a job
@Injectable()
export class EmailQueue {
  constructor(@InjectQueue('email') private queue: Queue) {}

  async sendWelcome(userId: string) {
    await this.queue.add('welcome', { userId }, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: 100,
      removeOnFail: 500,
    });
  }
}

// Process jobs
@Processor('email')
export class EmailProcessor extends WorkerHost {
  async process(job: Job): Promise<void> {
    if (job.name === 'welcome') {
      await this.mailerService.sendWelcome(job.data.userId);
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, error: Error) {
    console.error(`Job ${job.id} failed:`, error.message);
  }
}
```

Register Redis in `AppModule`:

```typescript
BullModule.forRootAsync({
  useFactory: (config: ConfigService) => ({
    connection: { host: config.get('REDIS_HOST'), port: 6379 },
  }),
  inject: [ConfigService],
})
```

---

## Jest Unit Testing

Use `Test.createTestingModule()` — never instantiate classes with `new`. See **`references/testing-patterns.md`** for mock strategies per ORM and gateway testing.

```typescript
describe('OrdersService', () => {
  let service: OrdersService;
  let orderModel: Model<Order>;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        OrdersService,
        {
          provide: getModelToken(Order.name),
          useValue: {
            find: jest.fn(),
            findById: jest.fn(),
            create: jest.fn(),
            findByIdAndUpdate: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get(OrdersService);
    orderModel = module.get(getModelToken(Order.name));
  });

  it('returns orders for user', async () => {
    const mockOrders = [{ _id: '1', userId: 'u1' }];
    (orderModel.find as jest.Mock).mockResolvedValue(mockOrders);

    const result = await service.findByUser('u1');

    expect(orderModel.find).toHaveBeenCalledWith({ userId: 'u1' });
    expect(result).toEqual(mockOrders);
  });
});
```

**Key rule**: mock at the boundary — `getModelToken`, `getRepositoryToken`, `PrismaService`, external HTTP clients. Never mock internal services between methods of the same class.

---

## Mongoose Schema Patterns

```typescript
@Schema({ timestamps: true })
export class Order extends Document {
  @Prop({ required: true }) userId: string;
  @Prop({ type: String, enum: OrderStatus, default: OrderStatus.CREATED })
  status: OrderStatus;
  @Prop({ type: [{ type: Types.ObjectId, ref: 'Product' }] }) products: Types.ObjectId[];
}

export const OrderSchema = SchemaFactory.createForClass(Order);
```

---

## TypeORM Entity Patterns

```typescript
@Entity('orders')
export class OrderEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() userId: string;
  @Column({ type: 'enum', enum: OrderStatus, default: OrderStatus.CREATED })
  status: OrderStatus;
  @CreateDateColumn() createdAt: Date;
  @ManyToOne(() => UserEntity, user => user.orders) user: UserEntity;
}
```

---

## Prisma Service Pattern

```typescript
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  async onModuleInit() { await this.$connect(); }
}
```

Inject as a standard provider — `PrismaService` is the mock target in tests.

---

## Common Mistakes to Avoid

| Mistake | Fix |
|---------|-----|
| `new ServiceClass()` in tests | Use `TestingModule` + `module.get()` |
| Mocking internal class methods | Mock at the ORM/external boundary only |
| `@Global()` on feature modules | Only for truly shared infra (auth, config, cache) |
| Forgetting `exports` in shared modules | Export everything that other modules need |
| Socket.IO emit without namespace ref | Use `this.server` (the `Namespace` instance), not `client.broadcast` for room-wide events |
| BullMQ job without `attempts` | Always set retry options for production jobs |
| Missing `removeOnComplete`/`removeOnFail` | Redis will grow unbounded without these |
| Gateway without `handleDisconnect` cleanup | Clients leave rooms on disconnect — always implement |

---

## Additional Resources

### Reference Files

- **`references/socket-gateway-patterns.md`** — namespace setup, JWT auth guard, room management, CORS, error handling
- **`references/bullmq-workers.md`** — full BullMQ module setup, job options, dead-letter, rate limiting, testing workers
- **`references/testing-patterns.md`** — mock strategies for Mongoose/TypeORM/Prisma, controller tests, guard tests, gateway tests

### Examples

- **`examples/namespace-gateway.ts`** — complete gateway with JWT auth
- **`examples/bullmq-queue.module.ts`** — full queue module with processor
- **`examples/unit-test.spec.ts`** — service unit test with Mongoose mock
- **`examples/gateway-test.spec.ts`** — gateway integration test with socket.io-client
