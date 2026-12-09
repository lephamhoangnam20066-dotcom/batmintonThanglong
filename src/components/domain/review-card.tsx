import Image from "next/image";
import { Stars } from "./review-form";
import { Badge } from "@/components/ui/primitives";

/** Một đánh giá (dùng ở trang khách/chủ sân/admin). Ảnh đính kèm lấy từ kho lưu trữ nội bộ. */
export function ReviewBody({ rating, comment, images, ownerReply, ownerRepliedAt, hidden, topics }: {
  rating: number; comment: string | null; images: Array<{ id: string; url: string }>; ownerReply: string | null; ownerRepliedAt: Date | null; hidden?: boolean; topics?: string[];
}) {
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2"><Stars value={rating} />{hidden && <Badge tone="neutral">Đã ẩn</Badge>}{topics?.map((t) => <Badge key={t} tone="info">{t}</Badge>)}</div>
      {comment ? <p>{comment}</p> : <p className="text-muted-foreground">(Không có nhận xét bằng chữ)</p>}
      {images.length > 0 && <ul className="flex flex-wrap gap-2">{images.map((i) => <li key={i.id}><a href={i.url} target="_blank" rel="noopener noreferrer"><Image src={i.url} alt="Ảnh khách đính kèm" width={96} height={96} unoptimized className="size-24 rounded-md border object-cover" /></a></li>)}</ul>}
      {ownerReply && <p className="rounded-md bg-surface p-3"><strong>Phản hồi của cơ sở:</strong> {ownerReply}{ownerRepliedAt && <span className="ml-1 text-xs text-muted-foreground">({ownerRepliedAt.toLocaleDateString("vi-VN")})</span>}</p>}
    </div>
  );
}
