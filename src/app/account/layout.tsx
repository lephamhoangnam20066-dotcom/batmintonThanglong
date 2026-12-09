import { SiteHeader } from "@/components/layout/site-header";
import { SiteFooter } from "@/components/layout/site-footer";
import { DashboardShell, type NavItem } from "@/components/layout/dashboard-shell";
import { requireUser } from "@/server/auth/guards";
import { ChatWidget } from "@/components/ai/chat-widget";
import { db } from "@/server/db";
import { unreadConversationCount } from "@/server/services/messaging";

export const dynamic = "force-dynamic";

export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [unread, convos] = await Promise.all([
    db.notification.count({ where: { userId: user.id, readAt: null } }),
    unreadConversationCount("CUSTOMER", { userId: user.id }),
  ]);
  const items: NavItem[] = [
    { href: "/account", label: "Tổng quan", icon: "dashboard", exact: true },
    { href: "/account/bookings", label: "Lịch đặt sân", icon: "calendar" },
    { href: "/account/payments", label: "Giao dịch & hóa đơn", icon: "wallet" },
    { href: "/account/favorites", label: "Sân yêu thích", icon: "heart" },
    { href: "/account/promotions", label: "Khuyến mãi & điểm", icon: "tag" },
    { href: "/account/matches", label: "Trận đấu của tôi", icon: "trophy" },
    { href: "/account/groups", label: "Nhóm bạn", icon: "users" },
    { href: "/account/tournaments", label: "Giải đấu của tôi", icon: "trophy" },
    { href: "/account/messages", label: "Tin nhắn", icon: "message", badge: convos || undefined },
    { href: "/account/notifications", label: "Thông báo", icon: "bell", badge: unread || undefined },
    { href: "/account/reviews", label: "Đánh giá của tôi", icon: "star" },
    { href: "/account/support", label: "Hỗ trợ", icon: "support" },
    { href: "/account/profile", label: "Hồ sơ & bảo mật", icon: "user" },
  ];
  return (
    <>
      <SiteHeader />
      <main id="main"><DashboardShell title="Tài khoản của tôi" subtitle={user.fullName} items={items}>{children}</DashboardShell></main>
      <SiteFooter />
      <ChatWidget />
    </>
  );
}
