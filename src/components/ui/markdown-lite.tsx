import * as React from "react";

/**
 * Render Markdown tối giản AN TOÀN cho nội dung CMS (tiêu đề, đoạn, danh sách, trích dẫn, **đậm**, *nghiêng*, liên kết nội bộ/https).
 * Không dùng dangerouslySetInnerHTML: mọi thứ là React node → không thể chèn HTML/script từ nội dung do admin nhập.
 */
export function inline(text: string, keyPrefix: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\((?:https?:\/\/|\/)[^)\s]+\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const key = `${keyPrefix}-${i++}`;
    if (tok.startsWith("**")) out.push(<strong key={key}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith("*")) out.push(<em key={key}>{tok.slice(1, -1)}</em>);
    else {
      const [, label, href] = /\[([^\]]+)\]\(([^)]+)\)/.exec(tok)!;
      out.push(<a key={key} href={href} className="font-semibold text-primary underline" {...(href!.startsWith("http") ? { rel: "noopener noreferrer", target: "_blank" } : {})}>{label}</a>);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function MarkdownLite({ source }: { source: string }) {
  const blocks = source.replace(/\r\n/g, "\n").split(/\n{2,}/);
  return (
    <div className="space-y-4 leading-relaxed">
      {blocks.map((b, i) => {
        const key = `b${i}`;
        const t = b.trim();
        if (/^### /.test(t)) return <h3 key={key} className="text-lg font-semibold">{inline(t.slice(4), key)}</h3>;
        if (/^## /.test(t)) return <h2 key={key} className="mt-2 text-xl font-bold">{inline(t.slice(3), key)}</h2>;
        if (/^# /.test(t)) return <h1 key={key} className="text-3xl font-bold tracking-tight">{inline(t.slice(2), key)}</h1>;
        if (/^> /.test(t)) return <blockquote key={key} className="border-l-4 border-primary bg-surface px-4 py-2 text-sm">{inline(t.replace(/^> ?/gm, " "), key)}</blockquote>;
        if (/^([-*] )/.test(t)) return <ul key={key} className="list-disc space-y-1 pl-6">{t.split("\n").map((l, j) => <li key={j}>{inline(l.replace(/^[-*] /, ""), `${key}-${j}`)}</li>)}</ul>;
        if (/^\d+\. /.test(t)) return <ol key={key} className="list-decimal space-y-1 pl-6">{t.split("\n").map((l, j) => <li key={j}>{inline(l.replace(/^\d+\. /, ""), `${key}-${j}`)}</li>)}</ol>;
        return <p key={key}>{inline(t, key)}</p>;
      })}
    </div>
  );
}
