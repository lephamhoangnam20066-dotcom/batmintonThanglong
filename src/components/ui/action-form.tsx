"use client";

import * as React from "react";
import { useActionState } from "react";
import { toast } from "sonner";
import { Field, FormMessage, Input, Select, SubmitButton, Textarea } from "./form";
import { Button } from "./button";
import { cn } from "@/lib/cn";
import { useDialogClose } from "./overlay";
import type { ActionState } from "@/server/actions/helpers";
import type { ButtonProps } from "./button";

const Ctx = React.createContext<ActionState>({ ok: false });
export const useFormState = () => React.useContext(Ctx);

/**
 * Form bọc một Server Action: tự quản lý trạng thái, thông báo lỗi/thành công và điền lại giá trị khi lỗi.
 * Các `FF*` bên trong tự đọc lỗi theo tên trường từ context → trang quản lý không phải lặp mã.
 */
export function ActionForm({
  action,
  children,
  submit = "Lưu",
  submitVariant,
  className,
  toastOnSuccess = true,
  hideMessage = false,
  onSuccess,
  footer,
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  children: React.ReactNode;
  submit?: string;
  submitVariant?: ButtonProps["variant"];
  className?: string;
  toastOnSuccess?: boolean;
  hideMessage?: boolean;
  onSuccess?: () => void;
  footer?: React.ReactNode;
}) {
  const closeDialog = useDialogClose();
  // Toast/đóng hộp thoại nằm TRONG phần tiếp nối của action (không trong useEffect) để vẫn chạy
  // khi form bị gỡ khỏi trang ngay sau khi lưu (ví dụ phần tử biến khỏi danh sách đã lọc).
  const wrapped = React.useCallback(
    async (prev: ActionState, fd: FormData) => {
      const result = await action(prev, fd);
      if (result.ok) {
        if (toastOnSuccess && result.message) toast.success(result.message);
        onSuccess?.();
        closeDialog?.();
      }
      return result;
    },
    [action, toastOnSuccess, onSuccess, closeDialog],
  );
  const [state, formAction] = useActionState(wrapped, { ok: false } as ActionState);
  const formRef = React.useRef<HTMLFormElement>(null);
  return (
    <Ctx.Provider value={state}>
      <form ref={formRef} action={formAction} className={cn("space-y-4", className)} noValidate>
        {!hideMessage && <FormMessage state={state.ok && toastOnSuccess ? null : state} />}
        {children}
        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton variant={submitVariant}>{submit}</SubmitButton>
          {footer}
        </div>
      </form>
    </Ctx.Provider>
  );
}

type Common = { name: string; label: string; hint?: string; required?: boolean; className?: string; defaultValue?: string | number | null };

function useField(name: string, defaultValue: Common["defaultValue"]) {
  const state = useFormState();
  return { error: state.fieldErrors?.[name], value: state.values?.[name] ?? (defaultValue ?? "") };
}

export function FFInput({ name, label, hint, required, className, defaultValue, ...rest }: Common & Omit<React.InputHTMLAttributes<HTMLInputElement>, "name" | "defaultValue">) {
  const { error, value } = useField(name, defaultValue);
  return (
    <Field label={label} name={name} error={error} hint={hint} required={required} className={className}>
      <Input defaultValue={String(value)} {...rest} />
    </Field>
  );
}

export function FFTextarea({ name, label, hint, required, className, defaultValue, ...rest }: Common & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "name" | "defaultValue">) {
  const { error, value } = useField(name, defaultValue);
  return (
    <Field label={label} name={name} error={error} hint={hint} required={required} className={className}>
      <Textarea defaultValue={String(value)} {...rest} />
    </Field>
  );
}

export function FFSelect({ name, label, hint, required, className, defaultValue, options, ...rest }: Common & { options: Array<{ value: string | number; label: string }> } & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "name" | "defaultValue">) {
  const { error, value } = useField(name, defaultValue);
  return (
    <Field label={label} name={name} error={error} hint={hint} required={required} className={className}>
      <Select defaultValue={String(value)} {...rest}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </Select>
    </Field>
  );
}

export function FFCheckbox({ name, label, hint, defaultChecked, className }: { name: string; label: string; hint?: string; defaultChecked?: boolean; className?: string }) {
  const state = useFormState();
  const checked = state.values ? state.values[name] === "on" : !!defaultChecked;
  return (
    <label className={cn("flex items-start gap-2.5 text-sm", className)}>
      <input type="checkbox" name={name} defaultChecked={checked} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
      <span><span className="font-medium">{label}</span>{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</span>
    </label>
  );
}

/** Nút hành động đơn lẻ (xóa, duyệt, từ chối…) gọi Server Action với một FormData nhỏ. */
export function ActionButton({
  action,
  fields,
  children,
  confirm,
  variant = "outline",
  size = "sm",
  className,
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  fields: Record<string, string>;
  children: React.ReactNode;
  confirm?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
}) {
  const [pending, start] = React.useTransition();
  return (
    <form
      className="inline"
      onSubmit={(e) => {
        e.preventDefault();
        if (confirm && !window.confirm(confirm)) return;
        const fd = new FormData();
        for (const [k, v] of Object.entries(fields)) fd.set(k, v);
        // Toast gọi trong phần tiếp nối của action: vẫn hiển thị dù nút bị gỡ khỏi trang sau khi lưu.
        start(async () => {
          const r = await action({ ok: false }, fd);
          if (r.message) (r.ok ? toast.success : toast.error)(r.message);
        });
      }}
    >
      <Button type="submit" variant={variant} size={size} className={className} loading={pending}>{children}</Button>
    </form>
  );
}
