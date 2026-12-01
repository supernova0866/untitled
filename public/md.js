const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function inline(s) {
  const code = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => { code.push(c); return "\u0000" + (code.length - 1) + "\u0000"; });
  s = esc(s);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, t, u) =>
    /^\s*javascript:/i.test(u) ? t : `<a href="${u}" target="_blank" rel="noopener">${t}</a>`);
  s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\*(.+?)\*/g, "<em>$1</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, n) => "<code>" + esc(code[n]) + "</code>");
}

function md(src) {
  const L = src.replace(/\r/g, "").split("\n"), out = [];
  const ul = /^[-*]\s/, ol = /^\d+\.\s/;
  const isBlock = l => /^(#{1,6}\s|```|>|(-{3,}|\*{3,})$)/.test(l) || ul.test(l) || ol.test(l);
  let i = 0;
  while (i < L.length) {
    const l = L[i];
    if (!l.trim()) { i++; continue; }
    if (l.startsWith("```")) {
      const b = []; i++;
      while (i < L.length && !L[i].startsWith("```")) b.push(L[i++]);
      i++;
      out.push("<pre><code>" + esc(b.join("\n")) + "</code></pre>");
      continue;
    }
    const h = l.match(/^(#{1,6})\s+(.*)/);
    if (h) { out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i++; continue; }
    if (/^(-{3,}|\*{3,})$/.test(l.trim())) { out.push("<hr>"); i++; continue; }
    if (l.startsWith(">")) {
      const b = [];
      while (i < L.length && L[i].startsWith(">")) b.push(L[i++].replace(/^>\s?/, ""));
      out.push("<blockquote>" + inline(b.join(" ")) + "</blockquote>");
      continue;
    }
    if (ul.test(l) || ol.test(l)) {
      const re = ul.test(l) ? ul : ol, tag = re === ul ? "ul" : "ol", items = [];
      while (i < L.length && re.test(L[i])) items.push("<li>" + inline(L[i++].replace(re, "")) + "</li>");
      out.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }
    const p = [L[i++]];
    while (i < L.length && L[i].trim() && !isBlock(L[i])) p.push(L[i++]);
    out.push("<p>" + inline(p.join(" ")) + "</p>");
  }
  return out.join("\n");
}
