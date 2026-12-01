const list = document.getElementById("list");
const view = document.getElementById("view");
const doc = document.getElementById("doc");

document.getElementById("back").addEventListener("click", () => {
  view.style.display = "none";
  list.style.display = "";
  doc.innerHTML = "";
});

async function openFile(file, code) {
  let r;
  try { r = await fetch("/api/open", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ file, code }) }); }
  catch (e) { return "error"; }
  if (r.status === 403) return "wrong";
  if (r.status === 429) return "limited";
  doc.innerHTML = r.ok ? md(await r.text()) : "Could not load " + esc(file) + ".";
  list.style.display = "none";
  view.style.display = "block";
  window.scrollTo(0, 0);
  return "ok";
}

function makeCard(item) {
  const card = document.createElement("div");
  card.className = "card";
  const row = document.createElement("div");
  row.className = "row";
  row.tabIndex = 0;
  row.setAttribute("role", "button");
  row.innerHTML = `<div class="name">${esc(item.name || item.file)}${item.locked ? " 🔒" : ""}</div>` +
                  `<div class="meta">${esc(item.date || "")}</div>`;
  card.appendChild(row);

  const go = () => {
    if (card.querySelector("input")) return;
    fetch("/api/click", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ file: item.file }), keepalive: true }).catch(() => {});
    if (!item.locked) return openFile(item.file, "");
    const inp = document.createElement("input");
    inp.type = "text";
    inp.placeholder = "Code, then Enter";
    inp.autocomplete = "off";
    inp.autocapitalize = "off";
    inp.setAttribute("autocorrect", "off");
    inp.spellcheck = false;
    inp.enterKeyHint = "go";
    inp.addEventListener("keydown", async e => {
      if (e.key !== "Enter") return;
      const res = await openFile(item.file, inp.value);
      if (res === "ok") inp.remove();
      else { inp.value = ""; inp.placeholder = res === "limited" ? "Too many tries, wait a bit" : res === "wrong" ? "Wrong code" : "Could not reach the server"; }
    });
    card.appendChild(inp);
    inp.focus();
  };
  row.addEventListener("click", go);
  row.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
  return card;
}

fetch("/api/list")
  .then(r => r.json())
  .then(items => {
    if (!items.length) list.textContent = "Nothing here yet.";
    items.forEach(it => list.appendChild(makeCard(it)));
  })
  .catch(() => { list.textContent = "Could not load the list."; });
