import { cn } from "@/lib/cn";

/** Biểu tượng: quả cầu lông trên nền sân (vạch trắng). Dùng `currentColor` nên theo màu chủ đề. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={cn("size-9", className)} aria-hidden focusable="false">
      <rect width="40" height="40" rx="10" fill="var(--primary)" />
      <g stroke="var(--primary-foreground)" strokeWidth="1.4" fill="none" opacity="0.55">
        <rect x="5" y="9" width="30" height="22" rx="1.5" />
        <line x1="20" y1="9" x2="20" y2="31" />
        <line x1="5" y1="15" x2="35" y2="15" />
        <line x1="5" y1="25" x2="35" y2="25" />
      </g>
      <g transform="translate(21 19) rotate(-35)" fill="var(--primary-foreground)">
        <circle cx="0" cy="6.5" r="3.2" />
        <path d="M-3.2 5 L-8 -6 Q0 -9.5 8 -6 L3.2 5 Z" />
      </g>
    </svg>
  );
}

export function Logo({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark />
      {!compact && (
        <span className="leading-none">
          <span className="block text-base font-extrabold tracking-tight text-foreground">Cầu Lông</span>
          <span className="block text-[11px] font-semibold uppercase tracking-[0.18em] text-primary">Thông Minh</span>
        </span>
      )}
    </span>
  );
}
