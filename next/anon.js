import { html, esc } from "/next/ui.js?v=1";
import { user } from "/next/auth.js?v=7";

// Choosing to post without a name: say at once what that costs.
document.addEventListener("change", (event) => {
  const box = event.target;
  if (box?.name !== "asMe" || box.id === "comment-as-me" || box.checked) return;
  const dialog = document.createElement("dialog");
  dialog.className = "nx-dialog";
  dialog.innerHTML = html`<h2>Posting anonymously</h2>
    <p>This post will not be linked to your account. <b>Follow the post to get notifications about it.</b></p>
    <p class="nx-dialog-note">This browser follows it for you for 24 hours.</p>
    <form method="dialog" class="nx-dialog-actions"><button autofocus>OK</button></form>`;
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove());
  dialog.showModal();
});

/**
 * The "Post as me" (on by default) / "Comment as me" (off by default) switch. Without sign-in there is no name to show,
 * so readers see a short note instead: the item is posted anonymously as a guest.
 */
export function asMeSwitch(id, checked, label, hint) {
  if (!user())
    return html`<p class="as-me guest-note">
      🕶️ Not signed in: this is posted anonymously as a guest.
      <button type="button" class="text-button" data-action="auth">Sign in</button> to use your name.
    </p>`;
  return html`<label class="as-me"
    ><input type="checkbox" id="${esc(id)}" name="asMe" ${checked ? "checked" : ""} /> ${esc(label)}
    <small>${esc(hint)}</small></label
  >`;
}

/** A small marker for items posted without signing in. */
export function guestTag(item) {
  return item?.guest ? html`<span class="guest-tag" title="Posted without signing in">guest</span>` : "";
}
