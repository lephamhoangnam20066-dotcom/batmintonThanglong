import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { config } from "dotenv";
import pg from "pg";

const PORT = 3210;
let server: ChildProcess | undefined;

export function e2eDatabaseUrl(): string {
  config({ quiet: true });
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error("Thiếu DATABASE_URL để suy ra DB e2e");
  return base.replace(/\/[^/?]+(\?|$)/, "/smartbadminton_e2e$1");
}

async function ensureDatabase(url: string) {
  const name = new URL(url).pathname.slice(1);
  if (!/^[a-z0-9_]+$/.test(name) || !name.endsWith("_e2e")) throw new Error(`Tên DB e2e không an toàn: ${name}`);
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (!rowCount) await client.query(`CREATE DATABASE "${name}"`);
  } finally {
    await client.end();
  }
}

async function waitForHealth(timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://localhost:${PORT}/api/health`);
      if (res.ok) return;
    } catch { /* chưa lên */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("Server e2e không khởi động được trong thời gian cho phép");
}

export default async function setup() {
  const url = e2eDatabaseUrl();
  await ensureDatabase(url);
  const { NODE_ENV: _omit, ...rest } = process.env;
  const env = { ...rest, DATABASE_URL: url, DIRECT_URL: url } as unknown as NodeJS.ProcessEnv;
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env, stdio: "pipe" });
  execFileSync("npx", ["tsx", "prisma/seed.ts", "--reset"], { env, stdio: "pipe" });

  if (!existsSync(".next/BUILD_ID")) execFileSync("npx", ["next", "build"], { env, stdio: "pipe" });

  server = spawn("npx", ["next", "start", "-p", String(PORT)], {
    env: { ...env, NODE_ENV: "production", APP_URL: `http://localhost:${PORT}`, PAYMENT_DEMO_ENABLED: "true", EMAIL_DRIVER: "outbox", CRON_SECRET: "e2e-cron-secret", SESSION_SECRET: "e2e-secret-e2e-secret-e2e-secret-123" },
    stdio: "ignore",
    detached: false,
  });
  await waitForHealth(60_000);
  process.env.E2E_DATABASE_URL = url;
  // Thư mục cache phiên đăng nhập CHỈ sống trong lần chạy này (DB được seed lại mỗi lần nên phiên cũ vô nghĩa)
  const sessionDir = mkdtempSync(path.join(tmpdir(), "sbb-e2e-sessions-"));
  process.env.E2E_SESSION_DIR = sessionDir;
  return async () => {
    server?.kill("SIGTERM");
    rmSync(sessionDir, { recursive: true, force: true });
  };
}
