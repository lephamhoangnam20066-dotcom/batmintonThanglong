"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { assertUser } from "../auth/guards";
import { ownerScope } from "../auth/permissions";
import { VENUE_COOKIE } from "../services/owner-context";

/** Chọn cơ sở đang làm việc ("all" = tất cả). Chỉ chấp nhận cơ sở nằm trong phạm vi của người dùng. */
export async function selectVenueAction(venueId: string): Promise<void> {
  const user = await assertUser();
  const scope = await ownerScope(user);
  const jar = await cookies();
  if (venueId === "all" || !scope.venueIds.includes(venueId)) jar.delete(VENUE_COOKIE);
  else jar.set(VENUE_COOKIE, venueId, { path: "/", httpOnly: true, sameSite: "lax", maxAge: 60 * 60 * 24 * 90 });
  revalidatePath("/owner", "layout");
}
