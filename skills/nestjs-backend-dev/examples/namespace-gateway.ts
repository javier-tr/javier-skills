// Complete namespace gateway example — brujulo-ws pattern
import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  OnGatewayConnection,
  OnGatewayDisconnect,
  WsResponse,
} from '@nestjs/websockets';
import { UseGuards, UsePipes, ValidationPipe, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Namespace, Socket } from 'socket.io';

// --- Auth Guard ---

@Injectable()
export class WsJwtGuard {
  constructor(private jwtService: JwtService) {}

  canActivate(context: any): boolean {
    const client: Socket = context.switchToWs().getClient();
    const token = client.handshake.auth?.token?.replace('Bearer ', '');
    try {
      const payload = this.jwtService.verify(token);
      client.data.user = payload;
      return true;
    } catch {
      return false;
    }
  }
}

// --- DTOs ---

class JoinRoomDto {
  roomId: string;
}

class SendMessageDto {
  roomId: string;
  content: string;
}

// --- Gateway ---

@WebSocketGateway({
  namespace: '/chat',
  cors: {
    origin: process.env.ALLOWED_ORIGINS?.split(',') ?? '*',
    credentials: true,
  },
  transports: ['websocket'],
})
@UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Namespace;

  constructor(
    private readonly chatService: ChatService,
    private readonly jwtService: JwtService,
  ) {}

  async handleConnection(client: Socket) {
    const token = client.handshake.auth?.token?.replace('Bearer ', '');
    if (!token) { client.disconnect(); return; }
    try {
      const payload = this.jwtService.verify<{ sub: string; role: string }>(token);
      client.data.userId = payload.sub;
      client.data.role = payload.role;
      client.join(`user:${payload.sub}`);
      console.log(`Client connected: ${client.id} (user: ${payload.sub})`);
    } catch {
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket) {
    console.log(`Client disconnected: ${client.id}`);
    client.rooms.forEach(room => {
      if (room !== client.id) client.leave(room);
    });
  }

  @UseGuards(WsJwtGuard)
  @SubscribeMessage('join-room')
  async handleJoinRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody() dto: JoinRoomDto,
  ): Promise<WsResponse<{ roomId: string }>> {
    await this.chatService.validateMembership(client.data.userId, dto.roomId);
    client.join(`room:${dto.roomId}`);
    // Notify others in room
    client.to(`room:${dto.roomId}`).emit('user-joined', { userId: client.data.userId });
    return { event: 'joined', data: { roomId: dto.roomId } };
  }

  @UseGuards(WsJwtGuard)
  @SubscribeMessage('leave-room')
  handleLeaveRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody() dto: JoinRoomDto,
  ): WsResponse<{ left: boolean }> {
    client.leave(`room:${dto.roomId}`);
    client.to(`room:${dto.roomId}`).emit('user-left', { userId: client.data.userId });
    return { event: 'left', data: { left: true } };
  }

  @UseGuards(WsJwtGuard)
  @SubscribeMessage('send-message')
  async handleMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() dto: SendMessageDto,
  ): Promise<void> {
    const msg = await this.chatService.create({
      content: dto.content,
      roomId: dto.roomId,
      senderId: client.data.userId,
    });
    // Emit to all in room (including sender)
    this.server.to(`room:${dto.roomId}`).emit('new-message', msg);
  }

  // Push to specific user from anywhere (e.g., called by a service)
  emitToUser(userId: string, event: string, data: unknown) {
    this.server.to(`user:${userId}`).emit(event, data);
  }
}
