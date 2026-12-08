"use client";

import * as React from "react";
import Link from "next/link";
import { useActionState } from "react";
import { Field, FormMessage, Input, Select, SubmitButton, Textarea } from "@/components/ui/form";
import { Alert } from "@/components/ui/primitives";
import { useT } from "@/lib/i18n/client";
import { changePasswordAction, forgotPasswordAction, loginAction, registerAction, registerOwnerAction, resetPasswordAction, updateProfileAction } from "@/server/actions/auth";
import type { ActionState } from "@/server/actions/helpers";

const init: ActionState = { ok: false };
const v = (s: ActionState, k: string) => s.values?.[k] ?? "";

export function LoginForm({ next, notice }: { next?: string; notice?: string }) {
  const { t } = useT();
  const [state, action] = useActionState(loginAction, init);
  return (
    <form action={action} className="space-y-4" noValidate>
      {notice && <Alert tone="success">{notice}</Alert>}
      <FormMessage state={state} />
      <input type="hidden" name="next" value={next ?? ""} />
      <Field label={t("auth.identifier")} name="identifier" error={state.fieldErrors?.identifier} required>
        <Input type="text" autoComplete="username" inputMode="email" defaultValue={v(state, "identifier")} placeholder="ban@email.com hoặc 0912 345 678" />
      </Field>
      <Field label={t("auth.password")} name="password" error={state.fieldErrors?.password} required>
        <Input type="password" autoComplete="current-password" />
      </Field>
      <div className="flex justify-end">
        <Link href="/forgot-password" className="text-sm font-semibold text-primary hover:underline">{t("auth.forgot")}</Link>
      </div>
      <SubmitButton className="w-full" size="lg">{t("auth.login.title")}</SubmitButton>
    </form>
  );
}

export function RegisterForm() {
  const { t } = useT();
  const [state, action] = useActionState(registerAction, init);
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <Field label={t("auth.fullName")} name="fullName" error={state.fieldErrors?.fullName} required>
        <Input autoComplete="name" defaultValue={v(state, "fullName")} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("auth.email")} name="email" error={state.fieldErrors?.email} hint="Nhập email hoặc số điện thoại (ít nhất một)">
          <Input type="email" autoComplete="email" defaultValue={v(state, "email")} />
        </Field>
        <Field label={t("auth.phone")} name="phone" error={state.fieldErrors?.phone}>
          <Input type="tel" autoComplete="tel" inputMode="tel" defaultValue={v(state, "phone")} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("auth.password")} name="password" error={state.fieldErrors?.password} hint="Ít nhất 8 ký tự, gồm chữ và số" required>
          <Input type="password" autoComplete="new-password" />
        </Field>
        <Field label={t("auth.confirmPassword")} name="confirmPassword" error={state.fieldErrors?.confirmPassword} required>
          <Input type="password" autoComplete="new-password" />
        </Field>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="acceptTerms" className="mt-1 size-4 accent-[var(--primary)]" defaultChecked={v(state, "acceptTerms") === "on"} />
        <span>Tôi đồng ý với <Link href="/page/terms" className="font-semibold text-primary hover:underline">Điều khoản sử dụng</Link> và <Link href="/page/privacy" className="font-semibold text-primary hover:underline">Chính sách bảo mật</Link>.</span>
      </label>
      {state.fieldErrors?.acceptTerms && <p role="alert" className="text-xs font-medium text-danger">{state.fieldErrors.acceptTerms[0]}</p>}
      <SubmitButton className="w-full" size="lg">{t("auth.register.title")}</SubmitButton>
    </form>
  );
}

export function RegisterOwnerForm({ loggedIn }: { loggedIn: boolean }) {
  const [state, action] = useActionState(registerOwnerAction, init);
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      {!loggedIn && (
        <fieldset className="space-y-4 rounded-lg border p-4">
          <legend className="px-1 text-sm font-semibold">Tài khoản đăng nhập</legend>
          <Field label="Họ và tên người đại diện" name="fullName" error={state.fieldErrors?.fullName} required>
            <Input autoComplete="name" defaultValue={v(state, "fullName")} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email" name="email" error={state.fieldErrors?.email} required>
              <Input type="email" autoComplete="email" defaultValue={v(state, "email")} />
            </Field>
            <Field label="Mật khẩu" name="password" error={state.fieldErrors?.password} hint="Ít nhất 8 ký tự, gồm chữ và số" required>
              <Input type="password" autoComplete="new-password" />
            </Field>
          </div>
        </fieldset>
      )}
      <fieldset className="space-y-4 rounded-lg border p-4">
        <legend className="px-1 text-sm font-semibold">Thông tin doanh nghiệp / câu lạc bộ</legend>
        <Field label="Tên doanh nghiệp hoặc thương hiệu sân" name="businessName" error={state.fieldErrors?.businessName} required>
          <Input defaultValue={v(state, "businessName")} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="SĐT liên hệ" name="contactPhone" error={state.fieldErrors?.contactPhone} required>
            <Input type="tel" inputMode="tel" defaultValue={v(state, "contactPhone")} />
          </Field>
          <Field label="Mã số thuế" name="taxCode" error={state.fieldErrors?.taxCode} hint="Nếu có">
            <Input inputMode="numeric" defaultValue={v(state, "taxCode")} />
          </Field>
          <Field label="CCCD/CMND người đại diện" name="idNumber" error={state.fieldErrors?.idNumber} hint="Chỉ quản trị viên xem để xác minh">
            <Input inputMode="numeric" defaultValue={v(state, "idNumber")} />
          </Field>
          <Field label="Số giấy phép kinh doanh" name="businessLicenseNo" error={state.fieldErrors?.businessLicenseNo} hint="Nếu có">
            <Input defaultValue={v(state, "businessLicenseNo")} />
          </Field>
        </div>
        <Field label="Địa chỉ" name="address" error={state.fieldErrors?.address}>
          <Input defaultValue={v(state, "address")} />
        </Field>
      </fieldset>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="acceptTerms" className="mt-1 size-4 accent-[var(--primary)]" />
        <span>Tôi cam kết thông tin chính xác và đồng ý <Link href="/page/terms" className="font-semibold text-primary hover:underline">điều khoản dành cho chủ sân</Link>.</span>
      </label>
      {state.fieldErrors?.acceptTerms && <p role="alert" className="text-xs font-medium text-danger">{state.fieldErrors.acceptTerms[0]}</p>}
      <Alert tone="info">Hồ sơ sẽ được quản trị viên xem xét. Trong lúc chờ, bạn có thể soạn sẵn cơ sở nhưng chưa xuất bản được.</Alert>
      <SubmitButton className="w-full" size="lg">Gửi hồ sơ chủ sân</SubmitButton>
    </form>
  );
}

export function ForgotPasswordForm() {
  const [state, action] = useActionState(forgotPasswordAction, init);
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <Field label="Email của tài khoản" name="identifier" error={state.fieldErrors?.identifier} required>
        <Input type="email" autoComplete="email" defaultValue={v(state, "identifier")} />
      </Field>
      <SubmitButton className="w-full" size="lg">Gửi liên kết đặt lại</SubmitButton>
    </form>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, action] = useActionState(resetPasswordAction, init);
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="token" value={token} />
      <Field label="Mật khẩu mới" name="password" error={state.fieldErrors?.password} hint="Ít nhất 8 ký tự, gồm chữ và số" required>
        <Input type="password" autoComplete="new-password" />
      </Field>
      <Field label="Nhập lại mật khẩu mới" name="confirmPassword" error={state.fieldErrors?.confirmPassword} required>
        <Input type="password" autoComplete="new-password" />
      </Field>
      <SubmitButton className="w-full" size="lg">Đặt lại mật khẩu</SubmitButton>
    </form>
  );
}

export function ChangePasswordForm() {
  const [state, action] = useActionState(changePasswordAction, init);
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <Field label="Mật khẩu hiện tại" name="currentPassword" error={state.fieldErrors?.currentPassword} required>
        <Input type="password" autoComplete="current-password" />
      </Field>
      <Field label="Mật khẩu mới" name="password" error={state.fieldErrors?.password} required>
        <Input type="password" autoComplete="new-password" />
      </Field>
      <Field label="Nhập lại mật khẩu mới" name="confirmPassword" error={state.fieldErrors?.confirmPassword} required>
        <Input type="password" autoComplete="new-password" />
      </Field>
      <SubmitButton>Đổi mật khẩu</SubmitButton>
    </form>
  );
}

export function ProfileForm({ initial }: { initial: { fullName: string; email: string | null; phone: string; dateOfBirth: string; gender: string; address: string; preferredDistrict: string; skillLevel: string } }) {
  const [state, action] = useActionState(updateProfileAction, init);
  const val = (k: keyof typeof initial) => state.values?.[k] ?? initial[k] ?? "";
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Họ và tên" name="fullName" error={state.fieldErrors?.fullName} required><Input defaultValue={val("fullName")} /></Field>
        <Field label="Email" name="emailDisplay" hint="Email đăng nhập không đổi được ở đây"><Input defaultValue={initial.email ?? ""} disabled /></Field>
        <Field label="Số điện thoại" name="phone" error={state.fieldErrors?.phone}><Input type="tel" defaultValue={val("phone")} /></Field>
        <Field label="Ngày sinh" name="dateOfBirth" error={state.fieldErrors?.dateOfBirth}><Input type="date" defaultValue={val("dateOfBirth")} /></Field>
        <Field label="Giới tính" name="gender">
          <Select defaultValue={val("gender")}>
            <option value="">Không nêu</option><option value="male">Nam</option><option value="female">Nữ</option><option value="other">Khác</option>
          </Select>
        </Field>
        <Field label="Trình độ" name="skillLevel">
          <Select defaultValue={val("skillLevel") || "ANY"}>
            <option value="ANY">Chưa xác định</option><option value="BEGINNER">Mới chơi</option><option value="INTERMEDIATE">Trung bình</option><option value="ADVANCED">Khá – giỏi</option>
          </Select>
        </Field>
        <Field label="Khu vực thường chơi" name="preferredDistrict"><Input defaultValue={val("preferredDistrict")} placeholder="Ví dụ: Cầu Giấy" /></Field>
      </div>
      <Field label="Địa chỉ" name="address"><Textarea rows={2} defaultValue={val("address")} /></Field>
      <SubmitButton>Lưu hồ sơ</SubmitButton>
    </form>
  );
}
