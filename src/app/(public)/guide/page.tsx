import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Hướng dẫn đặt sân" };

const STEPS = [
  ["Tìm sân", "Nhập khu vực/tên sân, chọn ngày, giờ và thời lượng. Có thể lọc theo giá, khoảng cách, tiện ích hoặc hỏi trợ lý AI bằng một câu tiếng Việt."],
  ["Chọn cơ sở và sân", "Xem ảnh, nội quy, chính sách hủy và bảng giá của từng cơ sở. Lưới lịch trống cho thấy sân nào còn trống ở từng khung 30 phút."],
  ["Chọn ngày, giờ, thời lượng", "Bấm vào các ô trống liên tiếp để chọn. Bạn cũng có thể đặt lặp lại hàng tuần."],
  ["Hệ thống kiểm tra", "Khung giờ được kiểm tra lại tại thời điểm bạn xác nhận. Nếu vừa có người khác đặt trước, bạn sẽ được gợi ý sân hoặc giờ thay thế."],
  ["Xem tổng tiền", "Giá tính theo từng khung giờ (thấp điểm, cao điểm, cuối tuần, ngày lễ), cộng dịch vụ thêm, trừ mã giảm giá — hiển thị chi tiết trước khi bạn xác nhận."],
  ["Chọn cách thanh toán", "Thanh toán tại sân, chuyển khoản ngân hàng, hoặc cổng thanh toán trực tuyến (bản demo dùng cổng GIẢ LẬP, không trừ tiền thật)."],
  ["Nhận xác nhận", "Cơ sở tự động xác nhận sẽ báo ngay; cơ sở duyệt thủ công sẽ phản hồi trong thời hạn công bố. Bạn nhận thông báo trong web và email."],
  ["Đến sân chơi", "Hệ thống nhắc lịch trước giờ chơi. Cần đổi kế hoạch? Hủy hoặc yêu cầu đổi giờ theo chính sách của cơ sở."],
  ["Đánh giá", "Sau khi hoàn thành, bạn có thể đánh giá và đăng ảnh trải nghiệm để giúp người chơi khác."],
] as const;

export default function GuidePage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-bold tracking-tight">Hướng dẫn đặt sân</h1>
      <p className="mt-2 text-muted-foreground">Từ lúc tìm sân đến khi hoàn thành lượt chơi, mọi bước đều có trạng thái rõ ràng.</p>
      <ol className="mt-8 space-y-4">
        {STEPS.map(([title, body], i) => (
          <li key={title}>
            <Card className="flex gap-4 p-5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{i + 1}</span>
              <div><h2 className="font-semibold">{title}</h2><p className="mt-1 text-sm text-muted-foreground">{body}</p></div>
            </Card>
          </li>
        ))}
      </ol>
      <div className="mt-8 flex gap-3"><Button asChild size="lg"><Link href="/search">Tìm sân ngay</Link></Button><Button asChild variant="outline" size="lg"><Link href="/faq">Câu hỏi thường gặp</Link></Button></div>
    </div>
  );
}
