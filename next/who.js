import { html } from "/next/ui.js?v=1";
import { esc } from "/next/ui.js?v=1";
import { get } from "/next/api.js?v=16";
import { user } from "/next/auth.js?v=7";

const GROUPS = [["executive", "Executive"], ["legislative", "Elected representatives"], ["judiciary", "Judiciary and legal aid"]];
const SHOWN = 2;

/** Who is responsible for a post; names and numbers come only for signed-in residents. Null when it cannot be loaded. */
export async function responsible(id) {
  try {
    return await get("/v2/contacts?issue=" + encodeURIComponent(id), user() ? { auth: true, quiet: true } : { quiet: true });
  } catch {
    return null;
  }
}

const dial = (value) => String(value || "").replace(/[^\d+]/g, "");

function person(row) {
  return html`<li>
    <span class="who-head"><b>${esc(row.label)}</b>${row.main ? html`<em>Responsible</em>` : ""}</span>
    ${row.name ? html`<span translate="no">${esc(row.name)}</span>` : ""}
    ${row.org ? html`<small>${esc(row.org)}</small>` : ""}
    ${row.phone ? html`<a href="tel:${esc(dial(row.phone))}" translate="no">📞 ${esc(row.phone)}</a>` : ""}
    ${row.email ? html`<a href="mailto:${encodeURIComponent(row.email)}" translate="no">✉️ ${esc(row.email)}</a>` : ""}
  </li>`;
}

export function whoPanel(out) {
  const branches = out?.branches || {};
  const groups = GROUPS.filter(([key]) => branches[key]?.length);
  if (!groups.length) return "";
  return html`<section class="who" aria-label="Who is responsible">
    <h3>Who is responsible</h3>
    ${groups.map(([key, title]) => {
      const rows = branches[key];
      return html`<div class="who-group">
        <h4>${title}</h4>
        <ul>${rows.slice(0, SHOWN).map(person).join("")}</ul>
        ${rows.length > SHOWN
          ? html`<details><summary><span>Show all</span> (${rows.length})</summary><ul>${rows.slice(SHOWN).map(person).join("")}</ul></details>`
          : ""}
      </div>`;
    }).join("")}
    ${out.member
      ? ""
      : html`<p class="muted"><span>Names, phone numbers and emails of representatives are shown to signed-in people who live here.</span></p>
          ${user() ? html`<p class="muted"><span>Set this area as your home to see them.</span></p>` : html`<button type="button" class="text-button" data-action="auth">Sign in</button>`}`}
  </section>`;
}
