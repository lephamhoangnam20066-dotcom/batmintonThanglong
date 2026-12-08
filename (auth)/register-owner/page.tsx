import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RegisterOwnerForm } from "@/components/auth/auth-forms";
import { getCurrentUser } from "@/server/auth/session";

export const metadata: Metadata = { title: "Đăng ký chủ sân" };

export default async function RegisterOwnerPage() {
  const user = await getCurrentUser();
  if (user?.hasOwnerProfile) redirect("/owner");
  return (
    <>
      <h1 className="text-2xl font-bold">Đăng ký chủ sân</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">
        {user ? `Đang đăng nhập là ${user.fullName}. Điền thông tin doanh nghiệp để gửi hồ sơ xác minh.` : "Tạo tài khoản và gửi hồ sơ xác minh để đưa cơ sở của bạn lên nền tảng."}
      </p>
      <RegisterOwnerForm loggedIn={!!user} />
    </>
  );
}
