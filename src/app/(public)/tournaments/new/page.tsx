import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { TournamentForm } from "@/components/domain/tournament-actions";
import { Alert, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { getCurrentUser } from "@/server/auth/session";
import { canOrganize, organizerVenues } from "@/server/services/tournaments";
import { todayInTz } from "@/lib/time";

export const metadata: Metadata = { title: "Tổ chức giải đấu", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function NewTournamentPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/tournaments/new");
  if (!canOrganize(user)) return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6"><Alert tone="info">Chỉ chủ sân đã được duyệt hoặc quản trị viên mới tổ chức được giải đấu. <Link href="/tournaments" className="font-semibold underline">Xem các giải đang mở</Link></Alert></div>
  );
  const venues = await organizerVenues(user);
  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
      <Card><CardHeader><CardTitle>Tổ chức giải đấu</CardTitle></CardHeader><CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">Giải loại trực tiếp: thua một trận là bị loại. Bạn tạo giải ở dạng nháp, kiểm tra lại rồi mới mở đăng ký. Lệ phí chỉ để thông tin — hãy thu trực tiếp từ các đội, hệ thống không giữ hay thu hộ tiền.</p>
        <TournamentForm venues={venues} minDate={todayInTz()} />
      </CardContent></Card>
    </div>
  );
}
