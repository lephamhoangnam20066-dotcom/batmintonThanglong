import { describe, expect, it } from "vitest";
import { checkProductionEnv } from "@/lib/prod-env";

const GOOD = {
  DATABASE_URL: "postgresql://u:p4ss@ep-abc-pooler.ap-southeast-1.aws.neon.tech/app?sslmode=require",
  DIRECT_URL: "postgresql://u:p4ss@ep-abc.ap-southeast-1.aws.neon.tech/app?sslmode=require",
  SESSION_SECRET: "kJ8vQ2mZxW4nR7tYbL1cHd9sFgA3eUoP6iXqVz0MwN5yTB",
  CRON_SECRET: "c3f9a1d7e2b84a6f90d1c5e7",
  APP_URL: "https://cau-long.example.vn",
  PAYMENT_DEMO_ENABLED: "false",
  EMAIL_DRIVER: "smtp", SMTP_HOST: "smtp.example.vn", SMTP_USER: "u", SMTP_PASS: "p", EMAIL_FROM: "no-reply@example.vn",
  STORAGE_DRIVER: "s3", S3_BUCKET: "b", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "key",
  VERCEL: "1",
};
const run = (over: Record<string, string | undefined> = {}) => checkProductionEnv({ ...GOOD, ...over });
const has = (list: string[], name: string) => list.some((m) => m.startsWith(`${name}:`) || m.startsWith(`${name}=`) || m.startsWith(`${name}/`));

describe("checkProductionEnv", () => {
  it("cấu hình đầy đủ → không lỗi, không cảnh báo", () => {
    expect(run()).toEqual({ errors: [], warnings: [] });
  });

  it("môi trường trống → báo thiếu mọi biến bắt buộc", () => {
    const r = checkProductionEnv({});
    for (const k of ["DATABASE_URL", "SESSION_SECRET", "CRON_SECRET", "APP_URL"]) expect(has(r.errors, k), k).toBe(true);
  });

  it.each([
    ["DATABASE_URL trỏ localhost", { DATABASE_URL: "postgresql://u:p@localhost:5432/app" }, "DATABASE_URL"],
    ["DATABASE_URL không phải postgres", { DATABASE_URL: "mysql://u:p@host/app" }, "DATABASE_URL"],
    ["DATABASE_URL còn mật khẩu mẫu", { DATABASE_URL: "postgresql://sbb:sbb_dev_password@db.example.com/app?sslmode=require" }, "DATABASE_URL"],
    ["SESSION_SECRET ngắn", { SESSION_SECRET: "short" }, "SESSION_SECRET"],
    ["SESSION_SECRET mẫu", { SESSION_SECRET: "doi-gia-tri-nay-truoc-khi-trien-khai-it-nhat-32-ky-tu" }, "SESSION_SECRET"],
    ["SESSION_SECRET của test", { SESSION_SECRET: "test-secret-test-secret-test-secret-123456" }, "SESSION_SECRET"],
    ["SESSION_SECRET thiếu", { SESSION_SECRET: undefined }, "SESSION_SECRET"],
    ["CRON_SECRET ngắn", { CRON_SECRET: "abc" }, "CRON_SECRET"],
    ["CRON_SECRET mẫu", { CRON_SECRET: "doi-gia-tri-nay" }, "CRON_SECRET"],
    ["CRON_SECRET thiếu", { CRON_SECRET: undefined }, "CRON_SECRET"],
    ["APP_URL http", { APP_URL: "http://cau-long.example.vn" }, "APP_URL"],
    ["APP_URL localhost", { APP_URL: "https://localhost:3000" }, "APP_URL"],
    ["APP_URL rác", { APP_URL: "khong-phai-url" }, "APP_URL"],
    ["cổng giả lập bật", { PAYMENT_DEMO_ENABLED: "true" }, "PAYMENT_DEMO_ENABLED"],
    ["cổng giả lập bật (1)", { PAYMENT_DEMO_ENABLED: "1" }, "PAYMENT_DEMO_ENABLED"],
    ["seed demo được cho phép", { ALLOW_DEMO_SEED: "true" }, "ALLOW_DEMO_SEED"],
    ["smtp thiếu host", { SMTP_HOST: undefined }, "SMTP_HOST"],
    ["smtp thiếu mật khẩu", { SMTP_PASS: undefined }, "SMTP_USER/SMTP_PASS"],
    ["email driver lạ", { EMAIL_DRIVER: "sendgrid" }, "EMAIL_DRIVER"],
    ["s3 thiếu bucket", { S3_BUCKET: undefined }, "S3_BUCKET"],
    ["s3 thiếu khóa bí mật", { S3_SECRET_ACCESS_KEY: undefined }, "S3_SECRET_ACCESS_KEY"],
    ["storage local trên Vercel", { STORAGE_DRIVER: "local" }, "STORAGE_DRIVER=local"],
    ["storage lạ", { STORAGE_DRIVER: "ftp" }, "STORAGE_DRIVER"],
    ["pool không phải số", { DATABASE_POOL_MAX: "abc" }, "DATABASE_POOL_MAX"],
  ] as const)("lỗi: %s", (_n, over, name) => {
    const r = run(over as Record<string, string | undefined>);
    expect(has(r.errors, name), JSON.stringify(r.errors)).toBe(true);
  });

  it("CRON_SECRET trùng SESSION_SECRET là lỗi", () => {
    const same = GOOD.SESSION_SECRET;
    expect(has(run({ CRON_SECRET: same }).errors, "CRON_SECRET")).toBe(true);
  });

  it("cảnh báo (không chặn): outbox, storage local ngoài Vercel, thiếu DIRECT_URL, thiếu sslmode, pool lớn trên serverless", () => {
    expect(has(run({ EMAIL_DRIVER: "outbox" }).warnings, "EMAIL_DRIVER")).toBe(true);
    expect(run({ EMAIL_DRIVER: "outbox" }).errors).toEqual([]);
    const vps = run({ VERCEL: undefined, STORAGE_DRIVER: "local" });
    expect(vps.errors).toEqual([]);
    expect(has(vps.warnings, "STORAGE_DRIVER=local")).toBe(true);
    expect(has(run({ DIRECT_URL: undefined }).warnings, "DIRECT_URL")).toBe(true);
    expect(has(run({ DATABASE_URL: "postgresql://u:p@db.example.com/app" }).warnings, "DATABASE_URL")).toBe(true);
    expect(has(run({ DATABASE_POOL_MAX: "20" }).warnings, "DATABASE_POOL_MAX")).toBe(true);
    expect(run({ DATABASE_POOL_MAX: "5" })).toEqual({ errors: [], warnings: [] });
  });

  it("AI: chỉ kiểm khi có khóa; nhắc đặt hạn mức và mô hình; cap=0 và cap sai được báo", () => {
    expect(run({ ANTHROPIC_API_KEY: undefined })).toEqual({ errors: [], warnings: [] });
    const w = (o: Record<string, string>) => run({ ANTHROPIC_API_KEY: "k", ...o }).warnings.join("\n");
    expect(w({})).toContain("AI_DAILY_MESSAGE_CAP: chưa đặt");
    expect(w({})).toContain("AI_MODEL: chưa đặt");
    expect(w({ AI_DAILY_MESSAGE_CAP: "abc", AI_MODEL: "claude-haiku-5-5" })).toContain("không hợp lệ");
    expect(w({ AI_DAILY_MESSAGE_CAP: "0", AI_MODEL: "claude-haiku-5-5" })).toContain("đang bị TẮT");
    expect(run({ ANTHROPIC_API_KEY: "k", AI_DAILY_MESSAGE_CAP: "150", AI_MODEL: "claude-haiku-5-5" })).toEqual({ errors: [], warnings: [] });
  });

  it("thông báo KHÔNG bao giờ chứa giá trị bí mật", () => {
    const secrets = { DATABASE_URL: "postgresql://admin:SUPERSECRETPW@localhost/app", SESSION_SECRET: "SHORTSECRETVALUE", CRON_SECRET: "CRONSECRETVALUE", S3_SECRET_ACCESS_KEY: undefined, SMTP_PASS: "SMTPPASSWORDVALUE", SMTP_USER: undefined };
    const r = run(secrets as Record<string, string | undefined>);
    const all = [...r.errors, ...r.warnings].join("\n");
    expect(r.errors.length).toBeGreaterThan(0);
    for (const s of ["SUPERSECRETPW", "SHORTSECRETVALUE", "CRONSECRETVALUE", "SMTPPASSWORDVALUE"]) expect(all).not.toContain(s);
  });
});
