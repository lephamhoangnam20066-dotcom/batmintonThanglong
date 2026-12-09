import type { Metadata } from "next";
import Link from "next/link";
import { Mail, Phone, MapPin } from "lucide-react";
import { ContactForm } from "@/components/domain/contact-form";
import { Alert } from "@/components/ui/primitives";
import { getCurrentUser } from "@/server/auth/session";

export const metadata: Metadata = { title: "Liên hệ" };

export default async function ContactPage() {
  const user = await getCurrentUser();
  return (
    <div className="mx-auto grid max-w-5xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1fr_1.4fr]">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Liên hệ</h1>
        <p className="mt-2 text-muted-foreground">Cần hỗ trợ về đơn đặt, thanh toán hoặc muốn hợp tác? Gửi tin nhắn cho chúng tôi.</p>
        <ul className="mt-6 space-y-3 text-sm">
          <li className="flex items-center gap-3"><Mail className="size-5 text-primary" aria-hidden />hotro@sbb.demo</li>
          <li className="flex items-center gap-3"><Phone className="size-5 text-primary" aria-hidden />1900 0000 (số demo)</li>
          <li className="flex items-center gap-3"><MapPin className="size-5 text-primary" aria-hidden />Hà Nội, Việt Nam (địa chỉ minh họa)</li>
        </ul>
        {user && <Alert tone="info" className="mt-6">Đã có tài khoản? Gửi yêu cầu trong <Link className="font-semibold underline" href="/account/support">Trung tâm hỗ trợ</Link> để chúng tôi gắn với đơn đặt của bạn.</Alert>}
      </div>
      <ContactForm defaultName={user?.fullName} defaultEmail={user?.email ?? undefined} />
    </div>
  );
}
