import { SiteHeader } from "@/components/layout/site-header";
import { SiteFooter } from "@/components/layout/site-footer";
import { DashboardShell, type NavItem } from "@/components/layout/dashboard-shell";
import { VenueSwitcher } from "@/components/layout/venue-switcher";
import { Alert } from "@/components/ui/primitives";
import { requireOwnerArea } from "@/server/auth/guards";
import { getOwnerContext } from "@/server/services/owner-context";
import { db } from "@/server/db";
import { unreadConversationCount } from "@/server/services/messaging";
import { ChatWidget } from "@/components/ai/chat-widget";

export const dynamic = "force-dynamic";

export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  const user = await requireOwnerArea();
  const ctx = await getOwnerContext(user);
  const pendingCount = await db.booking.count({ where: { venueId: { in: ctx.selectedVenueIds }, status: { in: ["PENDING_CONFIRMATION", "PENDING_PAYMENT"] } } });
  const unreadMsgs = ctx.can("message.reply") ? await unreadConversationCount("VENUE", { venueIds: ctx.selectedVenueIds }) : 0;
  const owner = ctx.isOwner ? await db.ownerProfile.findUnique({ where: { id: ctx.scope.ownerProfileId }, select: { verificationStatus: true, rejectionReason: true } }) : null;

  // Nhân viên chỉ thấy mục họ có quyền; quản lý nhân viên/khuyến mãi/cài đặt chỉ dành cho chủ sân.
  const all: Array<NavItem & { perm?: Parameters<typeof ctx.can>[0]; ownerOnly?: boolean }> = [
    { href: "/owner", label: "Tổng quan", icon: "dashboard", exact: true },
    { href: "/owner/bookings", label: "Đơn đặt", icon: "clipboard", badge: pendingCount || undefined, perm: "booking.manage" },
    { href: "/owner/schedule", label: "Lịch & khung giờ", icon: "schedule", perm: "schedule.manage" },
    { href: "/owner/venues", label: "Cơ sở", icon: "store", ownerOnly: true },
    { href: "/owner/courts", label: "Sân", icon: "courts", ownerOnly: true },
    { href: "/owner/pricing", label: "Bảng giá", icon: "wallet", perm: "pricing.view" },
    { href: "/owner/customers", label: "Khách hàng", icon: "users", perm: "customer.view" },
    { href: "/owner/promotions", label: "Khuyến mãi", icon: "tag", ownerOnly: true },
    { href: "/owner/reviews", label: "Đánh giá", icon: "star", perm: "review.reply" },
    { href: "/owner/messages", label: "Tin nhắn", icon: "message", badge: unreadMsgs || undefined, perm: "message.reply" },
    { href: "/owner/reports", label: "Báo cáo doanh thu", icon: "reports", perm: "revenue.view" },
    { href: "/owner/insights", label: "Dự báo & gợi ý giá", icon: "reports", perm: "revenue.view" },
    { href: "/owner/staff", label: "Nhân viên", icon: "staff", ownerOnly: true },
    { href: "/owner/settings", label: "Cài đặt", icon: "settings", ownerOnly: true },
  ];
  const items: NavItem[] = all.filter((i) => (i.ownerOnly ? ctx.isOwner : i.perm ? ctx.can(i.perm) : true)).map(({ perm: _p, ownerOnly: _o, ...rest }) => rest);

  return (
    <>
      <SiteHeader />
      <main id="main">
        <DashboardShell
          title={ctx.isOwner ? "Khu vực chủ sân" : "Khu vực nhân viên"}
          subtitle={user.fullName}
          items={items}
          switcher={<VenueSwitcher venues={ctx.venues} selected={ctx.selectedVenueId} />}
        >
          {owner && owner.verificationStatus === "PENDING" && (
            <Alert tone="warning" className="mb-4"><strong>Hồ sơ chủ sân đang chờ xác minh.</strong> Bạn có thể soạn cơ sở, sân và bảng giá; chỉ có thể xuất bản sau khi quản trị viên duyệt.</Alert>
          )}
          {owner && owner.verificationStatus === "REJECTED" && (
            <Alert tone="danger" className="mb-4"><strong>Hồ sơ chủ sân bị từ chối.</strong> {owner.rejectionReason ?? "Vui lòng liên hệ hỗ trợ để biết thêm chi tiết."}</Alert>
          )}
          {children}
        </DashboardShell>
      </main>
      <SiteFooter />
      <ChatWidget />
    </>
  );
}
