import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { failFrom, runAction } from "@/server/actions/helpers";
import { AppError } from "@/server/errors";

describe("failFrom — lỗi nào hiện ra cho người dùng", () => {
  it("lỗi kiểm tra đầu vào (zod) hiện đúng thông điệp quy tắc, KHÔNG phải 'lỗi hệ thống'", () => {
    const err = (() => { try { z.coerce.number().int().min(1, "Hãy chọn số sao.").parse(null); } catch (e) { return e; } })();
    const r = failFrom(err);
    expect(r).toMatchObject({ ok: false, message: "Hãy chọn số sao." });
    expect(r.message).not.toMatch(/hệ thống|Mã lỗi/);
  });
  it("lỗi nghiệp vụ hiện nguyên văn", () => {
    expect(failFrom(new AppError("POLICY", "Không được phép."))).toMatchObject({ message: "Không được phép." });
  });
  it("lỗi lạ chỉ hiện mã tra cứu, không lộ chi tiết nội bộ", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = failFrom(new Error("connection string postgres://secret@db"));
    expect(r.message).toMatch(/Mã lỗi: [0-9a-f]{8}/);
    expect(r.message).not.toMatch(/secret|postgres/);
    spy.mockRestore();
  });
  it("runAction: ném zod trong thân hàm → thông điệp kiểm tra, ok=false", async () => {
    const r = await runAction(undefined, async () => { z.string().uuid("Mã không hợp lệ").parse("abc"); });
    expect(r).toMatchObject({ ok: false, message: "Mã không hợp lệ" });
  });
});
