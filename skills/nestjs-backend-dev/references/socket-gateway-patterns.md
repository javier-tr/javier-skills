# Socket.IO Gateway Patterns — brujulo-ws

## Namespace Architecture

`brujulo-ws` organizes gateways by feature, one namespace per domain:

```
/chat      → ChatGateway
/orders    → OrdersGateway
/presence  → PresenceGateway
```

Register all gateways in their feature module and import into `AppModule`. Each gateway decorates with `@WebSocketGateway({ namespace: '/name' })`.

---

## Full Namespace Gateway

```typescript
import {
  WebSocketGateway, WebSocketServer, SubscribeMessage,
  MessageBody, ConnectedSocket, OnGatewayConnection,
  OnGatewayDisconnect, WsResponse,
} from '@nestjs/websockets';
import { UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import { Namespace, Socket } from 'socket.io';
import { WsJwtGuard } from '../auth/ws-jwt.guard';
import { ChatService } from './chat.service';
import { SendMessageDto } from './dto/send-message.dto';

@WebSocketGateway({
  namespace: '/chat',
  cors: {
    origin: process.env.ALLOWED_ORIGINS?.split(',') ?? '*',
    credentials: true,
  },
})
@UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Namespace;

  constructor(private readonly chatService: ChatService) {}

  // Called immediately on socket connect — auth happens here
  async handleConnection(client: Socket) {
    try {
      const user = await this.authService.verifyWsToken(
        client.handshake.auth?.token,
      );
      client.data.userId = user.id;
      client.join(`user:${user.id}`);
    } catch {
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket) {
    // Leave all rooms — Socket.IO auto-removes from rooms but good to be explicit
    client.rooms.forEach(room => {
      if (room !== client.id) client.leave(room);
    });
  }

  @UseGuards(WsJwtGuard)
  @SubscribeMessage('join-room')
  async handleJoinRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody() dto: JoinRoomDto,
  ): Promise<WsResponse<{ joined: boolean }>> {
    await this.chatService.validateMembership(client.data.userId, dto.roomId);
    client.join(`room:${dto.roomId}`);
    return { event: 'joined', data: { joined: true } };
  }

  @UseGuards(WsJwtGuard)
  @SubscribeMessage('send-message')
  async handleMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() dto: SendMessageDto,
  ): Promise<void> {
    const msg = await this.chatService.create({
      ...dto,
      senderId: client.data.userId,
    });
    // Emit to everyone in room (including sender)
    this.server.to(`room:${dto.roomId}`).emit('new-message', msg);
  }
}
```

---

## JWT Auth on WebSocket Handshake

Client sends token in `auth` object:

```typescript
// Client side
const socket = io('http://localhost:3001/chat', {
  auth: { token: 'Bearer eyJ...' },
});
```

Server validates in `handleConnection`:

```typescript
// auth/ws-jwt.guard.ts
@Injectable()
export class WsJwtGuard implements CanActivate {
  constructor(private jwtService: JwtService) {}

  canActivate(context: ExecutionContext): boolean {
    const client: Socket = context.switchToWs().getClient();
    const token = client.handshake.auth?.token?.replace('Bearer ', '');
    try {
      const payload = this.jwtService.verify(token);
      client.data.user = payload;
      return true;
    } catch {
      throw new WsException('Unauthorized');
    }
  }
}
```

Alternative — validate in `handleConnection` (simpler, blocks on connect):

```typescript
async handleConnection(client: Socket) {
  const token = client.handshake.auth?.token?.replace('Bearer ', '');
  if (!token) { client.disconnect(); return; }
  try {
    const payload = this.jwtService.verify<JwtPayload>(token);
    client.data.userId = payload.sub;
    client.data.role = payload.role;
    client.join(`user:${payload.sub}`);
  } catch {
    client.disconnect();
  }
}
```

Prefer the `handleConnection` approach for `brujulo-ws` — disconnects unauthenticated sockets immediately, no need for `@UseGuards` on every handler.

---

## Room Management Patterns

```typescript
// Join room
client.join(`room:${roomId}`);

// Leave room
client.leave(`room:${roomId}`);

// Emit to specific room (all in room)
this.server.to(`room:${roomId}`).emit('event', data);

// Emit to specific user (across multiple connections)
this.server.to(`user:${userId}`).emit('event', data);

// Emit to all except sender
client.to(`room:${roomId}`).emit('event', data);

// Emit to single socket
this.server.to(socketId).emit('event', data);

// Check rooms a client is in
const rooms = [...client.rooms]; // always includes client.id
```

---

## Error Handling in Gateways

```typescript
@SubscribeMessage('create-order')
async handleCreateOrder(
  @ConnectedSocket() client: Socket,
  @MessageBody() dto: CreateOrderDto,
): Promise<WsResponse<OrderDto | { error: string }>> {
  try {
    const order = await this.ordersService.create(dto, client.data.userId);
    return { event: 'order-created', data: order };
  } catch (error) {
    // Throw WsException — NestJS converts to error event on client
    throw new WsException(error.message ?? 'Order creation failed');
  }
}
```

Client receives:

```typescript
socket.on('exception', (error: { status: string; message: string }) => {
  console.error('WS Error:', error.message);
});
```

---

## CORS Configuration

```typescript
@WebSocketGateway({
  namespace: '/chat',
  cors: {
    origin: (origin, callback) => {
      const allowed = process.env.ALLOWED_ORIGINS?.split(',') ?? [];
      if (!origin || allowed.includes(origin)) callback(null, true);
      else callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
  },
  transports: ['websocket'], // skip long-polling for performance
})
```

---

## Adapting Multiple Namespaces

```typescript
// app.module.ts
@Module({
  imports: [ChatModule, OrdersModule, PresenceModule],
})
export class AppModule {}

// main.ts
const app = await NestFactory.create(AppModule);
const ioAdapter = new IoAdapter(app);
app.useWebSocketAdapter(ioAdapter);
await app.listen(3001);
```

Each feature module registers its own gateway:

```typescript
@Module({
  providers: [ChatGateway, ChatService],
})
export class ChatModule {}
```

---

## Presence Pattern (Online/Offline)

```typescript
@WebSocketGateway({ namespace: '/presence' })
export class PresenceGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Namespace;

  async handleConnection(client: Socket) {
    const userId = await this.authAndGetUserId(client);
    if (!userId) return;
    await this.presenceService.setOnline(userId);
    // Notify friends
    this.server.to(`friends:${userId}`).emit('user-online', { userId });
  }

  async handleDisconnect(client: Socket) {
    const userId = client.data?.userId;
    if (!userId) return;
    // Check if user has other active connections before marking offline
    const socketsInRoom = await this.server.in(`user:${userId}`).fetchSockets();
    if (socketsInRoom.length === 0) {
      await this.presenceService.setOffline(userId);
      this.server.to(`friends:${userId}`).emit('user-offline', { userId });
    }
  }
}
```

---

## Common Gateway Mistakes

| Mistake | Fix |
|---------|-----|
| Emitting to `client.broadcast` for room events | Use `this.server.to(room).emit()` |
| No `handleDisconnect` | Always implement — leaves rooms, updates presence |
| `@WebSocketGateway()` without namespace | Defaults to `/` — namespace explicitly |
| Missing CORS config | Socket.IO CORS is separate from HTTP CORS |
| Forgetting `transports: ['websocket']` in prod | Long-polling fallback has overhead |
| Auth token in query string | Use `handshake.auth` — query strings are logged |
| `client.rooms` after disconnect | `handleDisconnect` — rooms already cleaned partially; fetch before state change |
