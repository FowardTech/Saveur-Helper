// Runs inside each frame of the employer's page. Lists the visible form controls (one entry per radio group), tags each with
// data-saveur-id so Playwright can find it again, and lists the visible buttons / links. Reads the page; changes nothing but the tags.
(prefix) => {
  const txt = (n) => ((n && n.textContent) || "").replace(/\s+/g, " ").trim();
  const shown = (el) => {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.display === "none" || s.visibility === "hidden" || n.hidden || n.getAttribute("aria-hidden") === "true") return false;
    }
    return true;
  };
  const labelOf = (el) => {
    if (el.labels && el.labels.length) return txt(el.labels[0]);
    const al = el.getAttribute("aria-label");
    if (al) return al.trim();
    const lb = el.getAttribute("aria-labelledby");
    if (lb) { const t = lb.split(/\s+/).map((i) => txt(document.getElementById(i))).join(" ").trim(); if (t) return t; }
    const wrap = el.closest("label");
    if (wrap) return txt(wrap);
    return (el.getAttribute("placeholder") || "").trim();
  };
  const groupLabel = (el) => {
    const g = el.closest("[role=radiogroup],[role=group],fieldset");
    if (g) {
      const lg = g.querySelector("legend");
      if (lg) return txt(lg);
      const lb = g.getAttribute("aria-labelledby");
      if (lb) return lb.split(/\s+/).map((i) => txt(document.getElementById(i))).join(" ").trim();
      if (g.getAttribute("aria-label")) return g.getAttribute("aria-label");
    }
    const p = el.closest("div");
    const head = p && p.parentElement && p.parentElement.querySelector("label, legend, h3, h4, p");
    return head ? txt(head) : "";
  };
  // A custom dropdown (react-select and the like) keeps what was picked in separate elements next to its tiny <input>, which stays empty.
  // Read it from there, or the form looks unanswered even after it was answered (and gets asked, retyped or re-picked again).
  const comboValue = (el) => {
    let box = el.parentElement;
    for (let i = 0; i < 5 && box; i++, box = box.parentElement) {
      const hid = box.querySelector('input[type=hidden][value]:not([value=""])');
      if (hid && hid !== el && hid.name && !/^(_|csrf|authenticity)/i.test(hid.name)) return hid.value;
      const picked = Array.from(box.querySelectorAll('[class*="single-value" i], [class*="singleValue" i], [class*="multi-value__label" i], [class*="multiValue" i] > div, [class*="selected-value" i], [class*="chip__label" i], [class*="token" i]'))
        .map((n) => txt(n)).filter(Boolean);
      if (picked.length) return picked.join(", ");
    }
    return "";
  };
  const isReq = (el, label) => el.required || el.getAttribute("aria-required") === "true" || /\*/.test(label);
  let n = 0;
  const tag = (el) => { let id = el.getAttribute("data-saveur-id"); if (!id) { id = prefix + (++n); el.setAttribute("data-saveur-id", id); } return id; };
  const fields = [], groups = {}, choices = {};
  // Checkboxes that answer ONE question ("Which countries can you work in?": one box per country) are a single multi-select field, not
  // one field per option. Grouped by shared name, else by the fieldset / group they sit in, when that holds two or more.
  const boxKey = (el) => {
    if (el.name) { if (document.querySelectorAll('input[type=checkbox][name="' + CSS.escape(el.name) + '"]').length > 1) return "n:" + el.name; }
    const g = el.closest("fieldset,[role=group]");
    if (g && g.querySelectorAll("input[type=checkbox]").length > 1) { if (!g.__sv) g.__sv = "g" + (++n); return g.__sv; }
    return "";
  };
  document.querySelectorAll("input, select, textarea").forEach((el) => {
    const type = (el.getAttribute("type") || (el.tagName === "TEXTAREA" ? "textarea" : el.tagName === "SELECT" ? "select" : "text")).toLowerCase();
    if (["hidden", "submit", "button", "image", "reset", "search"].includes(type)) return;
    if (type !== "file" && !shown(el)) return;
    if (type === "file" && el.closest("[hidden]") && !el.closest("label,div")) return;
    if (el.disabled) return;
    if (type === "radio") {
      const key = el.name || tag(el);
      if (!groups[key]) {
        const label = groupLabel(el);
        groups[key] = { id: tag(el), kind: "radio", label, name: el.name || "", required: isReq(el, label), options: [], value: "", checked: false };
        choices[groups[key].id] = {};
        fields.push(groups[key]);
      }
      const g = groups[key], ol = labelOf(el) || el.value;
      g.options.push(ol);
      choices[g.id][ol] = tag(el);
      if (el.checked) g.value = ol;
      return;
    }
    if (type === "checkbox") {
      const bk = boxKey(el);
      if (bk) {
        if (!groups[bk]) {
          const gl = groupLabel(el);
          groups[bk] = { id: tag(el), kind: "checkboxes", label: gl, name: el.name || "", required: isReq(el, gl) || !!el.closest("fieldset,[role=group]")?.querySelector("[aria-required=true],[required]"), options: [], value: "", checked: false };
          choices[groups[bk].id] = {};
          fields.push(groups[bk]);
        }
        const g = groups[bk], ol = labelOf(el) || el.value;
        g.options.push(ol);
        choices[g.id][ol] = tag(el);
        if (el.checked) g.value = g.value ? g.value + "; " + ol : ol;
        return;
      }
    }
    const label = labelOf(el) || (type === "checkbox" ? "" : groupLabel(el));
    const f = { id: tag(el), kind: type, label, name: el.getAttribute("name") || "", required: isReq(el, label), options: [], value: "", checked: false, combobox: el.getAttribute("role") === "combobox" || !!el.getAttribute("aria-autocomplete") };
    if (el.tagName === "SELECT") {
      f.kind = "select";
      f.options = Array.from(el.options).filter((o) => o.value !== "" && !/^(select|choose|please select|--)/i.test(txt(o))).map(txt);
      const cur = el.options[el.selectedIndex];
      f.value = cur && cur.value !== "" ? txt(cur) : "";
    } else if (type === "checkbox") { f.checked = el.checked; }
    else if (type === "file") { f.value = el.files && el.files.length ? el.files[0].name : ""; }
    else { f.value = el.value || ""; if (!["text","email","tel","url","number","date","textarea","password"].includes(type)) f.kind = "text"; }
    if (f.combobox && !f.value) f.value = comboValue(el);
    fields.push(f);
  });
  const buttons = [], disabled = [];
  document.querySelectorAll("button, [role=button], input[type=submit], input[type=button], a[href]").forEach((el) => {
    if (!shown(el)) return;
    const label = (el.tagName === "INPUT" ? el.value : txt(el) || el.getAttribute("aria-label") || "").trim();
    if (!label || label.length > 60) return;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") { disabled.push(label); return; }
    buttons.push({ id: tag(el), label });
  });
  return { fields, choices, buttons, disabled };
}
