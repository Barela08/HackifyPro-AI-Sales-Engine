import type http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { authenticateQrDevice } from './qrMessaging.js';
import {
  createOrGetConversation,
  markConversationRead,
  setConversationPresence,
  setConversationTyping,
} from './selfHostedChat.js';

export interface WsAgentIdentity {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export type VerifyFirebaseTokenFn = (token: string) => Promise<WsAgentIdentity | null>;

interface ConnectedClientMeta {
  ws: WebSocket;
  kind: 'unauthenticated' | 'agent' | 'device';
  agentEmail?: string;
  agentUid?: string;
  deviceId?: string;
  conversationId?: string;
}

export interface ChatWsHub {
  wss: WebSocketServer;
  broadcastToWorkspaceAndDevice: (
    payload: Record<string, unknown>,
    targetDeviceId?: string,
    targetConversationId?: string
  ) => void;
  closeAllForDevice: (deviceId: string, reason: string) => void;
  getConnectedCount: () => { agents: number; devices: number };
}

export function attachSelfHostedChatWsServer(params: {
  httpServer: http.Server;
  verifyAgentToken: VerifyFirebaseTokenFn;
}): ChatWsHub {
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<ConnectedClientMeta>();

  const sendSafe = (ws: WebSocket, payload: Record<string, unknown>) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  const broadcastToWorkspaceAndDevice = (
    payload: Record<string, unknown>,
    targetDeviceId?: string,
    targetConversationId?: string
  ) => {
    for (const c of clients) {
      if (c.kind === 'agent') {
        sendSafe(c.ws, payload);
      } else if (c.kind === 'device') {
        const matchesDevice = targetDeviceId && c.deviceId === targetDeviceId;
        const matchesConv = targetConversationId && c.conversationId === targetConversationId;
        if (matchesDevice || matchesConv || (!targetDeviceId && !targetConversationId)) {
          sendSafe(c.ws, payload);
        }
      }
    }
  };

  const closeAllForDevice = (deviceId: string, reason: string) => {
    for (const c of clients) {
      if (c.kind === 'device' && c.deviceId === deviceId) {
        sendSafe(c.ws, { type: 'device:revoked', deviceId, reason });
        c.ws.close(4003, reason.slice(0, 120));
      }
    }
  };

  params.httpServer.on('upgrade', (request, socket, head) => {
    const reqUrl = request.url || '';
    const pathname = reqUrl.split('?')[0];
    if (pathname !== '/ws/chat') {
      return; // Leave other upgrade paths (if any) untouched
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws: WebSocket) => {
    const meta: ConnectedClientMeta = { ws, kind: 'unauthenticated' };
    clients.add(meta);

    // Require authentication within 15 seconds
    const authTimer = setTimeout(() => {
      if (meta.kind === 'unauthenticated' && ws.readyState === WebSocket.OPEN) {
        sendSafe(ws, { type: 'auth:error', error: 'Authentication timeout.' });
        ws.close(4001, 'Authentication timeout');
      }
    }, 15_000);

    ws.on('message', async (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      } catch {
        sendSafe(ws, { type: 'error', error: 'Malformed WebSocket JSON frame.' });
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';
      if (type === 'ping') {
        sendSafe(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      if (type === 'auth') {
        if (typeof msg.firebaseToken === 'string' && msg.firebaseToken.trim()) {
          const identity = await params.verifyAgentToken(msg.firebaseToken.trim()).catch(() => null);
          if (!identity || !identity.emailVerified) {
            sendSafe(ws, { type: 'auth:error', error: 'Invalid or unverified agent token.' });
            ws.close(4001, 'Unauthorized');
            return;
          }
          clearTimeout(authTimer);
          meta.kind = 'agent';
          meta.agentUid = identity.uid;
          meta.agentEmail = identity.email;
          if (typeof msg.conversationId === 'string') {
            meta.conversationId = msg.conversationId;
          }
          sendSafe(ws, {
            type: 'auth:ok',
            role: 'agent',
            email: identity.email,
          });
          return;
        }

        if (typeof msg.deviceId === 'string' && typeof msg.deviceToken === 'string') {
          const check = authenticateQrDevice(msg.deviceId.trim(), msg.deviceToken.trim());
          if (!check.valid || !check.device) {
            sendSafe(ws, {
              type: 'auth:error',
              error: check.reason || 'Invalid or revoked device credentials.',
            });
            ws.close(4003, 'Device unauthorized');
            return;
          }
          clearTimeout(authTimer);
          meta.kind = 'device';
          meta.deviceId = check.device.id;

          const conv = createOrGetConversation({
            conversationId:
              typeof msg.conversationId === 'string' ? msg.conversationId : undefined,
            customerName:
              typeof msg.customerName === 'string' && msg.customerName.trim()
                ? msg.customerName.trim()
                : check.device.deviceName,
            businessName:
              typeof msg.businessName === 'string' ? msg.businessName.trim() : undefined,
            deviceId: check.device.id,
          });
          meta.conversationId = conv.id;
          const updated = setConversationPresence(conv.id, 'online');
          sendSafe(ws, {
            type: 'auth:ok',
            role: 'device',
            device: check.device,
            conversation: updated || conv,
          });
          broadcastToWorkspaceAndDevice(
            {
              type: 'presence:update',
              conversationId: conv.id,
              presence: 'online',
              lastActiveAt: (updated || conv).lastActiveAt,
            },
            check.device.id,
            conv.id
          );
          return;
        }

        sendSafe(ws, { type: 'auth:error', error: 'Missing firebaseToken or device credentials.' });
        return;
      }

      if (meta.kind === 'unauthenticated') {
        sendSafe(ws, { type: 'error', error: 'Authenticate before sending events.' });
        return;
      }

      const conversationId =
        typeof msg.conversationId === 'string' ? msg.conversationId : meta.conversationId || '';

      if (type === 'join' && conversationId) {
        if (meta.kind === 'device' && meta.conversationId && meta.conversationId !== conversationId) {
          sendSafe(ws, { type: 'error', error: 'Device cannot join another customer conversation.' });
          return;
        }
        meta.conversationId = conversationId;
        sendSafe(ws, { type: 'joined', conversationId });
        return;
      }

      if (type === 'typing' && conversationId) {
        const isTyping = Boolean(msg.isTyping);
        const actor = meta.kind === 'device' ? 'customer' : 'agent';
        const conv = setConversationTyping(conversationId, actor, isTyping);
        if (conv) {
          broadcastToWorkspaceAndDevice(
            {
              type: 'typing:update',
              conversationId,
              actor,
              isTyping,
              customerTyping: conv.customerTyping,
              agentTyping: conv.agentTyping,
            },
            conv.deviceId,
            conv.id
          );
        }
        return;
      }

      if (type === 'read' && conversationId) {
        try {
          const readerType = meta.kind === 'device' ? 'customer' : 'agent';
          const res = markConversationRead(conversationId, readerType);
          if (res.updatedMessageIds.length > 0) {
            broadcastToWorkspaceAndDevice(
              {
                type: 'message:read',
                conversationId,
                readerType,
                messageIds: res.updatedMessageIds,
                conversation: res.conversation,
              },
              res.conversation.deviceId,
              res.conversation.id
            );
          }
        } catch {
          // Ignore invalid conversation read ack
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      clients.delete(meta);
      if (meta.kind === 'device' && meta.conversationId) {
        const stillOnline = Array.from(clients).some(
          (c) => c.kind === 'device' && c.deviceId === meta.deviceId
        );
        if (!stillOnline) {
          const conv = setConversationPresence(meta.conversationId, 'offline');
          if (conv) {
            broadcastToWorkspaceAndDevice(
              {
                type: 'presence:update',
                conversationId: conv.id,
                presence: 'offline',
                lastActiveAt: conv.lastActiveAt,
              },
              conv.deviceId,
              conv.id
            );
          }
        }
      }
    });
  });

  return {
    wss,
    broadcastToWorkspaceAndDevice,
    closeAllForDevice,
    getConnectedCount: () => {
      let agents = 0;
      let devices = 0;
      for (const c of clients) {
        if (c.kind === 'agent') agents += 1;
        else if (c.kind === 'device') devices += 1;
      }
      return { agents, devices };
    },
  };
}
