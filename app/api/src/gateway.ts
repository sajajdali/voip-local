// WebSocket push: live extension/queue/trunk state, new calls, follow-up changes, click-to-call progress.
import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { AsteriskService } from './asterisk/asterisk.service';
import { currentUser, isSuperAdmin, resolveMe, verifyToken } from './auth';
import { CONFIG_SECTION, can } from './perms';
import { PrismaService } from './prisma.service';
import { Bus } from './bus';
import { LiveCallsService } from './livecalls';

@WebSocketGateway({ path: '/socket.io' })
export class LiveGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Server;

  constructor(private ast: AsteriskService, private bus: Bus, private live: LiveCallsService, private db: PrismaService) {
    // Platform admins get full live (incl. trunks). Tenant/impersonation sockets must not see platform trunk reg map.
    ast.on('live', l => {
      if (!this.server) return;
      this.server.to('tenant:platform').emit('live', l);
      const scrubbed = { ...l, trunks: {} };
      for (const room of this.server.sockets.adapter.rooms.keys()) {
        if (typeof room !== 'string' || !room.startsWith('tenant:') || room === 'tenant:platform') continue;
        this.server.to(room).emit('live', scrubbed);
      }
    });
    bus.on('calls', x => {
      if (!this.server) return;
      if (x?.tenantId) this.server.to('tenant:' + x.tenantId).emit('calls', x);
      this.server.to('tenant:platform').emit('calls', x);
    });
    bus.on('workflow', x => this.server.emit('workflow', x));
    bus.on('config', x => {
      if (!this.server) return;
      if (x?.tenantId) this.server.to('tenant:' + x.tenantId).to('cfg').emit('config', x);
      else this.server.to('tenant:platform').to('cfg').emit('config', x);
    });
    bus.on('cb', x => this.server.to('user:' + x.userId).emit('cb', x));
    bus.on('livecalls', x => this.server && this.server.to('perm:live').emit('livecalls', x));
    bus.on('callpop', (pops: any) => {
      if (!this.server) return;
      const list = Array.isArray(pops) ? pops : [];
      // Platform admins see every inbound popup; each tenant only its own DID/tenant calls
      // (emit empty lists too so a finished call clears the corner card).
      this.server.to('tenant:platform').to('perm:calls').emit('callpop', list);
      for (const room of this.server.sockets.adapter.rooms.keys()) {
        if (typeof room !== 'string' || !room.startsWith('tenant:') || room === 'tenant:platform') continue;
        const tid = room.slice('tenant:'.length);
        const rows = list.filter((p: any) => p?.tenantId === tid);
        this.server.to(room).to('perm:calls').emit('callpop', rows);
      }
    });
    bus.on('patient', x => this.server && this.server.to('perm:calls').emit('patient', x));
    bus.on('sms', x => this.server && this.server.to('perm:calls').emit('sms', x));
    bus.on('notify', x => (x.userId ? this.server.to('user:' + x.userId).emit('notify', x) : x.ext ? this.server.to('ext:' + x.ext).emit('notify', x) : x.role === '*' ? this.server.emit('notify', x) : this.server.to('role:' + x.role).emit('notify', x)));
    bus.on('referrals', x => this.server && this.server.to('perm:refer').emit('referrals', x));
  }

  async handleConnection(s: Socket) {
    const tok = verifyToken(String(s.handshake.auth?.token || ''));
    const me = tok && (await resolveMe(this.db, tok));
    if (!me) { s.disconnect(true); return; }
    s.join('user:' + me.id);
    s.join('role:' + me.role);
    if (me.ext) s.join('ext:' + me.ext);
    if (me.tenantId) s.join('tenant:' + me.tenantId);
    else if (isSuperAdmin(me)) s.join('tenant:platform');
    else s.join('tenant:platform');
    if (can(me, 'refer')) s.join('perm:refer');
    if (Object.values(CONFIG_SECTION).some(sec => can(me, sec))) s.join('cfg');
    s.data.me = me;
    // Keep raw claims so listen handlers can re-resolve impersonation after cache refresh.
    s.data.tok = tok;
    s.emit('live', me.tenantId ? { ...this.ast.live, trunks: {} } : this.ast.live);
    if (can(me, 'live')) { s.join('perm:live'); s.emit('livecalls', this.live.calls); }
    if (can(me, 'calls')) { s.join('perm:calls'); s.emit('callpop', this.live.popsFor(me)); }
  }

  handleDisconnect(s: Socket) { this.live.stopFor(s); }

  @SubscribeMessage('listen')
  async listen(@ConnectedSocket() s: Socket, @MessageBody() b: { id?: string }) {
    const me = s.data.tok ? await resolveMe(this.db, s.data.tok) : (s.data.me && (await currentUser(this.db, s.data.me.id)));
    if (!me || !can(me, 'live', 'edit')) return { ok: false, error: 'اجازه گوش دادن به تماس‌ها را ندارید' };
    try { const r = await this.live.listen(s, me, String(b?.id || '')); return { ok: true, uuid: r.uuid }; }
    catch (e) { return { ok: false, error: (e as Error).message }; }
  }

  @SubscribeMessage('unlisten')
  unlisten(@ConnectedSocket() s: Socket) { this.live.stopFor(s); return { ok: true }; }
}
