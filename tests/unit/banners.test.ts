import { describe, expect, it } from "vitest";
import { isSafeBannerImage, parseBannerLink } from "@/lib/banners";

describe("parseBannerLink", () => {
  it("nhận đường dẫn nội bộ và https", () => {
    expect(parseBannerLink("/search?q=cau-giay")).toEqual({ kind: "internal", href: "/search?q=cau-giay" });
    expect(parseBannerLink("  /pricing  ")).toEqual({ kind: "internal", href: "/pricing" });
    expect(parseBannerLink("https://example.com/khuyen-mai")).toEqual({ kind: "external", href: "https://example.com/khuyen-mai" });
  });
  it.each([
    ["javascript:alert(1)"], ["JaVaScRiPt:alert(1)"], ["data:text/html,<script>1</script>"], ["vbscript:x"],
    ["//evil.example.com"], ["///evil.example.com"], ["/\\evil.example.com"], ["\\\\evil.example.com"],
    ["http://example.com"], ["ftp://example.com"], ["example.com"], ["https://user:pass@example.com"],
    ["/ok\nSet-Cookie: x=1"], ["/ok space"], ["/\u0000"], [""], ["   "], ["/" + "a".repeat(600)],
  ])("từ chối %j", (v) => { expect(parseBannerLink(v)).toBeNull(); });
  it("null/undefined → null", () => { expect(parseBannerLink(null)).toBeNull(); expect(parseBannerLink(undefined)).toBeNull(); });
});

describe("isSafeBannerImage", () => {
  it("chỉ nhận ảnh của chính site", () => {
    expect(isSafeBannerImage("/seed/banner-1.svg")).toBe(true);
    expect(isSafeBannerImage("/uploads/banners/2027/0123456789abcdef01234567.png")).toBe(true);
  });
  it.each([
    ["https://evil.example.com/x.png"], ["//evil.example.com/x.png"], ["/uploads/../../etc/passwd"], ["/uploads//x.png"], ["/other/x.png"],
    ["javascript:alert(1)"], ["/uploads/x.png?x=<script>"], ["/uploads/a b.png"], [""], [null], [undefined],
  ])("từ chối %j", (v) => { expect(isSafeBannerImage(v as string | null | undefined)).toBe(false); });
});
