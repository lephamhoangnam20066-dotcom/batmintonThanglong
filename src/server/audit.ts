import "server-only";
import { headers } from "next/headers";
import type { Prisma, ActorSide } from "@/generated/prisma/client";
import { db } from "./db";

type Json = Prisma.InputJsonValue;

export interface AuditInput {
  actorId?: string | null;
  actorSide?: ActorSide;
  action: string; // ví dụ booking.confirm, owner.approve, pricing.update
  entityType: string;
  entityId?: string | null;
  venueId?: string | null;
  ownerProfileId?: string | null;
  before?: Json | null;
  after?: Json | null;
}

async function requestMeta(): Promise<{ ip: string | null; userAgent: string | null }> {
  try {
    const h = await headers();
    return { ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip"), userAgent: h.get("user-agent")?.slice(0, 300) ?? null };
  } catch {
    return { ip: null, userAgent: null }; // ngoài phạm vi request (cron, test)
  }
}

/**
 * Ghi nhật ký thao tác nhạy cảm (BR-26). Bảng audit_logs là append-only ở tầng DB.
 * Truyền `tx` để ghi cùng transaction với thay đổi nghiệp vụ → không có thay đổi "không dấu vết".
 */
export async function writeAudit(input: AuditInput, tx: Pick<typeof db, "auditLog"> = db): Promise<void> {
  const meta = await requestMeta();
  await tx.auditLog.create({
    data: {
      actorId: input.actorId ?? null,
      actorSide: input.actorSide ?? (input.actorId ? "CUSTOMER" : "SYSTEM"),
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      venueId: input.venueId ?? null,
      ownerProfileId: input.ownerProfileId ?? null,
      before: input.before ?? undefined,
      after: input.after ?? undefined,
      ip: meta.ip,
      userAgent: meta.userAgent,
    },
  });
}

export { requestMeta };
