// Gateway integration test — socket.io-client pattern
// Install: npm install --save-dev socket.io-client
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { JwtService } from '@nestjs/jwt';
import { io, Socket as ClientSocket } from 'socket.io-client';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';

const VALID_TOKEN = 'Bearer valid-token';
const USER_ID = 'user-123';

describe('ChatGateway', () => {
  let app: INestApplication;
  let chatService: jest.Mocked<ChatService>;
  let jwtService: jest.Mocked<JwtService>;
  let port: number;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatGateway,
        {
          provide: ChatService,
          useValue: {
            create: jest.fn(),
            validateMembership: jest.fn().mockResolvedValue(true),
          },
        },
        {
          provide: JwtService,
          useValue: {
            verify: jest.fn().mockReturnValue({ sub: USER_ID, role: 'user' }),
          },
        },
      ],
    }).compile();

    app = module.createNestApplication();
    app.useWebSocketAdapter(new IoAdapter(app));
    await app.listen(0); // random port

    port = app.getHttpServer().address().port;
    chatService = module.get(ChatService);
    jwtService = module.get(JwtService);
  });

  afterAll(() => app.close());

  // Helper to create authenticated client
  const createClient = (token = VALID_TOKEN): Promise<ClientSocket> =>
    new Promise((resolve, reject) => {
      const client = io(`http://localhost:${port}/chat`, {
        auth: { token },
        transports: ['websocket'],
        forceNew: true,
      });
      client.on('connect', () => resolve(client));
      client.on('connect_error', reject);
      setTimeout(() => reject(new Error('Connection timeout')), 3000);
    });

  describe('connection', () => {
    it('connects with valid JWT', async () => {
      const client = await createClient();
      expect(client.connected).toBe(true);
      client.disconnect();
    });

    it('disconnects with invalid JWT', (done) => {
      jwtService.verify.mockImplementationOnce(() => {
        throw new Error('invalid token');
      });

      const client = io(`http://localhost:${port}/chat`, {
        auth: { token: 'Bearer bad' },
        transports: ['websocket'],
        forceNew: true,
      });

      client.on('disconnect', (reason) => {
        expect(reason).toBe('io server disconnect');
        done();
      });
    });

    it('disconnects when no token provided', (done) => {
      const client = io(`http://localhost:${port}/chat`, {
        auth: {},
        transports: ['websocket'],
        forceNew: true,
      });

      client.on('disconnect', () => done());
    });
  });

  describe('join-room', () => {
    it('joins room and receives confirmation', async () => {
      const client = await createClient();

      const result = await new Promise<any>((resolve) => {
        client.emit('join-room', { roomId: 'room-1' });
        client.on('joined', resolve);
      });

      expect(result).toEqual({ roomId: 'room-1' });
      client.disconnect();
    });
  });

  describe('send-message', () => {
    it('broadcasts message to room members', async () => {
      const mockMsg = { id: 'msg1', content: 'Hello', senderId: USER_ID, roomId: 'room-1' };
      chatService.create.mockResolvedValue(mockMsg as any);

      const [sender, receiver] = await Promise.all([createClient(), createClient()]);

      // Both join the same room
      await Promise.all([
        new Promise<void>(r => { sender.emit('join-room', { roomId: 'room-1' }); sender.on('joined', () => r()); }),
        new Promise<void>(r => { receiver.emit('join-room', { roomId: 'room-1' }); receiver.on('joined', () => r()); }),
      ]);

      const receivedMsg = await new Promise<any>((resolve) => {
        receiver.on('new-message', resolve);
        sender.emit('send-message', { roomId: 'room-1', content: 'Hello' });
      });

      expect(receivedMsg.content).toBe('Hello');
      expect(receivedMsg.senderId).toBe(USER_ID);

      sender.disconnect();
      receiver.disconnect();
    });

    it('calls chatService.create with sender userId', async () => {
      chatService.create.mockResolvedValue({ id: 'msg2' } as any);
      const client = await createClient();

      await new Promise<void>(r => {
        client.emit('join-room', { roomId: 'room-2' });
        client.on('joined', () => r());
      });

      client.emit('send-message', { roomId: 'room-2', content: 'Test' });

      await new Promise(r => setTimeout(r, 100)); // let async process

      expect(chatService.create).toHaveBeenCalledWith(
        expect.objectContaining({ senderId: USER_ID, roomId: 'room-2' }),
      );

      client.disconnect();
    });
  });
});
