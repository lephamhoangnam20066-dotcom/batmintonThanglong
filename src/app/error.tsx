"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/primitives";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  React.useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main id="main" className="mx-auto max-w-xl px-4 py-20">
      <ErrorState
        title="Có lỗi khi tải trang"
        description="Chúng tôi chưa thể hiển thị nội dung này. Bạn thử lại nhé; nếu lỗi lặp lại, hãy gửi mã lỗi cho bộ phận hỗ trợ."
        code={error.digest}
        action={<Button onClick={reset}>Thử lại</Button>}
      />
    </main>
  );
}
