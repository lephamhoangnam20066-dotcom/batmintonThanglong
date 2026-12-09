"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertUser } from "../auth/guards";
import { idString, runAction, runParsed, type ActionState } from "./helpers";
import {
  addVenueImage, createVenue, publishVenue, removeVenueImage, setCoverImage, setFacilities, setOperatingHours, unpublishVenue, updateVenueInfo, updateVenuePolicy,
} from "../services/venues";
import {
  createBlock, createCourt, createPricingRule, createService, deleteCourt, deletePricingRule, removeBlock, setCourtStatus, setPricingRuleActive, setServiceActive, updateCourt, updatePricingRule, updateService,
} from "../services/catalog";
import { createStaff, setStaffActive, updateStaff } from "../services/team";
import { blockSchema, courtSchema, operatingHoursSchema, pricingRuleSchema, serviceSchema, staffSchema, venueInfoSchema, venuePolicySchema } from "@/lib/validators/venue";

const refresh = () => revalidatePath("/owner", "layout");
// Gắn một trường mã (uuid) có kiểu theo tên khóa vào schema: d.venueId / d.id có kiểu string chứ không phải string | undefined
const withId = <K extends string, S extends z.ZodType>(schema: S, key: K) => z.object({ [key]: idString } as Record<K, typeof idString>).and(schema);

/* ------------------------------ cơ sở ------------------------------ */
export async function createVenueAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  let id: string | undefined;
  const res = await runParsed(venueInfoSchema, fd, async (data) => {
    const user = await assertUser();
    id = (await createVenue(user, data)).id;
  });
  if (res.ok && id) redirect(`/owner/venues/${id}?created=1`);
  return res;
}

export async function updateVenueInfoAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runParsed(withId(venueInfoSchema, "venueId"), fd, async (d) => {
    await updateVenueInfo(await assertUser(), d.venueId, d);
    refresh();
    return "Đã lưu thông tin cơ sở.";
  });
}

export async function updateVenuePolicyAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runParsed(withId(venuePolicySchema, "venueId"), fd, async (d) => {
    await updateVenuePolicy(await assertUser(), d.venueId, d);
    refresh();
    return "Đã lưu chính sách đặt sân.";
  });
}

export async function setOperatingHoursAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const venueId = idString.safeParse(fd.get("venueId"));
  if (!venueId.success) return { ok: false, message: "Thiếu mã cơ sở." };
  return runParsed(operatingHoursSchema, fd, async (hours) => {
    await setOperatingHours(await assertUser(), venueId.data, hours);
    refresh();
    return "Đã lưu giờ hoạt động.";
  });
}

export async function setFacilitiesAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    const venueId = idString.parse(fd.get("venueId"));
    const codes = fd.getAll("facility").filter((v): v is string => typeof v === "string");
    await setFacilities(await assertUser(), venueId, codes);
    refresh();
    return "Đã lưu tiện ích.";
  });
}

export async function addVenueImageAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    const venueId = idString.parse(fd.get("venueId"));
    const file = fd.get("image");
    if (!(file instanceof File)) throw new Error("no-file");
    await addVenueImage(await assertUser(), venueId, file, String(fd.get("caption") ?? "").trim().slice(0, 100) || undefined);
    refresh();
    return "Đã tải ảnh lên.";
  });
}

export async function removeVenueImageAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await removeVenueImage(await assertUser(), idString.parse(fd.get("id"))); refresh(); return "Đã xóa ảnh."; });
}
export async function setCoverImageAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await setCoverImage(await assertUser(), idString.parse(fd.get("id"))); refresh(); return "Đã đặt làm ảnh đại diện."; });
}
export async function publishVenueAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await publishVenue(await assertUser(), idString.parse(fd.get("venueId"))); refresh(); revalidatePath("/"); return "Đã xuất bản cơ sở — khách có thể tìm và đặt sân."; });
}
export async function unpublishVenueAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await unpublishVenue(await assertUser(), idString.parse(fd.get("venueId"))); refresh(); revalidatePath("/"); return "Đã ẩn cơ sở khỏi trang tìm kiếm. Các đơn hiện có vẫn giữ nguyên."; });
}

/* ------------------------------ sân ------------------------------ */
export async function createCourtAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runParsed(withId(courtSchema, "venueId"), fd, async (d) => { await createCourt(await assertUser(), d.venueId, d); refresh(); return `Đã thêm ${d.name}.`; });
}
export async function updateCourtAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runParsed(withId(courtSchema, "id"), fd, async (d) => { await updateCourt(await assertUser(), d.id, d); refresh(); return "Đã lưu thông tin sân."; });
}
export async function setCourtStatusAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    const status = z.enum(["ACTIVE", "MAINTENANCE", "INACTIVE"]).parse(fd.get("status"));
    await setCourtStatus(await assertUser(), idString.parse(fd.get("id")), status);
    refresh();
    return "Đã đổi trạng thái sân.";
  });
}
export async function deleteCourtAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await deleteCourt(await assertUser(), idString.parse(fd.get("id"))); refresh(); return "Đã xóa sân."; });
}

/* ------------------------------ bảng giá ------------------------------ */
export async function createPricingRuleAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runParsed(withId(pricingRuleSchema, "venueId"), fd, async (d) => { await createPricingRule(await assertUser(), d.venueId, d); refresh(); return "Đã thêm quy tắc giá."; });
}
export async function updatePricingRuleAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runParsed(withId(pricingRuleSchema, "id"), fd, async (d) => { await updatePricingRule(await assertUser(), d.id, d); refresh(); return "Đã cập nhật quy tắc giá."; });
}
export async function togglePricingRuleAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await setPricingRuleActive(await assertUser(), idString.parse(fd.get("id")), fd.get("active") === "1"); refresh(); return "Đã cập nhật."; });
}
export async function deletePricingRuleAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await deletePricingRule(await assertUser(), idString.parse(fd.get("id"))); refresh(); return "Đã xóa quy tắc giá."; });
}

/* ------------------------------ dịch vụ thêm ------------------------------ */
export async function createServiceAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runParsed(withId(serviceSchema, "venueId"), fd, async (d) => { await createService(await assertUser(), d.venueId, d); refresh(); return "Đã thêm dịch vụ."; });
}
export async function updateServiceAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runParsed(withId(serviceSchema, "id"), fd, async (d) => { await updateService(await assertUser(), d.id, d); refresh(); return "Đã cập nhật dịch vụ."; });
}
export async function toggleServiceAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await setServiceActive(await assertUser(), idString.parse(fd.get("id")), fd.get("active") === "1"); refresh(); return "Đã cập nhật."; });
}

/* ------------------------------ khóa khung giờ ------------------------------ */
export async function createBlockAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runParsed(withId(blockSchema, "venueId"), fd, async (d) => { const r = await createBlock(await assertUser(), d.venueId, d); refresh(); return `Đã khóa khung giờ cho ${r.blocked} sân.`; });
}
export async function removeBlockAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await removeBlock(await assertUser(), idString.parse(fd.get("id"))); refresh(); return "Đã mở lại khung giờ."; });
}

/* ------------------------------ nhân viên ------------------------------ */
export async function createStaffAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runParsed(staffSchema, fd, async (d) => {
    await createStaff(await assertUser(), d, fd.getAll("permission").map(String), fd.getAll("venue").map(String));
    refresh();
    return "Đã tạo tài khoản nhân viên. Hãy gửi email và mật khẩu cho họ qua kênh an toàn.";
  });
}
export async function updateStaffAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    await updateStaff(await assertUser(), idString.parse(fd.get("id")), { title: String(fd.get("title") ?? "").trim() || undefined, permissions: fd.getAll("permission").map(String), venueIds: fd.getAll("venue").map(String) });
    refresh();
    return "Đã cập nhật nhân viên.";
  });
}
export async function toggleStaffAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await setStaffActive(await assertUser(), idString.parse(fd.get("id")), fd.get("active") === "1"); refresh(); return "Đã cập nhật nhân viên."; });
}
