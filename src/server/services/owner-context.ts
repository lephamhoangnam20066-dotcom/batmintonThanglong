import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { db } from "../db";
import { ownerScope, scopeCan, type OwnerScope } from "../auth/permissions";
import type { SessionUser } from "@/lib/session-types";
import type { StaffPermission } from "@/lib/constants";

export const VENUE_COOKIE = "sbb_venue";

export interface OwnerContext {
  scope: OwnerScope;
  /** Mọi cơ sở người dùng được thao tác (để dựng bộ chọn) */
  venues: Array<{ id: string; name: string; district: string; status: string }>;
  /** Cơ sở đang chọn ("Tất cả" = toàn bộ cơ sở được phép). LUÔN là tập con của scope.venueIds. */
  selectedVenueIds: string[];
  selectedVenueId: string | null;
  can: (p: StaffPermission) => boolean;
  isOwner: boolean;
}

/** Ngữ cảnh khu vực chủ sân của người đang đăng nhập (cache theo request). */
export const getOwnerContext = cache(async (user: SessionUser): Promise<OwnerContext> => {
  const scope = await ownerScope(user);
  const venues = await db.venue.findMany({ where: { id: { in: scope.venueIds } }, orderBy: { name: "asc" }, select: { id: true, name: true, district: true, status: true } });
  const chosen = (await cookies()).get(VENUE_COOKIE)?.value;
  const selectedVenueId = chosen && scope.venueIds.includes(chosen) ? chosen : null; // cookie giả/cũ → bỏ qua
  return {
    scope,
    venues,
    selectedVenueId,
    selectedVenueIds: selectedVenueId ? [selectedVenueId] : scope.venueIds,
    can: (p) => scopeCan(scope, p),
    isOwner: scope.kind === "OWNER",
  };
});

/**
 * Chọn cơ sở cho các trang thao tác trên MỘT cơ sở (giá, lịch…): tham số `?venue=` nếu hợp lệ và nằm trong phạm vi,
 * rồi đến cơ sở đang chọn ở bộ chọn, cuối cùng là cơ sở đầu tiên. Không bao giờ trả về cơ sở ngoài phạm vi.
 */
export function resolveVenueId(ctx: OwnerContext, param?: string | null): string | null {
  if (param && ctx.scope.venueIds.includes(param)) return param;
  return ctx.selectedVenueId ?? ctx.venues[0]?.id ?? null;
}
