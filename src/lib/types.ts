/** Dữ liệu hiển thị thẻ sân — dùng chung cho trang chủ, tìm kiếm, bản đồ, yêu thích. */
export interface VenueCardData {
  id: string;
  slug: string;
  name: string;
  address: string;
  district: string;
  city: string;
  coverImageUrl: string | null;
  ratingAvg: number;
  ratingCount: number;
  minPricePerHour: number | null;
  courtCount: number;
  closeMinute: number | null;
  facilityCodes: string[];
  distanceKm?: number;
  /** Số sân còn trống ở khung giờ đang tìm (chỉ có khi tìm theo giờ) */
  freeCourts?: number;
  /** Giá thực tế của khung giờ đang tìm (tổng tiền) */
  quotedTotal?: number;
  latitude: number;
  longitude: number;
  bookingMode: "AUTO" | "MANUAL";
}
