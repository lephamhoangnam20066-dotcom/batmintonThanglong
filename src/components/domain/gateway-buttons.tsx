"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form";
import { demoGatewayDecisionAction } from "@/server/actions/payments";

export function GatewayButtons({ refCode }: { refCode: string }) {
  const [state, action, pending] = useActionState(demoGatewayDecisionAction, { ok: false });
  return (
    <form action={action} className="mt-5 space-y-3">
      <input type="hidden" name="ref" value={refCode} />
      <FormMessage state={state} />
      <div className="grid gap-2">
        <Button type="submit" name="decision" value="SUCCEEDED" size="lg" loading={pending}>Mô phỏng: Thanh toán THÀNH CÔNG</Button>
        <Button type="submit" name="decision" value="FAILED" variant="outline" disabled={pending}>Mô phỏng: Thanh toán THẤT BẠI</Button>
        <Button type="submit" name="decision" value="CANCELLED" variant="ghost" disabled={pending}>Hủy thanh toán</Button>
      </div>
    </form>
  );
}
