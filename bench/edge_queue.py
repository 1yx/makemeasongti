"""Build the four review queues from the published first thousand cards."""

import json
from pathlib import Path

base = Path("data/candidates")
dest = base / "edge9/index.html"
source = (base / "gsc1_strict1000/index.html").read_text()
start = source.index("const rows = ") + len("const rows = ")
cards, end = json.JSONDecoder().raw_decode(source, start)
assert len(cards) == 1000 and all(c["pi"] for c in cards)
queue = [
    c for c in cards if c["state"] in ("warn", "bad") or c["pi"] in ("unsure", "fail")
]
html = (
    source[:start]
    + json.dumps(queue, ensure_ascii=False, separators=(",", ":")).replace(
        "<", "\\u003c"
    )
    + source[end:]
)
html = html.replace("GSC 一级字 · 前 1000 字", f"前 1000 字 · 待复核 {len(queue)} 字")
html = html.replace(
    "</header>",
    """</header>
<nav id="letters" aria-label="点击跳转到对应字"></nav>
<style>
#letters { margin-top: 12px; }
#letters button { padding: 0 6px; margin: 2px; }
@media(max-width: 680px) { header { position:static; } }
</style>""",
)
a = html.index("  const options =")
b = html.index("  function button(", a)
html = (
    html[:a]
    + """  const cohorts = true;
  const options = {
    全部列出: () => true,
    机器存疑: x => x.state === "warn",
    机器阻断: x => x.state === "bad",
    "Pi 存疑": x => x.pi === "unsure",
    "Pi 判错": x => x.pi === "fail",
  };
  states.warn = "存疑";
  states.fail = "判错";
  const params = new URLSearchParams(location.search);
  query.value = params.get("charList") || "";
  let mode = Object.hasOwn(options, params.get("queue")) ? params.get("queue") : "全部列出";
  let group = 0, limit = rows.length;
  const groups = document.createElement("div");
  groups.id = "groups";
  filters.before(groups);
"""
    + html[b:]
)
a = html.index("      if (more !== true)")
b = html.index("    filters.replaceChildren(", a)
html = (
    html[:a]
    + """      window.scrollTo(0, 0);
      groups.replaceChildren(
        ...["两组合计", "前 500 字", "后 500 字"].map((label,i) =>
          button(label, group === i, () => { group = i; draw(); })),
        "　同一字可命中多类，合计已去重"
      );
    }
"""
    + html[b:]
)
html = html.replace(
    "    main.replaceChildren();",
    """    main.replaceChildren();
    document.querySelector("#letters").replaceChildren(...data.map((x,i) =>
      button(x.char, false, () => {
        const header = document.querySelector("header");
        const offset = getComputedStyle(header).position === "sticky" ? header.offsetHeight : 0;
        window.scrollBy(0, main.children[i].getBoundingClientRect().top - offset - 8);
      })));
""",
)
dest.write_text(html)
print(len(queue))
