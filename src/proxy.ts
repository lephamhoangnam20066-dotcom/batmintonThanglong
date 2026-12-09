import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/constants";

/**
 * Proxy (trước là middleware) — CHUYỂN HƯỚNG LẠC QUAN, không phải lớp bảo mật duy nhất.
 * Chỉ kiểm tra có cookie phiên hay không để người chưa đăng nhập không phải chờ render;
 * việc xác thực phiên thật và kiểm quyền theo vai trò/tài nguyên nằm ở layout + service (docs/02 mục 6).
 */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const protectedArea = /^\/(account|owner|admin)(\/|$)/.test(pathname);

  if (protectedArea && !req.cookies.has(SESSION_COOKIE)) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }

  // Cho Server Component biết đường dẫn hiện tại (để tạo ?next= khi cần đăng nhập)
  const headers = new Headers(req.headers);
  headers.set("x-pathname", pathname + search);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|seed/|uploads/|api/health).*)"],
};
