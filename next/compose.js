import { html } from "/next/ui.js?v=1";
import { json, unit, levelName, districtOf, unitType } from "/next/data.js?v=4";
import { post, get, below, scope } from "/next/api.js?v=16";
import { mine, anonymousDialog } from "/next/alerts.js?v=12";
import { ensure, user } from "/next/auth.js?v=7";
import { asMeSwitch } from "/next/anon.js?v=7";
import { here, hereSwitch } from "/next/here.js?v=1";
import { sheet, closeSheet, esc, toast, empty } from "/next/ui.js?v=1";
import { icon } from "/next/icons.js?v=1";
import { picking, subscribe, position, placeAt } from "/next/map.js?v=7";
let step = 1,
  spot = null,
  form = { text: "", title: "", cat: "", sub: "", type: "problem", severity: 2, visibility: "public", geo: {}, media: [] },
  place,
  levels = [],
  cats = [],
  draft,
  files = [],
  picked = [],
  regionOpen = false,
  regionSearching = false,
  regionQuery = "",
  regionResults = [],
  knownRegions = [];
const fields = ["startLeft", "startRight", "endLeft", "endRight"];
function persist() {
  sessionStorage.setItem("nx-draft", JSON.stringify({ form: { ...form, media: [] }, step, place }));
}
export async function compose(u, cat = "") {
  place = u;
  step = 1;
  form = { text: "", title: "", cat: "", sub: "", type: "problem", severity: 2, visibility: "public", unit: u.id, geo: {}, media: [] };
  try {
    const saved = JSON.parse(sessionStorage.getItem("nx-draft") || "null");
    if (saved?.form) {
      form = { ...saved.form, media: [] };
      step = saved.step || 1;
      if (saved.place?.id === u.id) place = saved.place;
      else {
        // Keep the words, but the report is about the place that is open now.
        step = 1;
        form.unit = u.id;
        form.geo = {};
      }
    }
  } catch {}
  if (cat) {
    form.cat = cat;
    form.sub = "";
    form.fixedCat = cat;
  }
  spot = null;
  here().then((point) => {
    spot = point;
    if (point && step === 4) render();
  });
  files = [];
  picked = [];
  regionOpen = false;
  regionSearching = false;
  regionQuery = place?.name || "";
  regionResults = [];
  knownRegions = [];
  try {
    const j = await json("taxonomy.json");
    cats = (j.categories || []).filter((item) => item.levels?.includes(unitType(place.id)));
  } catch {
    cats = [];
  }
  try {
    levels = (await json("index.json")).levels || [];
  } catch {}
  try {
    const d = u.path?.find((x) => x.startsWith("D"));
    place.names = {};
    for (const id of u.path || []) {
      const x = await unit(id, { path: u.path, district: d });
      place.names[id] = x.name;
    }
  } catch {}
  knownRegions = (place.path || [place.id]).slice().reverse().map((id, level) => ({ id, name: place.names?.[id] || (id === place.id ? place.name : id), path: place.path || [place.id], district: districtOf(id, place.path || []), local: id === place.id, level })).filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i);
  if (user()) {
    try {
      const profile = await get("/v2/me", { auth: true });
      if (profile.home && !knownRegions.some((x) => x.id === profile.home)) knownRegions.unshift({ id: profile.home, name: profile.subLabels?.["u:" + profile.home] || "My home", district: (profile.homePath || []).find((x) => x.startsWith("D")) || "", path: profile.homePath || [], local: false });
      for (const tag of profile.subs || []) {
        if (!tag.startsWith("u:") || knownRegions.some((x) => x.id === tag.slice(2))) continue;
        knownRegions.push({ id: tag.slice(2), name: profile.subLabels?.[tag] || "Followed region", district: "", path: [], local: false });
      }
    } catch {}
  }
  render();
}
function footer() {
  return html`<div class="compose-footer">
    <button data-action="compose-back" ${step === 1 ? "disabled" : ""}>${icon("chevron", 15)} Back</button>
    <span>Step ${step} of 4</span>
    <button class="primary" data-action="compose-next">
      ${step === 4 ? (form.visibility === "private" ? "Post privately" : "Post publicly") : "Continue"} ${icon("arrow", 17)}
    </button>
  </div>`;
}
function regionSelector() {
  const items = regionSearching ? regionResults : knownRegions.slice(0, 12);
  return html`<div class="region-picker" data-region-picker>
    <div class="region-search-line">
      ${icon("pin", 17)}
      <input id="region-query" type="search" value="${esc(regionQuery)}" aria-label="Search region" placeholder="Street, society, village, town, district…" autocomplete="off" />
      <button type="button" data-region-location aria-label="Use my location" title="Use my location">${icon("locate", 17)}</button>
    </div>
    <div class="region-results" ${regionOpen ? "" : "hidden"}>
      ${items.length
        ? items.map((item, index) => html`<button type="button" ${regionSearching ? `data-region-result="${esc(JSON.stringify(item))}"` : `data-region-id="${esc(item.id)}" data-region-name="${esc(item.name)}" data-region-district="${esc(item.district || "")}"`}>
            <span>${esc(regionSearching ? item.label || item.path?.join(", ") || "Region" : item.local ? "Selected area · level 0" : item.level ? "Level " + item.level : "Saved / followed")}</span>
            <b>${esc(item.name)}</b>${form.unit === (item.unit || item.id) ? icon("check", 16) : icon("chevron", 16)}
          </button>`).join("")
        : html`<p class="muted">${regionSearching ? "No region found." : "Search for a region."}</p>`}
    </div>
  </div>`;
}
async function chooseRegion(item) {
  let result = item;
  if (!result.unit && !result.path?.length && result.name) {
    await ensure();
    const matches = await get("/v2/places?q=" + encodeURIComponent(result.name), { auth: true }).catch(() => ({ items: [] }));
    result = (matches.items || []).find((x) => x.unit === item.id) || (matches.items || [])[0] || result;
  }
  const id = result.unit || result.id;
  const hint = result.district || districtOf(id, result.path || []);
  const chosen = await unit(id, { id, path: result.path || [], district: hint }).catch(() => null);
  if (!chosen) {
    toast("That region could not be opened. Search for its district or state as well.");
    return;
  }
  place = { ...chosen, path: chosen.path || result.path || [id], district: hint || "", names: {} };
  for (const part of place.path) {
    try { place.names[part] = (await unit(part, { path: place.path, district: districtOf(part, place.path) })).name; }
    catch { place.names[part] = part === id ? chosen.name : part; }
  }
  form.unit = id;
  form.geo = {};
  regionOpen = false;
  regionSearching = false;
  regionQuery = chosen.name;
  regionResults = [];
  persist();
  render();
  responsible();
}
function bindRegionPicker() {
  document.querySelectorAll("[data-region-result]").forEach((button) => button.addEventListener("click", () => chooseRegion(JSON.parse(button.dataset.regionResult))));
  document.querySelectorAll("[data-region-id]").forEach((button) => button.addEventListener("click", () => chooseRegion({ id: button.dataset.regionId, name: button.dataset.regionName, district: button.dataset.regionDistrict, path: place.path?.includes(button.dataset.regionId) ? place.path : [] })));
  document.querySelector("[data-region-location]")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const at = await position();
      const found = await placeAt(at.coords.latitude, at.coords.longitude);
      if (!found) throw Error("No region boundary is available at your location.");
      await chooseRegion(found);
    } catch (error) { toast(error.message || "Could not use your location."); }
    finally { button.disabled = false; }
  });
  const input = document.querySelector("#region-query");
  if (input) {
    let timer;
    input.addEventListener("focus", () => {
      regionOpen = true;
      const results = document.querySelector(".region-results");
      if (results) results.hidden = false;
      input.select();
    });
    input.addEventListener("input", async () => {
      regionQuery = input.value;
      regionOpen = true;
      regionSearching = true;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        if (regionQuery.trim().length < 2) { regionResults = []; render(); return; }
        await ensure();
        const found = await get("/v2/places?q=" + encodeURIComponent(regionQuery.trim()), { auth: true }).catch(() => ({ items: [] }));
        regionResults = found.items || [];
        render();
        document.querySelector("#region-query")?.focus();
      }, 250);
    });
  }
}
function render() {
  const h = ["Tell us what happened.", "Make it clear.", "Where is it?", "One last look."][step - 1];
  let body = "";
  if (step === 1)
    body = html`<p>Start in your own words. We’ll help with the details.</p>
      <label
        >What needs fixing?<textarea
          id="compose-text"
          placeholder="Tell us what you noticed, where it happened and why it
  matters…"
          autofocus
        >
${esc(form.text)}</textarea
        >
      </label>
      <small class="muted">Posts are public. Please do not include private information.</small>`;
  if (step === 2)
    body = html`<p>Suggestions are editable. Check that they reflect what you meant.</p>
      ${warningLine()}${suggestionLine()}
      <label>Title<input id="compose-title" value="${esc(form.title)}" maxlength="90" required /> </label>
      <div class="form-grid">
        <label
          >Category<select id="compose-cat">
            <option value="auto" ${form.cat === "auto" ? "selected" : ""}>✨ Auto — we’ll route it</option>
            ${cats
              .map(
                (x) =>
                  html`<option value="${esc(x.id)}" ${x.id === form.cat ? "selected" : ""}>${esc(x.name)}</option>`,
              )
              .join("")}${cats.some((x) => x.id === "other")
              ? ""
              : html`<option value="other" ${form.cat === "other" ? "selected" : ""}>Other</option>`}
          </select></label
        ><label ${form.cat === "auto" ? "hidden" : ""}
          >Subtopic<select id="compose-sub">
            ${(cats.find((x) => x.id === form.cat)?.subs || [])
              .map(
                (x) =>
                  html`<option value="${esc(x.id)}" ${x.id === form.sub ? "selected" : ""}>${esc(x.name)}</option>`,
              )
              .join("")}${cats.find((x) => x.id === form.cat)?.subs?.some((x) => x.id === "other")
              ? ""
              : html`<option value="other" ${form.sub === "other" ? "selected" : ""}>Other</option>`}
          </select></label
        >
      </div>
      ${form.cat === "other"
        ? '<label>Your category<input id="compose-custom" required value="' +
          esc(form.customCategory || "") +
          '"></label>'
        : ""}${form.sub === "other"
        ? '<label>Your topic<input id="compose-topic" value="' + esc(form.topic || "") + '"></label>'
        : ""}
      <div class="form-grid">
        <label
          >Type<select id="compose-type">
            ${["problem", "suggestion", "corruption", "safety"]
              .map(
                (x) =>
                  html`<option value="${x}" ${x === form.type ? "selected" : ""}>
                    ${x[0].toUpperCase() + x.slice(1)}
                  </option>`,
              )
              .join("")}
          </select></label
        ><label
          >Severity<select id="compose-severity">
            ${[1, 2, 3]
              .map(
                (x) =>
                  html`<option value="${x}" ${x === form.severity ? "selected" : ""}>
                    ${["", "Low", "Medium", "High"][x]}
                  </option>`,
              )
              .join("")}
          </select></label
        >
      </div>
      <label
        >Tags (optional, up to 5)<input
          id="compose-tags"
          placeholder="For example: drainage, school"
          value="${esc(
            (form.tags || [])
              .filter((x) => x.startsWith("x:"))
              .map((x) => x.slice(2))
              .join(", "),
          )}"
      /></label>
      <div class="responsible">
        <span>${icon("people", 22)}</span>
        <div>
          <strong>Who is responsible</strong
          ><small id="compose-responsible">Checking public responsibility rules…</small>
        </div>
      </div>
      ${draft?.similar?.length
        ? html`<h4>Similar issues</h4>
            ${draft.similar
              .map(
                (i) =>
                  html`<button class="portal" data-action="issue" data-id="${esc(i.id)}">
                    ${esc(i.title)} ${icon("arrow", 16)}
                  </button>`,
              )
              .join("")}`
        : ""}`;
  if (step === 3)
    body = html`<p>Choose the smallest place that makes sense. For a wider problem, pick the town, district, state or India.</p>
      <label>Place</label>${regionSelector()}<label
        >Address (optional)<input
          id="compose-address"
          placeholder="Street, landmark or nearby place"
          value="${esc(form.geo.address || "")}"
      /></label>
      <div class="location-actions">
        <button data-action="compose-point">${icon("pin", 18)} Single point</button
        ><button data-action="compose-stretch">${icon("road", 18)} Road stretch</button>
      </div>
      <p id="pick-status" class="muted">
        Tap four points for a road stretch: start left, start right, end left, end right.
      </p>
      <label
        >Photos (optional)<input
          id="compose-photo"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple /></label
      ><label>Video (optional)<input id="compose-video" type="file" accept="video/mp4,video/webm" /></label
      ><small class="muted"
        >Photos are resized to 1600 px JPEG and location metadata is removed. Videos: up to 30 MB.</small
      >
      <div id="file-list"></div>`;
  if (step === 4)
    body = html`<p>Review before posting. Issues are public by default.</p>
      <label>Who can see this?<select id="compose-visibility">
        <option value="public" ${form.visibility !== "private" ? "selected" : ""}>Public — anyone</option>
        <option value="private" ${form.visibility === "private" ? "selected" : ""}>Private — region members only</option>
      </select></label>
      <small class="muted">${form.visibility === "private" ? "Private posts need sign-in and are shown only to signed-in people following this region." : "Public posts can appear on deargormint.com and in anyone's public region feed."}</small>
      ${asMeSwitch("compose-as-me", form.asMe !== false, "Post as me", "On: your profile name is shown. Off: posted anonymously, nothing links it to you.")}
      ${spot && !form.geo.point ? hereSwitch("compose-here", spot, form.here !== false) : ""}
      <div class="preview">
        <span class="eyebrow">${esc(form.cat === "auto" || !form.cat ? "✨ Auto — we’ll route it" : form.customCategory || cats.find((x) => x.id === form.cat)?.name || "Other")}</span>
        <h3>${esc(form.title || form.text.slice(0, 90))}</h3>
        <p>${esc(form.text)}</p>
        <small>${esc(place.names?.[form.unit] || place.name)} · ${esc(form.type)} · Severity ${esc(form.severity)}</small>
      </div>
      <div class="responsible">
        <span>${icon("people", 22)}</span>
        <div>
          <strong>Who is responsible</strong
          ><small id="compose-responsible">${esc(form.responsible || "No open data yet")}</small>
        </div>
      </div>`;
  sheet(
    html`<div class="sheet-head">
        <span class="eyebrow">MAKE IT PUBLIC / ${step} OF 4</span>
        <h2 id="sheet-title">${h}</h2>
        <div class="steps">${[1, 2, 3, 4].map((i) => html`<i class="${i <= step ? "on" : ""}"> </i>`).join("")}</div>
      </div>
      <div class="compose-body">${body}</div>
      ${footer()}`,
    () => picking(false),
  );
  if (step === 1)
    document.querySelector("#compose-text").oninput = () => {
      capture();
    };
  if (step === 2) {
    responsible();
    document.querySelector("#compose-suggest")?.addEventListener("click", () => {
      form.cat = form.suggestion.cat;
      form.sub = form.suggestion.sub || "other";
      form.catChosen = true;
      persist();
      render();
    });
    document.querySelector("#compose-cat").onchange = () => {
      form.catChosen = true;
      capture();
      form.sub = "";
      render();
    };
    document.querySelector("#compose-sub").onchange = () => {
      capture();
      responsible();
      render();
    };
  }
  if (step === 3) {
    bindRegionPicker();
    document.querySelector("#compose-photo").onchange = (e) => prepare(e.target.files, "photo");
    document.querySelector("#compose-video").onchange = (e) => prepare(e.target.files, "video");
  }
  if (step === 4)
    document.querySelector("#compose-visibility").onchange = () => {
      capture();
      render();
    };
}
function capture() {
  const get = (id) => document.querySelector("#compose-" + id);
  if (step === 1) form.text = get("text")?.value || form.text;
  if (step === 2) {
    form.title = get("title")?.value || form.title;
    form.cat = get("cat")?.value || form.cat;
    form.sub = get("sub")?.value || form.sub;
    form.type = get("type")?.value || form.type;
    form.severity = Number(get("severity")?.value || form.severity);
    form.customCategory = get("custom")?.value || "";
    form.topic = get("topic")?.value || "";
    form.tags = (get("tags")?.value || "")
      .split(",")
      .map((x) =>
        x
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, ""),
      )
      .filter(Boolean)
      .slice(0, 5)
      .map((x) => "x:" + x);
  }
  if (step === 3) {
    form.unit = get("unit")?.value || form.unit;
    form.geo.address = get("address")?.value || "";
  }
  if (step === 4) {
    form.visibility = get("visibility")?.value === "private" ? "private" : "public";
    if (get("as-me")) form.asMe = get("as-me").checked;
    if (get("here")) form.here = get("here").checked;
  }
  persist();
}
const EMOJI = { roads: "🛣️", water: "💧", sewage: "🚽", waste: "♻️", electricity: "⚡", power: "⚡", health: "🏥", education: "🎒", police: "🚓", transport: "🚌" };
/** What the server would refuse, before the person sends it. */
function warningLine() {
  const s = form.suggestion;
  if (!s?.verdict || s.verdict === "ok") return "";
  return html`<p class="compose-suggestion" role="status">⚠️ <b>This may not be accepted.</b> <span translate="no">${esc(s.note || "")}</span></p>`;
}
/** "Suggested: 💧 Water › Drain" from /v2/ai/classify, with the office it goes to. */
function suggestionLine() {
  const s = form.suggestion;
  if (!s?.cat || s.cat === "auto") return "";
  const cat = cats.find((x) => x.id === s.cat);
  const sub = s.sub && s.sub !== "other" ? cat?.subs?.find((x) => x.id === s.sub)?.name : "";
  return html`<p class="compose-suggestion">
    <span>${form.cat === s.cat ? "✅ Selected:" : "Suggested:"}</span>
    <button type="button" id="compose-suggest">${EMOJI[s.cat] || "📣"} <span>${esc(cat?.name || s.cat)}</span>${sub ? html` › <span>${esc(sub)}</span>` : ""}</button>
    ${s.dept?.label ? html`<small>📨 <span>Goes to:</span> <b>${esc(s.dept.label)}</b></small>` : ""}
  </p>`;
}
async function responsible() {
  if (form.cat === "auto") {
    form.responsible = "We’ll route it to the right office.";
    const element = document.querySelector("#compose-responsible");
    if (element) element.textContent = form.suggestion?.dept?.label || form.responsible;
    return;
  }
  try {
    const params = new URLSearchParams({ cat: form.cat || "", sub: form.sub || "", unit: form.unit || place.id });
    const district = districtOf(form.unit || place.id, place.path || []);
    if (district) params.set("district", district);
    const data = await get("/v2/responsible?" + params);
    form.responsible =
      [data.person?.name || data.person?.role, data.org?.name].filter(Boolean).join(" · ") || "No open data yet";
    const element = document.querySelector("#compose-responsible");
    if (element) element.textContent = form.responsible;
  } catch {}
}
export async function next() {
  capture();
  if (step === 1) {
    if (!form.text.trim()) {
      toast("Write what happened first.");
      return;
    }
    try {
      const district = districtOf(place.id, place.path || []);
      const [drafted, suggested] = await Promise.all([
        post("/v2/ai/draft", below({ text: form.text, unit: place.id, path: place.path }, place.id)),
        post("/v2/ai/classify", { title: form.text.split("\n")[0].slice(0, 90), text: form.text, media: [], unit: place.id, ...(district ? { district } : {}) }).catch(() => null),
      ]);
      draft = drafted;
      form.suggestion = suggested;
      // Pre-select only a confident suggestion and never over the reporter's own choice; otherwise "Auto".
      const sure = suggested?.cat && suggested.cat !== "auto" && (suggested.confidence || 0) >= 0.7;
      const keep = form.fixedCat || (form.catChosen && form.cat);
      Object.assign(form, {
        title: draft.title,
        cat: keep || (sure ? suggested.cat : "auto"),
        sub: keep ? form.sub || "other" : sure ? suggested.sub || "other" : "",
        type: draft.type,
        severity: draft.severity,
        tags: (draft.tags || []).map((x) => "x:" + x),
      });
    } catch {
      form.title = form.text.slice(0, 90);
    }
  }
  if (step === 2 && !form.title.trim()) {
    toast("Add a title.");
    return;
  }
  if (step === 2 && form.cat === "other" && !form.customCategory?.trim()) {
    toast("Enter your own category.");
    return;
  }
  if (step === 2 && form.sub === "other" && form.topic?.trim())
    form.tags = [
      ...(form.tags || []),
      "x:" +
        form.topic
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-"),
    ].slice(0, 5);
  if (step === 4) {
    try {
      await ensure();
      const p = place.path || [];
      const data = {
        title: form.title,
        text: form.text,
        cat: form.cat || "auto",
        sub: !form.cat || form.cat === "auto" ? undefined : form.sub || "other",
        customCategory: form.customCategory,
        unit: form.unit || place.id,
        type: form.type,
        severity: form.severity,
        geo: spot && form.here !== false && !form.geo.point ? { ...form.geo, point: spot } : form.geo,
        media: form.media,
        tags: form.tags || [],
        asMe: form.asMe !== false && !!user(),
        visibility: form.visibility === "private" ? "private" : "public",
      };
      const district = districtOf(data.unit, p);
      if (district) data.district = district;
      const i = await post("/v2/issues", data, { auth: true });
      await post(`/v2/issues/${i.id}/agent`, {}, { auth: true }).catch(() => ({}));
      const anonymous = !data.asMe || !user();
      mine.add(i, anonymous);
      sessionStorage.removeItem("nx-draft");
      toast(data.visibility === "private" ? "Your issue is private." : "Your issue is public.");
      closeSheet();
      location.hash = "#/i/" + i.id;
      if (anonymous && i.deleteKey) anonymousDialog(i.id);
    } catch (x) {
      toast(x.message);
    }
    return;
  }
  step++;
  render();
}
export function back() {
  capture();
  if (step > 1) {
    step--;
    render();
  }
}
export function category() {
  capture();
  render();
}
export function setPoint(mode) {
  capture();
  picking(true);
  picked = [];
  const e = document.querySelector("#pick-status");
  if (e)
    e.textContent = mode === "point" ? "Tap a point on the map." : "Tap start left, start right, end left, end right.";
  document.querySelector("#sheet").classList.add("picking");
  toast("Tap the map.");
  const unsubscribe = subscribe((k, p) => {
    if (k !== "point") return;
    picked = p;
    if (mode === "point") {
      form.geo.point = p[0];
      picking(false);
      unsubscribe();
      document.querySelector("#sheet").classList.remove("picking");
      toast("Point set.");
    } else {
      for (let i = 0; i < Math.min(p.length, 4); i++) form.geo[fields[i]] = p[i];
      if (e) e.textContent = `${p.length}/4 points set. ${fields[p.length] || ""}`;
      if (p.length === 4) {
        picking(false);
        unsubscribe();
        document.querySelector("#sheet").classList.remove("picking");
        toast("Road stretch set.");
      }
    }
  });
}
async function prepare(list, kind) {
  for (const f of list) {
    if (kind === "video") {
      if (!["video/mp4", "video/webm"].includes(f.type) || f.size > 30 * 1024 * 1024) {
        toast("Use MP4 or WebM video up to 30 MB.");
        continue;
      }
    } else if (!["image/jpeg", "image/png", "image/webp"].includes(f.type)) {
      toast("Use a JPEG, PNG or WebP photo.");
      continue;
    }
    try {
      let out = f;
      if (kind === "photo") {
        const bitmap = await createImageBitmap(f),
          ratio = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height)),
          c = document.createElement("canvas");
        c.width = Math.round(bitmap.width * ratio);
        c.height = Math.round(bitmap.height * ratio);
        c.getContext("2d").drawImage(bitmap, 0, 0, c.width, c.height);
        out = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
        if (out.size > 3 * 1024 * 1024) {
          toast("Photo is too large after resizing.");
          continue;
        }
      }
      form.media.push(await uploadMedia(out, kind));
      files.push(f.name);
      const e = document.querySelector("#file-list");
      if (e) e.textContent = files.join(", ");
    } catch (x) {
      toast(x.message);
    }

  }
}

export async function uploadMedia(file, kind, onProgress) {
  const type = kind === "photo" ? "image/jpeg" : file.type;
  const media = await post("/v2/media", { kind, type, size: file.size });
  await new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", media.put);
    if (/\.windows\.net\//.test(media.put)) request.setRequestHeader("x-ms-blob-type", "BlockBlob");
    request.setRequestHeader("Content-Type", type);
    request.upload.onprogress = (event) => event.lengthComputable && onProgress?.(event.loaded / event.total);
    request.onload = () => (request.status < 300 ? resolve() : reject(Error("Could not upload media.")));
    request.onerror = () => reject(Error("Could not upload media. Check your connection."));
    request.send(file);
  });
  await post("/v2/media/" + media.id + "/done", {});
  return media.id;
}
