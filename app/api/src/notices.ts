// «اعلان گروهی»: platform broadcast notices stored in the central Postgres DB.
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Post, Put } from '@nestjs/common';
import { CurrentUser, Me, Perm, Roles, isSuperAdmin } from './auth';
import { PrismaService } from './prisma.service';

const VIEW_ROLES = new Set(['admin', 'supervisor']);

function assertViewer(me: Me) {
  if (!VIEW_ROLES.has(me.role)) throw new ForbiddenException('فقط مدیران و سرپرستان این اعلان را می‌بینند');
}

function assertManager(me: Me) {
  if (!isSuperAdmin(me)) throw new ForbiddenException('فقط مدیر سامانه می‌تواند اعلان گروهی بسازد یا ویرایش کند');
}

function parseExpires(raw: unknown): Date {
  const s = String(raw ?? '').trim();
  if (!s) throw new BadRequestException('تاریخ انقضا الزامی است');
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new BadRequestException('تاریخ انقضا نامعتبر است');
  return d;
}

function cleanText(raw: unknown, label: string, max: number) {
  const t = String(raw ?? '').trim();
  if (!t) throw new BadRequestException(label + ' الزامی است');
  if (t.length > max) throw new BadRequestException(label + ' نباید بیشتر از ' + max + ' کاراکتر باشد');
  return t;
}

function serialize(n: {
  id: string; title: string; body: string; expiresAt: Date; active: boolean;
  createdById: string | null; createdByName: string | null; createdAt: Date; updatedAt: Date;
}, extra: Record<string, unknown> = {}) {
  return {
    id: n.id,
    title: n.title,
    body: n.body,
    expiresAt: n.expiresAt.toISOString(),
    active: n.active,
    createdById: n.createdById,
    createdByName: n.createdByName,
    createdAt: n.createdAt.toISOString(),
    updatedAt: n.updatedAt.toISOString(),
    ...extra,
  };
}

@Controller('notices')
export class NoticesController {
  constructor(private db: PrismaService) {}

  /** Active, not-expired notices the signed-in admin/manager has not dismissed. */
  @Roles('admin', 'supervisor')
  @Get('pending')
  async pending(@CurrentUser() me: Me) {
    assertViewer(me);
    const now = new Date();
    const rows = await this.db.broadcastNotice.findMany({
      where: {
        active: true,
        expiresAt: { gt: now },
        dismissals: { none: { userId: me.id } },
      },
      orderBy: [{ createdAt: 'desc' }],
    });
    return { notices: rows.map(n => serialize(n)) };
  }

  /** Full list for platform admin management UI. */
  @Perm('notices')
  @Get()
  async list(@CurrentUser() me: Me) {
    assertManager(me);
    const now = new Date();
    const rows = await this.db.broadcastNotice.findMany({
      orderBy: [{ createdAt: 'desc' }],
      include: { _count: { select: { dismissals: true } } },
    });
    return {
      notices: rows.map(n => serialize(n, {
        expired: n.expiresAt.getTime() <= now.getTime(),
        dismissCount: n._count.dismissals,
      })),
    };
  }

  @Perm('notices')
  @Post()
  async create(@CurrentUser() me: Me, @Body() b: any) {
    assertManager(me);
    const title = cleanText(b.title, 'عنوان', 120);
    const body = cleanText(b.body, 'متن اعلان', 4000);
    const expiresAt = parseExpires(b.expiresAt);
    if (expiresAt.getTime() <= Date.now()) throw new BadRequestException('تاریخ انقضا باید در آینده باشد');
    const n = await this.db.broadcastNotice.create({
      data: {
        title, body, expiresAt,
        active: b.active === false ? false : true,
        createdById: me.id,
        createdByName: me.name,
      },
    });
    await this.db.auditLog.create({
      data: { userId: me.id, userName: me.name, action: 'notices.create', target: n.id, detail: { title, expiresAt: expiresAt.toISOString() } as any },
    });
    return serialize(n, { expired: false, dismissCount: 0 });
  }

  @Perm('notices')
  @Put(':id')
  async update(@CurrentUser() me: Me, @Param('id') id: string, @Body() b: any) {
    assertManager(me);
    const cur = await this.db.broadcastNotice.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('اعلان پیدا نشد');
    const data: any = {};
    if (b.title !== undefined) data.title = cleanText(b.title, 'عنوان', 120);
    if (b.body !== undefined) data.body = cleanText(b.body, 'متن اعلان', 4000);
    if (b.expiresAt !== undefined) {
      const expiresAt = parseExpires(b.expiresAt);
      data.expiresAt = expiresAt;
    }
    if (b.active !== undefined) data.active = !!b.active;
    const n = await this.db.broadcastNotice.update({ where: { id }, data });
    await this.db.auditLog.create({
      data: { userId: me.id, userName: me.name, action: 'notices.update', target: id, detail: data as any },
    });
    return serialize(n, { expired: n.expiresAt.getTime() <= Date.now() });
  }

  @Perm('notices')
  @Delete(':id')
  async remove(@CurrentUser() me: Me, @Param('id') id: string) {
    assertManager(me);
    const cur = await this.db.broadcastNotice.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('اعلان پیدا نشد');
    await this.db.broadcastNotice.delete({ where: { id } });
    await this.db.auditLog.create({
      data: { userId: me.id, userName: me.name, action: 'notices.delete', target: id, detail: { title: cur.title } as any },
    });
    return { ok: true };
  }

  /** Per-user dismiss; other admins still see the notice until they dismiss or it expires. */
  @Roles('admin', 'supervisor')
  @Post(':id/dismiss')
  async dismiss(@CurrentUser() me: Me, @Param('id') id: string) {
    assertViewer(me);
    const n = await this.db.broadcastNotice.findUnique({ where: { id } });
    if (!n || !n.active) throw new NotFoundException('اعلان پیدا نشد');
    await this.db.broadcastNoticeDismiss.upsert({
      where: { noticeId_userId: { noticeId: id, userId: me.id } },
      create: { noticeId: id, userId: me.id },
      update: { dismissedAt: new Date() },
    });
    return { ok: true };
  }
}
