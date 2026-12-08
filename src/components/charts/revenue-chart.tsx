"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Legend } from "./chart-card";
import { formatVND, formatVNDCompact } from "@/lib/money";

export interface RevenuePoint { bucket: string; revenue: number; expected: number; bookings: number }

const short = (b: string, weekly: boolean) => { const [, m, d] = b.split("-"); return weekly ? `Tuần ${d}/${m}` : `${d}/${m}`; };

function Tip({ active, payload, weekly }: { active?: boolean; payload?: ReadonlyArray<{ payload?: unknown }>; weekly: boolean }) {
  if (!active || !payload?.length) return null;
  const p = payload[0]!.payload as RevenuePoint;
  return (
    <div role="status" className="rounded-lg border bg-card px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold">{weekly ? `Tuần bắt đầu ${p.bucket.split("-").reverse().join("/")}` : p.bucket.split("-").reverse().join("/")}</p>
      <p className="flex items-center justify-between gap-6"><span className="flex items-center gap-1.5"><i className="inline-block size-2.5 rounded-sm" style={{ background: "var(--viz-1)" }} />Đã hoàn thành</span><b>{formatVND(p.revenue)}</b></p>
      <p className="flex items-center justify-between gap-6"><span className="flex items-center gap-1.5"><i className="inline-block size-2.5 rounded-sm" style={{ background: "var(--viz-2)" }} />Đã đặt, chưa chơi</span><b>{formatVND(p.expected)}</b></p>
      <p className="mt-1 border-t pt-1 text-muted-foreground">{p.bookings} đơn hiệu lực</p>
    </div>
  );
}

/** Cột chồng: doanh thu đã hoàn thành + doanh thu dự kiến (đã đặt, chưa chơi). Cột ≤ 24px, đỉnh bo 4px, khe 2px màu nền giữa các đoạn. */
export function RevenueChart({ data, weekly }: { data: RevenuePoint[]; weekly: boolean }) {
  const total = data.reduce((n, p) => n + p.revenue + p.expected, 0);
  return (
    <div>
      <Legend items={[{ label: "Đã hoàn thành", color: "var(--viz-1)" }, { label: "Đã đặt, chưa chơi", color: "var(--viz-2)" }]} />
      <div role="img" aria-label={`Biểu đồ cột doanh thu theo ${weekly ? "tuần" : "ngày"}, tổng ${formatVND(total)}. Xem bảng dữ liệu bên dưới để đọc chi tiết.`} className="h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="20%">
            <CartesianGrid vertical={false} stroke="var(--viz-grid)" strokeWidth={1} />
            <XAxis dataKey="bucket" tickFormatter={(b: string) => short(b, weekly)} tick={{ fill: "var(--viz-axis)", fontSize: 11 }} tickLine={false} axisLine={{ stroke: "var(--viz-grid)" }} minTickGap={16} />
            <YAxis tickFormatter={(v: number) => formatVNDCompact(v)} tick={{ fill: "var(--viz-axis)", fontSize: 11 }} tickLine={false} axisLine={false} width={52} />
            <Tooltip content={(p) => <Tip active={p.active} payload={p.payload} weekly={weekly} />} cursor={{ fill: "var(--viz-grid)", opacity: 0.45 }} />
            <Bar dataKey="revenue" stackId="r" fill="var(--viz-1)" stroke="var(--card)" strokeWidth={2} maxBarSize={24} radius={[0, 0, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="expected" stackId="r" fill="var(--viz-2)" stroke="var(--card)" strokeWidth={2} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export interface CountPoint { bucket: string; users: number }
/** Cột đơn (một chuỗi): số tài khoản mới. Không cần chú giải — tiêu đề đã nêu. */
export function CountChart({ data, weekly, label }: { data: CountPoint[]; weekly: boolean; label: string }) {
  return (
    <div role="img" aria-label={`Biểu đồ cột ${label} theo ${weekly ? "tuần" : "ngày"}. Xem bảng dữ liệu bên dưới.`} className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="20%">
          <CartesianGrid vertical={false} stroke="var(--viz-grid)" strokeWidth={1} />
          <XAxis dataKey="bucket" tickFormatter={(b: string) => short(b, weekly)} tick={{ fill: "var(--viz-axis)", fontSize: 11 }} tickLine={false} axisLine={{ stroke: "var(--viz-grid)" }} minTickGap={16} />
          <YAxis allowDecimals={false} tick={{ fill: "var(--viz-axis)", fontSize: 11 }} tickLine={false} axisLine={false} width={32} />
          <Tooltip cursor={{ fill: "var(--viz-grid)", opacity: 0.45 }} contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }} labelFormatter={(b) => String(b).split("-").reverse().join("/")} formatter={(v) => [String(v), label]} />
          <Bar dataKey="users" fill="var(--viz-1)" maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export interface MonthPoint { bucket: string; revenue: number }
/** Chi tiêu theo tháng (khách hàng). */
export function MonthlySpendChart({ data }: { data: MonthPoint[] }) {
  return (
    <div role="img" aria-label="Biểu đồ cột chi tiêu đặt sân theo tháng. Xem bảng dữ liệu bên dưới." className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="30%">
          <CartesianGrid vertical={false} stroke="var(--viz-grid)" strokeWidth={1} />
          <XAxis dataKey="bucket" tickFormatter={(b: string) => `T${Number(b.slice(5, 7))}/${b.slice(2, 4)}`} tick={{ fill: "var(--viz-axis)", fontSize: 11 }} tickLine={false} axisLine={{ stroke: "var(--viz-grid)" }} />
          <YAxis tickFormatter={(v: number) => formatVNDCompact(v)} tick={{ fill: "var(--viz-axis)", fontSize: 11 }} tickLine={false} axisLine={false} width={52} />
          <Tooltip cursor={{ fill: "var(--viz-grid)", opacity: 0.45 }} contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }} labelFormatter={(b) => `Tháng ${Number(String(b).slice(5, 7))}/${String(b).slice(0, 4)}`} formatter={(v) => [formatVND(Number(v)), "Chi tiêu"]} />
          <Bar dataKey="revenue" fill="var(--viz-1)" maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export interface ForecastPoint { bucket: string; pct: number }
/** Công suất dự báo 7 ngày tới (%), một chuỗi. */
export function ForecastChart({ data }: { data: ForecastPoint[] }) {
  return (
    <div role="img" aria-label="Biểu đồ cột công suất dự báo 7 ngày tới. Xem bảng dữ liệu bên dưới." className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="25%">
          <CartesianGrid vertical={false} stroke="var(--viz-grid)" strokeWidth={1} />
          <XAxis dataKey="bucket" tickFormatter={(b: string) => `${b.slice(8)}/${b.slice(5, 7)}`} tick={{ fill: "var(--viz-axis)", fontSize: 11 }} tickLine={false} axisLine={{ stroke: "var(--viz-grid)" }} />
          <YAxis domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} tick={{ fill: "var(--viz-axis)", fontSize: 11 }} tickLine={false} axisLine={false} width={40} />
          <Tooltip cursor={{ fill: "var(--viz-grid)", opacity: 0.45 }} contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }} labelFormatter={(b) => String(b).split("-").reverse().join("/")} formatter={(v) => [`${v}%`, "Công suất dự báo"]} />
          <Bar dataKey="pct" fill="var(--viz-1)" maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
