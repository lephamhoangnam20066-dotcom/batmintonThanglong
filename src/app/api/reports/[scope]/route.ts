import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/auth/session";
import { getOwnerContext } from "@/server/services/owner-context";
import { adminReport, courtStats, ownerCustomers, ownerReport } from "@/server/services/reports";
import { hasRole, isAdminUser } from "@/lib/session-types";
import { isAppError } from "@/server/errors";
import { CSV_BOM, resolveRange, toCsv } from "@/lib/reports";
import { todayInTz } from "@/lib/time";
import { writeAudit } from "@/server/audit";

export const dynamic = "force-dynamic";

const csv = (name: string, body: string) =>
  new NextResponse(CSV_BOM + body, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const deny = (status: number, message: string) => NextResponse.json({ error: message }, { status, headers: { "cache-control": "no-store" } });

/**
 * Xuất CSV báo cáo. Quyền kiểm tra Ở ĐÂY (không tin giao diện): `owner` cần quyền xem doanh thu và chỉ lấy cơ sở trong phạm vi
 * của người gọi; `admin` cần vai trò tài chính/quản trị. Mọi lần xuất đều ghi nhật ký vì có dữ liệu khách hàng.
 */
export async function GET(req: Request, { params }: { params: Promise<{ scope: string }> }) {
  const { scope } = await params;
  const user = await getCurrentUser();
  if (!user) return deny(401, "Vui lòng đăng nhập.");
  const url = new URL(req.url);
  const range = resolveRange({ range: url.searchParams.get("range") ?? undefined, from: url.searchParams.get("from") ?? undefined, to: url.searchParams.get("to") ?? undefined }, todayInTz());
  const type = url.searchParams.get("type") ?? "series";
  const stamp = `${range.from}_${range.to}`;
  try {
    if (scope === "owner") {
      const ctx = await getOwnerContext(user).catch(() => null);
      if (!ctx) return deny(403, "Bạn không thuộc khu vực chủ sân.");
      const ids = ctx.selectedVenueIds;
      if (type === "customers") {
        if (!ctx.can("customer.view")) return deny(403, "Bạn chưa được cấp quyền xem khách hàng.");
        const { rows } = await ownerCustomers(ids, { sort: "spent", page: 1, pageSize: 5000 });
        await writeAudit({ actorId: user.id, actorSide: ctx.isOwner ? "OWNER" : "STAFF", action: "report.export", entityType: "report", ownerProfileId: ctx.scope.ownerProfileId, after: { type, rows: rows.length } });
        return csv(`khach-hang_${todayInTz()}.csv`, toCsv(["Tên", "SĐT", "Có tài khoản", "Lượt đặt hiệu lực", "Hoàn thành", "Hủy", "Vắng mặt", "Chi tiêu (VND)", "Lần đầu", "Lần cuối"], rows.map((c) => [c.name, c.phone, c.registered ? "Có" : "Không", c.bookings, c.completed, c.cancelled, c.noShow, c.spent, c.firstAt, c.lastAt])));
      }
      if (!ctx.can("revenue.view")) return deny(403, "Bạn chưa được cấp quyền xem báo cáo doanh thu.");
      if (type === "courts") {
        const rows = await courtStats(ids, range);
        return csv(`san_${stamp}.csv`, toCsv(["Sân", "Cơ sở", "Doanh thu (VND)", "Số đơn", "Giờ chơi"], rows.map((c) => [c.court, c.venue, c.revenue, c.bookings, c.hours])));
      }
      const r = await ownerReport(ids, range);
      await writeAudit({ actorId: user.id, actorSide: ctx.isOwner ? "OWNER" : "STAFF", action: "report.export", entityType: "report", ownerProfileId: ctx.scope.ownerProfileId, after: { type: "series", range: stamp } });
      return csv(`doanh-thu_${stamp}.csv`, toCsv(["Mốc thời gian", "Doanh thu hoàn thành (VND)", "Đã đặt chưa chơi (VND)", "Số đơn hiệu lực"], r.series.map((s) => [s.bucket, s.revenue, s.expected, s.bookings])));
    }
    if (scope === "admin") {
      if (!isAdminUser(user) || !hasRole(user, "ADMIN", "SUPER_ADMIN", "FINANCE")) return deny(403, "Bạn không có quyền xuất báo cáo hệ thống.");
      const r = await adminReport(range);
      await writeAudit({ actorId: user.id, actorSide: "ADMIN", action: "report.export", entityType: "report", after: { type, range: stamp } });
      if (type === "series") return csv(`he-thong-doanh-thu_${stamp}.csv`, toCsv(["Mốc thời gian", "Doanh thu hoàn thành (VND)", "Đã đặt chưa chơi (VND)", "Số đơn hiệu lực"], r.series.map((s) => [s.bucket, s.revenue, s.expected, s.bookings])));
      return csv(`co-so_${stamp}.csv`, toCsv(["Cơ sở", "Quận/huyện", "Doanh thu (VND)", "Số đơn", "Tỷ lệ hủy/từ chối/hết hạn (%)"], r.ranking.map((v) => [v.venue, v.district, v.revenue, v.bookings, v.cancelRate])));
    }
    return deny(404, "Không có loại báo cáo này.");
  } catch (e) {
    if (isAppError(e)) return deny(e.httpStatus, e.message);
    console.error("[report-export]", e);
    return deny(500, "Không xuất được báo cáo. Vui lòng thử lại.");
  }
}
