import "server-only";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { StorageDriver } from "./types";

export const uploadDir = () => path.resolve(process.env.UPLOAD_DIR ?? path.join(process.cwd(), "uploads"));

/** Driver ghi vào ./uploads — chỉ dùng cho dev / máy chủ tự quản có đĩa bền. */
export const localDriver: StorageDriver = {
  name: "local",

  async put(key, bytes) {
    const full = path.join(uploadDir(), key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, bytes, { flag: "wx" });
  },

  async get(key) {
    const full = path.resolve(uploadDir(), key);
    if (!full.startsWith(uploadDir() + path.sep)) return null; // chống path traversal (lớp thứ hai sau KEY_RE)
    try {
      return await readFile(full);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  },

  async remove(key) {
    const full = path.resolve(uploadDir(), key);
    if (!full.startsWith(uploadDir() + path.sep)) return;
    await unlink(full).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
    });
  },
};
