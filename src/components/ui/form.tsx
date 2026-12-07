"use client";

import * as React from "react";
import { useFormStatus } from "react-dom";
import { cn } from "@/lib/cn";
import { Button, type ButtonProps } from "./button";

const fieldBase =
  "w-full rounded-md border bg-background px-3 text-sm placeholder:text-muted-foreground/70 disabled:opacity-60 aria-[invalid=true]:border-danger";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...props },
  ref,
) {
  return <input ref={ref} className={cn(fieldBase, "h-11", className)} {...props} />;
});

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...props },
  ref,
) {
  return <textarea ref={ref} className={cn(fieldBase, "min-h-24 py-2", className)} {...props} />;
});

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, ...props },
  ref,
) {
  return (
    <select ref={ref} className={cn(fieldBase, "h-11 pr-8", className)} {...props}>
      {children}
    </select>
  );
});

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("mb-1.5 block text-sm font-medium", className)} {...props} />;
}

/** Nhãn + ô nhập + gợi ý + lỗi theo trường, nối `aria-describedby`/`aria-invalid` tự động. */
export function Field({
  label,
  name,
  error,
  hint,
  required,
  children,
  className,
}: {
  label: string;
  name: string;
  error?: string | string[] | undefined;
  hint?: string;
  required?: boolean;
  children: React.ReactElement<{ id?: string; name?: string; "aria-invalid"?: boolean; "aria-describedby"?: string }>;
  className?: string;
}) {
  const id = React.useId();
  const msg = Array.isArray(error) ? error[0] : error;
  const describedBy = [hint ? `${id}-hint` : null, msg ? `${id}-err` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className={className}>
      <Label htmlFor={id}>
        {label}
        {required && <span className="text-danger" aria-hidden> *</span>}
      </Label>
      {React.cloneElement(children, { id, name, "aria-invalid": msg ? true : undefined, "aria-describedby": describedBy })}
      {hint && !msg && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {msg && (
        <p id={`${id}-err`} role="alert" className="mt-1 text-xs font-medium text-danger">
          {msg}
        </p>
      )}
    </div>
  );
}

/** Nút gửi tự vô hiệu hóa + spinner khi form đang xử lý (chống bấm đúp). */
export function SubmitButton({ children, ...props }: Omit<ButtonProps, "type" | "loading">) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" loading={pending} {...props}>
      {children}
    </Button>
  );
}

/** Thông báo kết quả của một Server Action (thành công / lỗi nghiệp vụ). */
export function FormMessage({ state }: { state: { ok?: boolean; message?: string } | null | undefined }) {
  if (!state?.message) return null;
  return (
    <div
      role={state.ok ? "status" : "alert"}
      aria-live="polite"
      className={cn(
        "whitespace-pre-line rounded-md px-3 py-2 text-sm font-medium",
        state.ok ? "bg-success-bg text-success-fg" : "bg-danger-bg text-danger-fg",
      )}
    >
      {state.message}
    </div>
  );
}
