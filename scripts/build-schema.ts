/**
 * Sinh prisma/schema.prisma từ prisma/schema.draft.prisma.
 *
 * Draft viết bằng camelCase cho gọn; script này tự thêm:
 *  - @map("snake_case") cho mọi cột vô hướng/enum, @@map cho enum
 *  - @db.Uuid cho `id` và mọi khóa ngoại `*Id` kiểu String
 *  - @db.Timestamptz(3) cho DateTime (trừ khi đã khai báo @db.Date)
 *
 * Chạy: npm run db:schema
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const draftPath = resolve(root, "prisma/schema.draft.prisma");
const outPath = resolve(root, "prisma/schema.prisma");

const toSnake = (s: string) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toLowerCase();

const lines = readFileSync(draftPath, "utf8").split("\n");

const modelNames = new Set<string>();
const enumNames = new Set<string>();
for (const line of lines) {
  const m = line.match(/^model\s+(\w+)\s*\{/);
  if (m?.[1]) modelNames.add(m[1]);
  const e = line.match(/^enum\s+(\w+)\s*\{/);
  if (e?.[1]) enumNames.add(e[1]);
}

type Block = "none" | "model" | "enum" | "other";
let block: Block = "none";
let currentEnum = "";
const out: string[] = [
  "// =====================================================================",
  "// FILE ĐƯỢC SINH TỰ ĐỘNG từ prisma/schema.draft.prisma — KHÔNG sửa tay.",
  "// Chạy `npm run db:schema` sau khi sửa draft.",
  "// =====================================================================",
  "",
];

let skippedHeader = true;
for (const raw of lines) {
  // bỏ phần chú thích đầu file của draft (đến trước khối generator)
  if (skippedHeader) {
    if (raw.startsWith("generator ")) skippedHeader = false;
    else continue;
  }

  const blockStart = raw.match(/^(model|enum|generator|datasource)\s+(\w+)\s*\{/);
  if (blockStart) {
    block = blockStart[1] === "model" ? "model" : blockStart[1] === "enum" ? "enum" : "other";
    if (block === "enum") currentEnum = blockStart[2] ?? "";
    out.push(raw);
    continue;
  }

  if (raw.startsWith("}")) {
    if (block === "enum") out.push(`  @@map("${toSnake(currentEnum)}")`);
    block = "none";
    out.push(raw);
    continue;
  }

  if (block !== "model") {
    out.push(raw);
    continue;
  }

  const trimmed = raw.trim();
  if (trimmed === "" || trimmed.startsWith("//") || trimmed.startsWith("@@")) {
    out.push(raw);
    continue;
  }

  const m = raw.match(/^(\s*)(\w+)(\s+)(\w+)(\[\]|\?)?(.*)$/);
  if (!m) {
    out.push(raw);
    continue;
  }
  const [, indent = "", name = "", , type = "", modifier = "", restAll = ""] = m;

  if (modelNames.has(type)) {
    out.push(raw); // trường quan hệ — giữ nguyên
    continue;
  }

  // tách chú thích cuối dòng
  const commentIdx = restAll.indexOf(" //");
  const attrs = commentIdx >= 0 ? restAll.slice(0, commentIdx) : restAll;
  const comment = commentIdx >= 0 ? restAll.slice(commentIdx) : "";

  const additions: string[] = [];
  const isEnum = enumNames.has(type);

  if (!attrs.includes("@db.")) {
    if (type === "String" && modifier !== "[]" && (name === "id" || /Id$/.test(name))) {
      additions.push("@db.Uuid");
    }
    if (type === "DateTime") additions.push("@db.Timestamptz(3)");
  }
  const snake = toSnake(name);
  if (snake !== name && !attrs.includes("@map(")) additions.push(`@map("${snake}")`);

  void isEnum;
  const prefix = `${indent}${name} ${type}${modifier}`;
  out.push(`${prefix}${attrs}${additions.length ? " " + additions.join(" ") : ""}${comment}`);
}

writeFileSync(outPath, out.join("\n"));
console.log(`✔ Đã sinh ${outPath} (${modelNames.size} model, ${enumNames.size} enum)`);
