/**
 * Giao diện tối thiểu của một nơi lưu ảnh. Mọi kiểm tra an toàn (magic bytes, 5 MB, không SVG, định dạng khóa)
 * nằm ở lớp trên (`index.ts`) nên driver chỉ làm việc I/O thuần.
 *
 * Quy ước lỗi: `get` trả `null` CHỈ khi đối tượng không tồn tại; mọi lỗi khác (mạng, quyền, cấu hình) phải ném ra
 * để route trả 502 — không được nuốt thành "không có ảnh" vì sẽ che sự cố lưu trữ.
 */
export interface StorageDriver {
  readonly name: string;
  put(key: string, bytes: Uint8Array, mime: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  remove(key: string): Promise<void>;
}
