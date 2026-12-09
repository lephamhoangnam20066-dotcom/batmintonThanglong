"use client";

import { useActionState } from "react";
import { Field, FormMessage, Input, SubmitButton, Textarea } from "@/components/ui/form";
import { contactAction } from "@/server/actions/contact";
import type { ActionState } from "@/server/actions/helpers";

export function ContactForm({ defaultName, defaultEmail }: { defaultName?: string; defaultEmail?: string }) {
  const [state, action] = useActionState(contactAction, { ok: false } as ActionState);
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Họ và tên" name="name" error={state.fieldErrors?.name} required><Input defaultValue={state.values?.name ?? defaultName} autoComplete="name" /></Field>
        <Field label="Email" name="email" error={state.fieldErrors?.email} required><Input type="email" defaultValue={state.values?.email ?? defaultEmail} autoComplete="email" /></Field>
      </div>
      <Field label="Tiêu đề" name="subject" error={state.fieldErrors?.subject} required><Input defaultValue={state.values?.subject} /></Field>
      <Field label="Nội dung" name="message" error={state.fieldErrors?.message} required><Textarea rows={6} defaultValue={state.values?.message} /></Field>
      {/* Ô bẫy chống bot: ẩn khỏi người dùng thật và công nghệ hỗ trợ */}
      <div aria-hidden className="hidden"><input name="website" tabIndex={-1} autoComplete="off" /></div>
      <SubmitButton size="lg">Gửi liên hệ</SubmitButton>
    </form>
  );
}
