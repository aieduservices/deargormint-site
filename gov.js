// Top strip of the home page and the map: the running (satirical) total for bad roads, who it falls on,
// and a letter to the government that visitors send from their own mail. Nothing is sent by us.
(() => {
  if (new URLSearchParams(location.search).has("embed")) return;
  const API = window.DG && window.DG.API;
  if (!API) return;
  const fmt = n => Number(n || 0).toLocaleString("en-IN");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const EFFECTS = [["minor", "small jerk, back pain"], ["major", "back pain + bike damage"], ["severe", "body damage + vehicle damage"]];
  const phone = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  const windows = /Windows/i.test(navigator.userAgent);
  let money = true;
  try { money = localStorage.getItem("dg_rs") !== "0"; } catch { /* storage blocked */ }
  let dues = null, officials = null;

  const strip = document.createElement("section");
  strip.className = "govbar";
  strip.setAttribute("aria-label", "Cost of bad roads");
  strip.innerHTML = `<div class="gb-sum"><p class="gb-big" id="gb-big" aria-live="polite">Adding up the potholes…</p><p class="gb-small" id="gb-small"></p></div>
    <div class="gb-act"><label class="gb-switch"><input type="checkbox" id="gb-rs"${money ? " checked" : ""}><span></span>Show in ₹</label>
    <button type="button" id="gb-board">Who owes most</button><button type="button" id="gb-write" class="gb-main">Write to the government</button></div>`;
  const top = document.querySelector("header.top") || document.querySelector("nav");
  if (top) top.after(strip); else document.body.prepend(strip);
  const $ = id => document.getElementById(id);

  function paint() {
    if (!dues) return;
    if (money) {
      $("gb-big").innerHTML = `Bad roads owe riders <b>₹${fmt(dues.total)}</b>`;
      $("gb-small").textContent = `${fmt(dues.potholes)} potholes at ₹${dues.rates[0]}, ₹${dues.rates[1]} or ₹${dues.rates[2]} by severity. Satire: nobody is asked to pay.`;
    } else {
      $("gb-big").innerHTML = `<b>${fmt(dues.potholes)}</b> potholes are hurting riders`;
      $("gb-small").innerHTML = [2, 1, 0].map(i => `<span><b>${fmt(dues.sev[i])}</b> ${EFFECTS[i][0]}: ${EFFECTS[i][1]}</span>`).join(" · ");
    }
  }
  const load = async path => {
    const r = await fetch(API + path);
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  };
  const loadDues = () => load("/v1/dues").then(d => { dues = d; paint(); return d; });
  loadDues().catch(() => { $("gb-big").textContent = "Potholes hurt. Tell the government."; });
  $("gb-rs").onchange = e => {
    money = e.target.checked;
    try { localStorage.setItem("dg_rs", money ? "1" : "0"); } catch { /* storage blocked */ }
    paint();
  };

  function dialog(title) {
    const d = document.createElement("dialog");
    d.className = "govdlg";
    d.innerHTML = `<form method="dialog"><button class="gd-x" aria-label="Close">✕</button></form><h3>${esc(title)}</h3><div class="gd-body">Loading…</div>`;
    document.body.append(d);
    d.addEventListener("close", () => d.remove());
    d.addEventListener("click", e => { if (e.target === d) d.close(); });
    d.showModal();
    return d.querySelector(".gd-body");
  }

  const mailto = (to, mail) => `mailto:${to.join(",")}?subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.body)}`;
  const gmail = (to, mail) => `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to.join(","))}&su=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.body)}`;

  async function copy(text, button) {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const t = document.createElement("textarea");
      t.value = text;
      button.after(t);
      t.select();
      document.execCommand("copy");
      t.remove();
    }
    button.textContent = "Copied";
  }

  function sendRow(title, to, mail) {
    const row = document.createElement("div");
    row.className = "gd-row";
    const app = mailto(to, mail), long = windows && app.length > 2000;  // Windows mail links stop near 2000 characters
    row.innerHTML = `<div><b>${esc(title)}</b><small>${to.length} address${to.length === 1 ? "" : "es"}</small></div><div class="gd-btns">
      ${long ? "" : `<a class="yes" href="${esc(app)}">Email</a>`}
      ${phone ? "" : `<a href="${esc(gmail(to, mail))}" target="_blank" rel="noopener">Gmail</a>`}
      <button type="button">Copy addresses</button></div>`;
    row.querySelector("button").onclick = e => copy(to.join(", "), e.target);
    return row;
  }

  function writeDialog() {
    const body = dialog("Write to the government");
    (officials ? Promise.resolve(officials) : load("/v1/officials").then(o => (officials = o))).then(o => {
      const mail = o.mail, all = o.groups.flatMap(g => g.contacts);
      const states = [...new Set(all.map(c => c.state).filter(s => s !== "India"))].sort();
      body.innerHTML = `<p class="gd-note">The letter opens in your own mail app, from your address. Read it, add your name and send. We send nothing.</p>
        <details><summary>${esc(mail.subject)}</summary><pre>${esc(mail.body)}</pre></details>
        <button type="button" class="gd-copy">Copy letter</button>
        <label class="gd-state">Your state <select><option value="">Choose…</option>${states.map(s => `<option>${esc(s)}</option>`).join("")}</select></label>
        <div class="gd-mine"></div><h4>India</h4><div class="gd-groups"></div>
        <p class="gd-note">Addresses come from official government websites. Where an office publishes no email, it is not listed.</p>`;
      body.querySelector(".gd-copy").onclick = e => copy(`${mail.subject}\n\n${mail.body}`, e.target);
      const emails = list => list.flatMap(c => c.email);
      const groups = body.querySelector(".gd-groups");
      for (const g of o.groups) if (g.contacts.length) groups.append(sendRow(g.title, emails(g.contacts), mail));
      groups.append(sendRow("Everyone above", emails(all), mail));
      const select = body.querySelector("select"), mine = body.querySelector(".gd-mine");
      select.onchange = () => {
        mine.textContent = "";
        if (!select.value) return;
        const here = all.filter(c => c.state === select.value);
        mine.append(sendRow(`All offices of ${select.value}`, emails(here), mail));
        for (const c of here) mine.append(sendRow(c.office, c.email, mail));
      };
    }).catch(() => { body.textContent = "Could not load the addresses. Please try again."; });
  }

  function boardDialog() {
    const body = dialog(money ? "Departments by how much they owe" : "Departments by potholes on their patch");
    (dues ? Promise.resolve(dues) : loadDues()).then(d => {
      body.innerHTML = `<p class="gd-note">Counted by where each pothole lies. Each goes to the state's public works department, or the city corporation in a few big cities. National highways are not separated.${money ? " Satire: nobody is asked to pay." : ""}</p><ol class="gd-list"></ol>`;
      const list = body.querySelector("ol");
      d.departments.forEach((p, i) => {
        const handle = String(p.twitter || "").replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//, "").replace(/^@/, "").split(/[/?\s]/)[0];
        const li = document.createElement("li");
        li.innerHTML = `<span class="gd-rank">${i + 1}</span><div><b>${esc(p.name)}</b><small>${esc(p.state)} · ${fmt(p.potholes)} potholes, ${fmt(p.sev[2])} severe</small>
          <small>${p.email.length ? `<button type="button" class="gd-link">Write to them</button>` : ""}${/^[A-Za-z0-9_]{1,15}$/.test(handle) ? ` <a href="https://x.com/${handle}" target="_blank" rel="noopener">@${handle}</a>` : ""}${/^https?:\/\//.test(p.portal) ? ` <a href="${esc(p.portal)}" target="_blank" rel="noopener">Complaint page</a>` : ""}</small></div>
          <strong>${money ? "₹" + fmt(p.owed) : fmt(p.potholes)}</strong>`;
        const write = li.querySelector(".gd-link");
        if (write) write.onclick = async () => {
          write.disabled = true;
          try { officials = officials || await load("/v1/officials"); }
          catch { write.disabled = false; return; }
          write.closest("small").after(sendRow(p.name, p.email, officials.mail));
          write.remove();
        };
        list.append(li);
      });
    }).catch(() => { body.textContent = "Could not load the list. Please try again."; });
  }

  $("gb-board").onclick = boardDialog;
  $("gb-write").onclick = writeDialog;
})();
