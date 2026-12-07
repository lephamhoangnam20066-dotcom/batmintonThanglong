import * as React from "react";
import { AlertTriangle, Inbox, Star } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/cn";

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-lg border bg-card shadow-sm", className)} {...props} />;
}
export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1 p-5 pb-3", className)} {...props} />;
}
export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("text-base font-semibold leading-tight", className)} {...props} />;
}
export function CardDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-sm text-muted-foreground", className)} {...props} />;
}
export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-5 pt-2", className)} {...props} />;
}

const badgeVariants = cva("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap", {
  variants: {
    tone: {
      success: "bg-success-bg text-success-fg",
      warning: "bg-warning-bg text-warning-fg",
      danger: "bg-danger-bg text-danger-fg",
      info: "bg-info-bg text-info-fg",
      neutral: "bg-neutral-bg text-neutral-fg",
      navy: "bg-navy text-white",
    },
  },
  defaultVariants: { tone: "neutral" },
});
export function Badge({ className, tone, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-md bg-neutral-bg", className)} />;
}

export function EmptyState({
  title,
  description,
  action,
  icon,
  className,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center gap-3 rounded-lg border border-dashed px-6 py-12 text-center", className)}>
      <div className="flex size-12 items-center justify-center rounded-full bg-surface-strong text-primary">{icon ?? <Inbox className="size-6" />}</div>
      <p className="text-base font-semibold">{title}</p>
      {description && <p className="max-w-md text-sm text-muted-foreground">{description}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ title = "Đã có lỗi xảy ra", description, action, code }: { title?: string; description?: string; action?: React.ReactNode; code?: string }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-lg border border-danger/30 bg-danger-bg px-6 py-10 text-center text-danger-fg">
      <AlertTriangle className="size-8" />
      <p className="text-base font-semibold">{title}</p>
      {description && <p className="max-w-md text-sm">{description}</p>}
      {code && <p className="text-xs opacity-80">Mã lỗi: {code}</p>}
      {action}
    </div>
  );
}

export function Alert({ tone = "info", children, className }: { tone?: "info" | "warning" | "danger" | "success"; children: React.ReactNode; className?: string }) {
  const map = { info: "bg-info-bg text-info-fg", warning: "bg-warning-bg text-warning-fg", danger: "bg-danger-bg text-danger-fg", success: "bg-success-bg text-success-fg" };
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("rounded-md px-4 py-3 text-sm", map[tone], className)}>
      {children}
    </div>
  );
}

export function RatingStars({ value, count, size = 14 }: { value: number; count?: number; size?: number }) {
  return (
    <span className="inline-flex items-center gap-1 text-sm" aria-label={`Đánh giá ${value.toFixed(1)} trên 5${count !== undefined ? `, ${count} lượt` : ""}`}>
      <Star className="fill-amber-400 text-amber-400" style={{ width: size, height: size }} aria-hidden />
      <span className="font-semibold">{value > 0 ? value.toFixed(1) : "Mới"}</span>
      {count !== undefined && count > 0 && <span className="text-muted-foreground">({count})</span>}
    </span>
  );
}

export function StatCard({ label, value, hint, icon, trend }: { label: string; value: React.ReactNode; hint?: string; icon?: React.ReactNode; trend?: { text: string; positive: boolean } }) {
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-1 truncate text-2xl font-bold tracking-tight">{value}</p>
        </div>
        {icon && <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-strong text-primary">{icon}</div>}
      </div>
      {(hint || trend) && (
        <p className="mt-2 text-xs text-muted-foreground">
          {trend && <span className={cn("mr-1 font-semibold", trend.positive ? "text-success-fg" : "text-danger-fg")}>{trend.text}</span>}
          {hint}
        </p>
      )}
    </Card>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Bảng đơn giản, cuộn ngang trên mobile. */
export function Table({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-x-auto rounded-lg border", className)}>
      <table className="w-full text-sm">{children}</table>
    </div>
  );
}
export const Th = ({ className, ...p }: React.ThHTMLAttributes<HTMLTableCellElement>) => (
  <th className={cn("whitespace-nowrap bg-surface px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground", className)} {...p} />
);
export const Td = ({ className, ...p }: React.TdHTMLAttributes<HTMLTableCellElement>) => <td className={cn("border-t px-4 py-3 align-middle", className)} {...p} />;
