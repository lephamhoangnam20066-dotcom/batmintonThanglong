"use client";

import * as React from "react";
import Link from "next/link";
import { LayoutDashboard, LogOut, Shield, Store, User as UserIcon, CalendarDays } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/overlay";
import { useT } from "@/lib/i18n/client";
import { hasRole, isAdminUser, type SessionUser } from "@/lib/session-types";
import { logoutAction } from "@/server/actions/auth";

export function Avatar({ user, size = 36 }: { user: Pick<SessionUser, "fullName" | "avatarUrl">; size?: number }) {
  const initials = user.fullName.trim().split(/\s+/).slice(-2).map((w) => w[0]?.toUpperCase() ?? "").join("");
  return user.avatarUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={user.avatarUrl} alt="" width={size} height={size} className="rounded-full object-cover" style={{ width: size, height: size }} />
  ) : (
    <span aria-hidden className="flex items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground" style={{ width: size, height: size }}>
      {initials}
    </span>
  );
}

export function UserMenu({ user }: { user: SessionUser }) {
  const { t } = useT();
  const [, startTransition] = React.useTransition();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex items-center gap-2 rounded-full p-1 pr-2 hover:bg-surface">
        <Avatar user={user} />
        {/* Tên luôn nằm trong DOM làm tên truy cập; ẩn bằng sr-only (không phải display:none) ở màn hình hẹp để nút vẫn có tên */}
        <span className="max-w-32 truncate text-sm font-semibold max-lg:sr-only">{user.fullName}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>{user.email ?? user.phone}</DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <Link href="/account"><LayoutDashboard className="size-4" />{t("nav.account")}</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/account/bookings"><CalendarDays className="size-4" />{t("nav.myBookings")}</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/account/profile"><UserIcon className="size-4" />Hồ sơ cá nhân</Link>
        </DropdownMenuItem>
        {(user.hasOwnerProfile || hasRole(user, "STAFF")) && (
          <DropdownMenuItem asChild>
            <Link href="/owner"><Store className="size-4" />{t("nav.ownerArea")}</Link>
          </DropdownMenuItem>
        )}
        {isAdminUser(user) && (
          <DropdownMenuItem asChild>
            <Link href="/admin"><Shield className="size-4" />{t("nav.adminArea")}</Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        {/* Gọi Server Action trực tiếp: nếu đặt <form> trong menu, Radix đóng menu và gỡ form khỏi DOM
            trước khi trình duyệt gửi form → đăng xuất "không có tác dụng". Đã gặp ở e2e. */}
        <DropdownMenuItem onSelect={() => startTransition(() => { void logoutAction(); })}>
          <LogOut className="size-4" />{t("nav.logout")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
