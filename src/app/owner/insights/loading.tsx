import { Skeleton } from "@/components/ui/primitives";

/**
 * Khung chờ cho trang báo cáo (truy vấn tổng hợp nặng hơn các trang khác). CHỈ đặt ở các trang này trong khu vực đăng nhập:
 * `loading.tsx` bật streaming nên `notFound()` bên dưới sẽ trả HTTP 200 (soft-404) — không đặt ở trang công khai/trang có chi tiết theo mã.
 */
export default function Loading() {
  return (
    <div role="status" aria-label="Đang tải báo cáo" className="space-y-4">
      <Skeleton className="h-8 w-64" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>
      <Skeleton className="h-72" />
      <span className="sr-only">Đang tải số liệu…</span>
    </div>
  );
}
