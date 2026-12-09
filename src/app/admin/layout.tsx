import { SiteHeader } from "@/components/layout/site-header";
import { SiteFooter } from "@/components/layout/site-footer";
import { DashboardShell, type NavItem } from "@/components/layout/dashboard-shell";
import { requireAdmin } from "@/server/auth/guards";
import { hasRole } from "@/lib/session-types";
import { db } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdmin();
  const [pendingOwners, openTickets] = await Promise.all([
    db.ownerProfile.count({ where: { verificationStatus: "PENDING" } }),
    db.supportTicket.count({ where: { status: { in: ["OPEN", "IN_PROGRESS"] } } }),
  ]);
  const full = hasRole(user, "ADMIN", "SUPER_ADMIN");
  const finance = hasRole(user, "FINANCE");
  const support = hasRole(user, "SUPPORT");
  const items: Array<NavItem & { show: boolean }> = [
    { href: "/admin", label: "Tổng quan", icon: "dashboard", exact: true, show: true },
    { href: "/admin/users", label: "Tài khoản", icon: "users", show: full },
    { href: "/admin/owners", label: "Chủ sân & xác minh", icon: "verify", badge: pendingOwners || undefined, show: full },
    { href: "/admin/venues", label: "Cơ sở & sân", icon: "store", show: full || support },
    { href: "/admin/bookings", label: "Đơn đặt", icon: "clipboard", show: full || finance || support },
    { href: "/admin/payments", label: "Thanh toán & hoàn tiền", icon: "wallet", show: full || finance },
    { href: "/admin/promotions", label: "Khuyến mãi", icon: "tag", show: full },
    { href: "/admin/reviews", label: "Đánh giá", icon: "star", show: full || support },
    { href: "/admin/tickets", label: "Hỗ trợ & khiếu nại", icon: "support", badge: openTickets || undefined, show: full || support },
    { href: "/admin/content", label: "Nội dung", icon: "content", show: full || support },
    { href: "/admin/reports", label: "Báo cáo hệ thống", icon: "reports", show: full || finance },
    { href: "/admin/audit", label: "Nhật ký hoạt động", icon: "audit", show: full },
    { href: "/admin/emails", label: "Email (outbox)", icon: "mail", show: full },
    { href: "/admin/settings", label: "Cấu hình nền tảng", icon: "settings", show: hasRole(user, "SUPER_ADMIN") || full },
  ];
  return (
    <>
      <SiteHeader />
      <main id="main">
        <DashboardShell title="Quản trị hệ thống" subtitle={user.fullName} items={items.filter((i) => i.show).map(({ show: _s, ...rest }) => rest)}>{children}</DashboardShell>
      </main>
      <SiteFooter />
    </>
  );
}
