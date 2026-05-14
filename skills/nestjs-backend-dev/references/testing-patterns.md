# Jest Testing Patterns — NestJS

## Core Principle

Every test uses `Test.createTestingModule()`. Never instantiate with `new`. The testing module replicates NestJS DI — providers are resolved the same way as production.

---

## Basic Service Test Structure

```typescript
describe('UsersService', () => {
  let service: UsersService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        // mock every dependency
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  afterEach(() => jest.clearAllMocks());
});
```

---

## Mocking Mongoose Models

```typescript
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User } from './user.schema';

// Create a factory for common model mock
const createModelMock = () => ({
  find: jest.fn(),
  findOne: jest.fn(),
  findById: jest.fn(),
  findByIdAndUpdate: jest.fn(),
  findByIdAndDelete: jest.fn(),
  create: jest.fn(),
  countDocuments: jest.fn(),
  aggregate: jest.fn(),
  // Chainable methods
  exec: jest.fn(),
  lean: jest.fn().mockReturnThis(),
  sort: jest.fn().mockReturnThis(),
  skip: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  populate: jest.fn().mockReturnThis(),
  select: jest.fn().mockReturnThis(),
});

describe('UsersService', () => {
  let service: UsersService;
  let userModel: jest.Mocked<Model<User>>;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        UsersService,
        {
          provide: getModelToken(User.name),
          useValue: createModelMock(),
        },
      ],
    }).compile();

    service = module.get(UsersService);
    userModel = module.get(getModelToken(User.name));
  });

  it('finds user by id', async () => {
    const mockUser = { _id: 'abc', email: 'test@test.com' };
    userModel.findById.mockResolvedValue(mockUser);

    const result = await service.findById('abc');

    expect(userModel.findById).toHaveBeenCalledWith('abc');
    expect(result).toEqual(mockUser);
  });

  it('throws NotFoundException when user not found', async () => {
    userModel.findById.mockResolvedValue(null);

    await expect(service.findById('nonexistent')).rejects.toThrow(NotFoundException);
  });

  it('creates user', async () => {
    const dto = { email: 'new@test.com', password: 'hash' };
    const mockUser = { _id: 'new1', ...dto };
    userModel.create.mockResolvedValue(mockUser as any);

    const result = await service.create(dto);

    expect(userModel.create).toHaveBeenCalledWith(dto);
    expect(result).toEqual(mockUser);
  });
});
```

---

## Mocking TypeORM Repositories

```typescript
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OrderEntity } from './order.entity';

const createRepositoryMock = <T>(): jest.Mocked<Partial<Repository<T>>> => ({
  find: jest.fn(),
  findOne: jest.fn(),
  findOneBy: jest.fn(),
  save: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
  count: jest.fn(),
  createQueryBuilder: jest.fn(() => ({
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getMany: jest.fn(),
    getOne: jest.fn(),
    getCount: jest.fn(),
  })),
});

describe('OrdersService', () => {
  let service: OrdersService;
  let repo: jest.Mocked<Repository<OrderEntity>>;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        OrdersService,
        {
          provide: getRepositoryToken(OrderEntity),
          useValue: createRepositoryMock<OrderEntity>(),
        },
      ],
    }).compile();

    service = module.get(OrdersService);
    repo = module.get(getRepositoryToken(OrderEntity));
  });

  it('finds orders by user', async () => {
    const orders = [{ id: '1', userId: 'u1' }] as OrderEntity[];
    repo.find.mockResolvedValue(orders);

    const result = await service.findByUser('u1');

    expect(repo.find).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    expect(result).toEqual(orders);
  });
});
```

---

## Mocking Prisma

```typescript
import { PrismaService } from '../prisma/prisma.service';

const createPrismaMock = () => ({
  user: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    count: jest.fn(),
  },
  order: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  $transaction: jest.fn(),
  $connect: jest.fn(),
  $disconnect: jest.fn(),
});

describe('UsersService (Prisma)', () => {
  let service: UsersService;
  let prisma: ReturnType<typeof createPrismaMock>;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: createPrismaMock() },
      ],
    }).compile();

    service = module.get(UsersService);
    prisma = module.get(PrismaService);
  });

  it('finds user by email', async () => {
    const mockUser = { id: '1', email: 'a@b.com' };
    prisma.user.findUnique.mockResolvedValue(mockUser);

    const result = await service.findByEmail('a@b.com');

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { email: 'a@b.com' },
    });
    expect(result).toEqual(mockUser);
  });
});
```

---

## Mocking External HTTP (HttpService)

```typescript
import { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import { AxiosResponse } from 'axios';

describe('ExternalApiService', () => {
  let service: ExternalApiService;
  let http: jest.Mocked<HttpService>;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        ExternalApiService,
        {
          provide: HttpService,
          useValue: { get: jest.fn(), post: jest.fn() },
        },
      ],
    }).compile();

    service = module.get(ExternalApiService);
    http = module.get(HttpService);
  });

  it('fetches data from external API', async () => {
    const mockData = { items: [{ id: 1 }] };
    const mockResponse: AxiosResponse = {
      data: mockData, status: 200, statusText: 'OK',
      headers: {}, config: {} as any,
    };
    http.get.mockReturnValue(of(mockResponse));

    const result = await service.fetchItems();

    expect(http.get).toHaveBeenCalledWith('https://api.example.com/items');
    expect(result).toEqual(mockData.items);
  });
});
```

---

## Testing Controllers

```typescript
describe('UsersController', () => {
  let controller: UsersController;
  let service: jest.Mocked<UsersService>;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        {
          provide: UsersService,
          useValue: { findById: jest.fn(), create: jest.fn(), update: jest.fn() },
        },
      ],
    }).compile();

    controller = module.get(UsersController);
    service = module.get(UsersService);
  });

  it('returns user by id', async () => {
    const mockUser = { id: '1', email: 'a@b.com' };
    service.findById.mockResolvedValue(mockUser as any);

    const result = await controller.findOne('1');

    expect(service.findById).toHaveBeenCalledWith('1');
    expect(result).toEqual(mockUser);
  });
});
```

---

## Testing Guards

```typescript
describe('JwtAuthGuard', () => {
  let guard: JwtAuthGuard;
  let jwtService: jest.Mocked<JwtService>;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        JwtAuthGuard,
        { provide: JwtService, useValue: { verify: jest.fn() } },
      ],
    }).compile();

    guard = module.get(JwtAuthGuard);
    jwtService = module.get(JwtService);
  });

  const mockContext = (token?: string): ExecutionContext => ({
    switchToHttp: () => ({
      getRequest: () => ({
        headers: { authorization: token ? `Bearer ${token}` : undefined },
      }),
    }),
  } as unknown as ExecutionContext);

  it('allows valid token', () => {
    jwtService.verify.mockReturnValue({ sub: 'u1', email: 'a@b.com' });
    expect(guard.canActivate(mockContext('valid-token'))).toBe(true);
  });

  it('throws UnauthorizedException on invalid token', () => {
    jwtService.verify.mockImplementation(() => { throw new Error('invalid'); });
    expect(() => guard.canActivate(mockContext('bad-token'))).toThrow(UnauthorizedException);
  });
});
```

---

## Testing WebSocket Gateways

Gateway tests use `socket.io-client` for realistic integration testing.

```typescript
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { io, Socket } from 'socket.io-client';

describe('ChatGateway', () => {
  let app: INestApplication;
  let clientSocket: Socket;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [
        ChatGateway,
        {
          provide: ChatService,
          useValue: { create: jest.fn(), validateMembership: jest.fn() },
        },
        {
          provide: JwtService,
          useValue: { verify: jest.fn().mockReturnValue({ sub: 'user1' }) },
        },
      ],
    }).compile();

    app = module.createNestApplication();
    app.useWebSocketAdapter(new IoAdapter(app));
    await app.listen(0); // port 0 = random available port
  });

  afterAll(async () => {
    clientSocket?.disconnect();
    await app.close();
  });

  beforeEach((done) => {
    const address = app.getHttpServer().address();
    const port = address.port;
    clientSocket = io(`http://localhost:${port}/chat`, {
      auth: { token: 'Bearer valid-token' },
      transports: ['websocket'],
    });
    clientSocket.on('connect', done);
  });

  afterEach(() => clientSocket.disconnect());

  it('connects with valid token', (done) => {
    expect(clientSocket.connected).toBe(true);
    done();
  });

  it('receives message after send-message event', (done) => {
    const chatService = app.get(ChatService);
    (chatService.create as jest.Mock).mockResolvedValue({
      id: 'msg1', content: 'Hello', senderId: 'user1',
    });

    clientSocket.emit('send-message', { roomId: 'room1', content: 'Hello' });

    clientSocket.on('new-message', (msg) => {
      expect(msg.content).toBe('Hello');
      done();
    });
  });

  it('disconnects with invalid token', (done) => {
    // Override JwtService to throw
    const jwtService = app.get(JwtService);
    (jwtService.verify as jest.Mock).mockImplementation(() => {
      throw new Error('invalid');
    });

    const badClient = io(`http://localhost:${app.getHttpServer().address().port}/chat`, {
      auth: { token: 'Bearer bad-token' },
      transports: ['websocket'],
    });

    badClient.on('disconnect', () => done());
  });
});
```

---

## Testing Interceptors and Pipes

```typescript
// Interceptor unit test
describe('LoggingInterceptor', () => {
  let interceptor: LoggingInterceptor;

  beforeEach(() => {
    interceptor = new LoggingInterceptor();
  });

  it('passes through response', (done) => {
    const mockResponse = { data: 'test' };
    const handler: CallHandler = {
      handle: () => of(mockResponse),
    };

    interceptor.intercept({} as ExecutionContext, handler).subscribe((result) => {
      expect(result).toEqual(mockResponse);
      done();
    });
  });
});

// Pipe unit test
describe('ParseObjectIdPipe', () => {
  let pipe: ParseObjectIdPipe;

  beforeEach(() => { pipe = new ParseObjectIdPipe(); });

  it('passes valid ObjectId', () => {
    const validId = '507f1f77bcf86cd799439011';
    expect(pipe.transform(validId)).toBe(validId);
  });

  it('throws BadRequestException for invalid id', () => {
    expect(() => pipe.transform('invalid')).toThrow(BadRequestException);
  });
});
```

---

## Jest Configuration Tips

```json
// jest.config.js or package.json jest section
{
  "moduleFileExtensions": ["js", "json", "ts"],
  "rootDir": "src",
  "testRegex": ".*\\.spec\\.ts$",
  "transform": { "^.+\\.(t|j)s$": "ts-jest" },
  "collectCoverageFrom": ["**/*.(t|j)s", "!**/*.module.(t|j)s", "!**/main.ts"],
  "coverageDirectory": "../coverage",
  "testEnvironment": "node"
}
```

Coverage thresholds to enforce:

```json
{
  "coverageThreshold": {
    "global": { "branches": 80, "functions": 80, "lines": 80, "statements": 80 }
  }
}
```

---

## Common Testing Mistakes

| Mistake | Fix |
|---------|-----|
| `new Service()` in tests | Use `Test.createTestingModule()` + `module.get()` |
| Mocking internal methods with `jest.spyOn(service, 'private')` | Mock at the dependency boundary, not inside the class |
| Not calling `jest.clearAllMocks()` in `afterEach` | Mock state leaks between tests |
| Missing `async/await` in async tests | Unresolved promise = test passes when it shouldn't |
| Testing implementation, not behavior | Assert on output/effects, not on internal calls order |
| No `afterAll` closing app in gateway tests | Port stays open, next test run may conflict |
| Using real env vars in tests | Always mock `ConfigService` or use test values |
