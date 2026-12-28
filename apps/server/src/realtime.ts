import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';
import type { DatabaseSync } from 'node:sqlite';
import { hashToken } from './security.js';

interface SessionRow {
  kind: 'user' | 'admin' | 'subadmin';
  subject_id: string;
  expires_at: string;
}

/**
 * WebSocket hub for chat / friend events.  Auth tokens are passed as a query
 * parameter because browsers cannot set Authorization on a WebSocket handshake.
 */
export class RealtimeHub {
  private wss: WebSocketServer | null = null;
  private userSockets = new Map<string, Set<WebSocket>>();
  private adminSockets = new Set<WebSocket>();
  private pingTimer: NodeJS.Timeout | null = null;

  attach(server: HttpServer, db: DatabaseSync): void {
    if (this.wss) return;
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      try {
        const url = new URL(req.url || '/', 'http://localhost');
        if (url.pathname !== '/ws') {
          socket.destroy();
          return;
        }
        const token = url.searchParams.get('token') || '';
        const auth = this.authenticate(db, token);
        if (!auth) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
        this.wss!.handleUpgrade(req, socket, head, (ws) => {
          if (auth.kind === 'admin') this.adminSockets.add(ws);
          else {
            let set = this.userSockets.get(auth.id);
            if (!set) {
              set = new Set();
              this.userSockets.set(auth.id, set);
            }
            set.add(ws);
          }
          ws.on('close', () => {
            if (auth.kind === 'admin') this.adminSockets.delete(ws);
            else {
              const set = this.userSockets.get(auth.id);
              set?.delete(ws);
              if (set && set.size === 0) this.userSockets.delete(auth.id);
            }
          });
          ws.on('error', () => {
            if (auth.kind === 'user') {
              const set = this.userSockets.get(auth.id);
              set?.delete(ws);
              if (set && set.size === 0) this.userSockets.delete(auth.id);
            } else {
              this.adminSockets.delete(ws);
            }
          });
          ws.on('message', (data) => {
            if (String(data) === 'ping') {
              try { ws.send('pong'); } catch { /* ignore */ }
            }
          });
          this.send(ws, {
            type: 'hello',
            kind: auth.kind,
            id: auth.id,
            serverTime: new Date().toISOString(),
          });
        });
      } catch {
        socket.destroy();
      }
    });
    this.pingTimer = setInterval(() => {
      for (const sockets of this.userSockets.values()) {
        for (const ws of sockets) this.ping(ws);
      }
      for (const ws of this.adminSockets) this.ping(ws);
    }, 30_000);
  }

  private authenticate(db: DatabaseSync, token: string): { kind: 'user' | 'admin'; id: string } | null {
    if (!token || token.length < 16) return null;
    const row = db.prepare('SELECT kind, subject_id, expires_at FROM sessions WHERE token_hash = ?').get(hashToken(token)) as unknown as SessionRow | undefined;
    if (!row) return null;
    if (new Date(row.expires_at).getTime() < Date.now()) return null;
    if (row.kind === 'admin') {
      const admin = db.prepare('SELECT id FROM admins WHERE id = 1').get() as unknown as { id: number } | undefined;
      if (!admin || row.subject_id !== String(admin.id)) return null;
      return { kind: 'admin', id: row.subject_id };
    }
    if (row.kind === 'subadmin') {
      const user = db.prepare('SELECT id, status, role FROM users WHERE id = ?').get(row.subject_id) as unknown as { id: string; status: string; role: string } | undefined;
      if (!user || user.status !== 'active' || user.role !== 'admin') return null;
      return { kind: 'admin', id: user.id };
    }
    const user = db.prepare('SELECT id, status FROM users WHERE id = ?').get(row.subject_id) as unknown as { id: string; status: string } | undefined;
    if (!user || user.status !== 'active') return null;
    return { kind: 'user', id: user.id };
  }

  private ping(ws: WebSocket): void {
    if (ws.readyState === WebSocket.OPEN) {
      try { ws.ping(); } catch { /* ignore */ }
    }
  }

  private send(ws: WebSocket, payload: unknown): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // The close handler cleans up dead sockets.
    }
  }

  notifyUser(userId: string, payload: unknown, includeAdminMonitor = false): void {
    const sockets = this.userSockets.get(userId);
    if (sockets) for (const ws of sockets) this.send(ws, payload);
    if (includeAdminMonitor) this.notifyAdmins(payload);
  }

  notifyAdmins(payload: unknown): void {
    for (const ws of this.adminSockets) this.send(ws, payload);
  }

  onlineUserIds(): Set<string> {
    return new Set(this.userSockets.keys());
  }

  isUserOnline(userId: string): boolean {
    return this.userSockets.has(userId);
  }

  closeUser(userId: string, code = 4001, reason = 'session ended'): void {
    const sockets = this.userSockets.get(userId);
    if (!sockets) return;
    for (const ws of sockets) {
      try { ws.close(code, reason); } catch { /* ignore */ }
    }
    this.userSockets.delete(userId);
  }

  closeAdminSessions(): void {
    for (const ws of this.adminSockets) {
      try { ws.close(4001, 'admin session ended'); } catch { /* ignore */ }
    }
    this.adminSockets.clear();
  }

  close(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    for (const sockets of this.userSockets.values()) for (const ws of sockets) ws.close();
    for (const ws of this.adminSockets) ws.close();
    this.wss?.close();
    this.wss = null;
  }
}
