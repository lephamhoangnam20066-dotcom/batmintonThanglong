"use server";

import { revalidatePath } from "next/cache";
import { assertAdmin } from "../auth/guards";
import { idString, runAction, type ActionState } from "./helpers";
import { approveOwner, rejectOwner, setUserStatus, setVenueSuspended } from "../services/team";

const refresh = () => revalidatePath("/admin", "layout");

export async function approveOwnerAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await approveOwner(await assertAdmin(), idString.parse(fd.get("id"))); refresh(); return "Đã duyệt hồ sơ chủ sân."; });
}
export async function rejectOwnerAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await rejectOwner(await assertAdmin(), idString.parse(fd.get("id")), String(fd.get("reason") ?? "")); refresh(); return "Đã từ chối hồ sơ và thông báo cho chủ sân."; });
}
export async function suspendVenueAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    const suspended = fd.get("suspend") === "1";
    await setVenueSuspended(await assertAdmin(), idString.parse(fd.get("id")), suspended, String(fd.get("reason") ?? ""));
    refresh();
    revalidatePath("/");
    return suspended ? "Đã tạm khóa cơ sở." : "Đã mở khóa cơ sở.";
  });
}
export async function setUserStatusAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    const status = fd.get("status") === "SUSPENDED" ? "SUSPENDED" : "ACTIVE";
    await setUserStatus(await assertAdmin(), idString.parse(fd.get("id")), status, String(fd.get("reason") ?? ""));
    refresh();
    return status === "SUSPENDED" ? "Đã khóa tài khoản và đăng xuất mọi thiết bị." : "Đã mở khóa tài khoản.";
  });
}
