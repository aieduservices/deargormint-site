import { html } from "/next/ui.js?v=1";
import { configured, mock, unit } from "/next/data.js?v=4";
import { sheet, closeSheet, toast, esc } from "/next/ui.js?v=1";
import { icon } from "/next/icons.js?v=1";

const key = "nx-auth";
let current = null;
let refresh = null;
let pending = [];

function stored() {
  try {
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}

function save(value) {
  localStorage.setItem(key, JSON.stringify(value));
  current = value;
  window.dispatchEvent(new Event("nx-auth"));
}

export function user() {
  return current || stored();
}

export function signout() {
  const value = user();
  if (value?.own && value.refreshToken) ours("signout", { refreshToken: value.refreshToken }).catch(() => {});
  localStorage.removeItem(key);
  current = null;
  window.dispatchEvent(new Event("nx-auth"));
  toast("Signed out.");
}

function firebaseError(code) {
  const errors = {
    EMAIL_EXISTS: "An account already exists for this email.",
    EMAIL_NOT_FOUND: "No account was found for this email.",
    INVALID_LOGIN_CREDENTIALS: "The email or password is incorrect.",
    INVALID_PASSWORD: "The email or password is incorrect.",
    WEAK_PASSWORD: "Use a password with at least 8 characters.",
    INVALID_EMAIL: "Enter a valid email address.",
    CREDENTIAL_TOO_OLD_LOGIN_AGAIN: "Sign in again to confirm this change.",
    USER_DISABLED: "This account is disabled.",
    TOO_MANY_ATTEMPTS_TRY_LATER: "Too many attempts. Try again later.",
    INVALID_IDP_RESPONSE: "Google sign-in did not complete. Try again.",
    OPERATION_NOT_ALLOWED: "Google sign-in is not available yet.",
    USE_GOOGLE: "This email already uses Google here. Continue with Google.",
    BAD_CODE: "That code is not right. Check the email and try again.",
    CODE_EXPIRED: "This code no longer works. Send a new code or start again.",
    MAIL_FAILED: "Too many people are joining by email right now. Continue with Google, or try email again in an hour.",
  };
  return errors[code] || "Could not complete this request. Try again.";
}

async function firebase(action, body) {
  const k = configured("KEY");
  if (mock()) {
    if (action === "lookup") return { users: [{ emailVerified: true }] };
    if (action === "delete") return {};
    return {
      idToken: "mock-token",
      refreshToken: "mock-refresh",
      expiresIn: "3600",
      localId: "sample-user",
      email: body.email || "sample@example.test",
      displayName: "Sample Person",
    };
  }
  if (!k) throw Error("Sign-in is not available yet");
  const response = await fetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:" + action + "?key=" + encodeURIComponent(k),
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
  const data = await response.json();
  if (!response.ok) {
    const code = data.error?.message?.split(" ")[0];
    const error = Error(firebaseError(code));
    error.code = code;
    throw error;
  }
  return data;
}

// Sessions of our own server. Google people get one, so they do not use up Firebase's daily limit.
async function ours(action, body, bearer) {
  const headers = { "Content-Type": "application/json" };
  if (bearer) headers.Authorization = "Bearer " + bearer;
  const response = await fetch(configured("API") + "/v2/auth/" + action, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    keepalive: action === "signout",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const taken = "This email already has a password account. Sign in with your password.";
    throw Object.assign(Error(data.error === "EMAIL_EXISTS" ? taken : firebaseError(data.error)), { status: response.status });
  }
  return data;
}

function usesGoogle(idToken) {
  try {
    const part = idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return !!JSON.parse(atob(part)).firebase?.identities?.["google.com"];
  } catch {
    return false;
  }
}

export async function token(force = false) {
  const value = user();
  if (!value) return "";
  if (!force && value.expires && value.expires - Date.now() > 60000) return value.idToken;
  if (!value.refreshToken) return "";
  if (!refresh) {
    refresh = (async () => {
      if (mock()) return { ...value, idToken: "mock-token", expires: Date.now() + 3600000 };
      const k = configured("KEY");
      if (!k) return value;
      if (value.own) {
        const next = await ours("refresh", { refreshToken: value.refreshToken }).catch((error) => {
          if (error.status !== 401) throw error;
          signout();
          throw Error("Please sign in again.");
        });
        return { ...value, idToken: next.idToken, expires: Date.now() + Number(next.expiresIn) * 1000 };
      }
      const response = await fetch("https://securetoken.googleapis.com/v1/token?key=" + encodeURIComponent(k), {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: value.refreshToken }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 400) signout();
        throw Error("Please sign in again.");
      }
      if (usesGoogle(data.id_token)) {
        const mine = await ours("exchange", {}, data.id_token).catch(() => null);
        if (mine) return { ...mine, displayName: mine.displayName || value.displayName, expires: Date.now() + Number(mine.expiresIn) * 1000 };
      }
      return {
        ...value,
        idToken: data.id_token,
        refreshToken: data.refresh_token,
        expires: Date.now() + Number(data.expires_in) * 1000,
      };
    })();
  }
  try {
    const next = await refresh;
    save(next);
    return next.idToken || "";
  } finally {
    refresh = null;
  }
}

export function ensure() {
  if (user()) return Promise.resolve(user());
  return new Promise((resolve) => {
    pending.push(resolve);
    auth("signin");
  });
}

const sendVerification = (idToken) =>
  firebase("sendOobCode", { requestType: "VERIFY_EMAIL", idToken, continueUrl: "https://deargormint.com/next" });

// Google sign-in goes through Google's own button and our server. Firebase is only asked to prove or remove an older login.
let gis = null;

const authHandler = () => `https://${configured("AUTH_DOMAIN") || location.host}/__/auth/handler`;

export const googleClientId = () => (mock() ? "mock-client.apps.googleusercontent.com" : configured("GOOGLE"));

function loadGis() {
  if (!gis) {
    gis = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.onload = () => (window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(Error("blocked")));
      script.onerror = () => reject(Error("blocked"));
      document.head.append(script);
    });
    gis.catch(() => (gis = null));
  }
  return gis;
}

// Draws Google's button in the slot. Each choice of an account gives a Google ID token.
async function googleButton(slot, chosen) {
  const id = await loadGis();
  if (!slot.isConnected) return;
  id.initialize({ client_id: googleClientId(), callback: (reply) => chosen(reply.credential) });
  id.renderButton(slot, {
    theme: "outline",
    size: "large",
    text: "continue_with",
    width: Math.min(400, Math.max(200, Math.floor(slot.clientWidth) || 320)),
  });
}

// Inside the Android app, Google refuses sign-in pages in a WebView, so the app signs in natively and hands
// the page a Google ID token. The bridge exists only on deargormint.com pages.
function appBridge() {
  const bridge = window.DearGormintApp;
  return bridge && typeof bridge.postMessage === "function" ? bridge : null;
}

const inApp = () => /DearGormintApp/.test(navigator.userAgent);

function appGoogleToken(clientId) {
  const bridge = appBridge();
  return new Promise((resolve, reject) => {
    bridge.onmessage = (event) => {
      bridge.onmessage = null;
      let reply = {};
      try {
        reply = JSON.parse(event.data);
      } catch {}
      if (reply.idToken) resolve(reply.idToken);
      else reject(Object.assign(Error(reply.error || "Google sign-in was cancelled."), { quiet: reply.cancelled }));
    };
    bridge.postMessage(JSON.stringify({ type: "google-sign-in", clientId }));
  });
}

async function google() {
  if (mock()) return firebase("signInWithIdp", { email: "google@example.test" });
  const clientId = googleClientId();
  if (!clientId) throw Error("Google sign-in is not available yet.");
  return ours("google", { idToken: await appGoogleToken(clientId) });
}

async function firebaseGoogle(idToken) {
  const data = await firebase("signInWithIdp", {
    postBody: "id_token=" + encodeURIComponent(idToken) + "&providerId=google.com",
    requestUri: authHandler(),
    returnSecureToken: true,
  });
  if (data.needConfirmation) throw Error("This email already has a password account. Sign in with your password.");
  return data;
}

async function signedIn(data, message) {
  save({ ...data, expires: Date.now() + Number(data.expiresIn || 3600) * 1000 });
  toast(message);
  const waiting = pending.splice(0);
  closeSheet();
  if (sessionStorage.getItem("nx-delete-pending") === "1") {
    await firebase("delete", { idToken: await token() });
    sessionStorage.removeItem("nx-delete-pending");
    signout();
  }
  if (location.hash.startsWith("#/i/")) window.dispatchEvent(new HashChangeEvent("hashchange"));
  for (const resolve of waiting) resolve(user());
}

const GOOGLE_G = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;

function showGoogle() {
  const slot = document.querySelector("#google-slot");
  if (!slot || !googleClientId()) return;
  // In an older app without the native bridge Google refuses to sign in, so offer email only.
  if (inApp() && !appBridge() && !mock()) return;
  const failed = (error) => {
    const box = document.querySelector("#auth-error");
    if (box && !error.quiet) box.textContent = error.message;
  };
  if (!appBridge() && !mock()) {
    slot.innerHTML = `<div class="gis"></div><div class="or"><span>or use email</span></div>`;
    googleButton(slot.querySelector(".gis"), (idToken) =>
      ours("google", { idToken })
        .then((data) => signedIn(data, "Signed in with Google."))
        .catch(failed),
    ).catch(() => (slot.innerHTML = ""));
    return;
  }
  slot.innerHTML = `<button type="button" class="google-btn" id="google-btn">${GOOGLE_G}<span>Continue with Google</span></button><div class="or"><span>or use email</span></div>`;
  slot.querySelector("#google-btn").onclick = async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await signedIn(await google(), "Signed in with Google.");
    } catch (error) {
      failed(error);
    } finally {
      button.disabled = false;
    }
  };
}

async function authenticate(mode, form) {
  const fd = new FormData(form);
  const email = fd.get("email");
  const password = fd.get("password");
  if (mock()) return signedIn(await firebase("signInWithPassword", { email }), "Signed in.");
  if (mode === "reset") return enterCode(await ours("reset", { email }));
  if (password.length < 8) throw Error("Use a password with at least 8 characters.");
  const data = await ours("email", { email, password, links: true });
  if (data.ticket) return data.link ? openLink(data) : enterCode(data);
  await signedIn(data, "Signed in.");
}

// A new address: waits until the mailed link was opened. Whoever does not get it can ask for a code.
function openLink({ ticket, email }) {
  sheet(
    html`<div class="sheet-head">
        <span class="eyebrow">YOUR ACCOUNT</span>
        <h2 id="sheet-title">Check your email.</h2>
        <p>We sent a link to ${esc(email)}. Open it, then come back here. Look in spam too.</p>
      </div>
      <p class="muted" id="link-wait" role="status">Waiting for you to open the link…</p>
      <p class="error" id="auth-error" role="status"></p>
      <div class="auth-links"><button id="link-code">No email? Send a code instead</button></div>`,
    () => (pending = []),
  );
  const box = document.querySelector("#link-wait");
  const look = async () => {
    if (!box.isConnected) return;
    try {
      const data = await ours("code", { ticket });
      if (!box.isConnected) return;
      if (!data.pending) return await signedIn(data, "Signed in.");
    } catch (error) {
      if (error.status === 410) {
        box.textContent = "This link no longer works. Close this and start again.";
        return;
      }
    }
    setTimeout(look, 4000);
  };
  setTimeout(look, 4000);
  document.querySelector("#link-code").onclick = async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const data = await ours("resend", { ticket });
      if (data.link) toast("A new link is on its way.");
      else enterCode({ ticket, email });
    } catch (error) {
      document.querySelector("#auth-error").textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };
}

function enterCode({ ticket, email, newPassword }) {
  sheet(
    html`<div class="sheet-head">
        <span class="eyebrow">YOUR ACCOUNT</span>
        <h2 id="sheet-title">Check your email.</h2>
        <p>We sent a 6-digit code to ${esc(email)}. It works for 15 minutes. Look in spam too.</p>
      </div>
      <form id="code-form">
        <label
          >6-digit code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required />
        </label>
        ${newPassword
          ? html`<label
              >New password<input name="password" type="password" required minlength="8" autocomplete="new-password" placeholder="At least 8 characters"
            /></label>`
          : ""}
        <p class="error" id="auth-error" role="status"></p>
        <button class="primary" type="submit">Continue ${icon("arrow", 17)}</button>
      </form>
      <div class="auth-links"><button id="code-again">Send a new code</button></div>`,
    () => (pending = []),
  );
  const attempt = async (button, work) => {
    button.disabled = true;
    try {
      await work();
    } catch (error) {
      const box = document.querySelector("#auth-error");
      if (box) box.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };
  document.querySelector("#code-form").onsubmit = (event) => {
    event.preventDefault();
    const fd = new FormData(event.target);
    attempt(event.target.querySelector("[type=submit]"), async () =>
      signedIn(await ours("code", { ticket, code: fd.get("code"), password: fd.get("password") }), "Signed in."),
    );
  };
  document.querySelector("#code-again").onclick = (event) =>
    attempt(event.currentTarget, async () => {
      await ours("resend", { ticket });
      toast("A new code is on its way.");
    });
}

export function auth(mode = "signin") {
  if (user() && mode === "signin") return account();
  const title =
    mode === "signup" ? "Create an account." : mode === "reset" ? "Reset your password." : "Good to see you.";
  sheet(
    html`<div class="sheet-head">
        <span class="eyebrow">YOUR ACCOUNT</span>
        <h2 id="sheet-title">${title}</h2>
        <p>
          ${!mock() && !configured("KEY")
            ? "Sign-in is not available yet"
            : "Sign in to post, follow and join the discussion."}
        </p>
      </div>
      ${mode !== "reset" ? html`<div id="google-slot"></div>` : ""}
      <form id="auth-form">
        <label
          >Email<input name="email" type="email" required autocomplete="email" placeholder="you@example.com" />
        </label>
        ${mode !== "reset"
          ? html`<label
              >Password<input
                name="password"
                type="password"
                required
                minlength="8"
                autocomplete="${mode === "signup" ? "new-password" : "current-password"}"
                placeholder="At least 8 characters"
            /></label>`
          : ""}
        <p class="error" id="auth-error" role="status"></p>
        <button class="primary" type="submit">
          ${mode === "signup" ? "Create account" : mode === "reset" ? "Send code" : "Sign in"}
          ${icon("arrow", 17)}
        </button>
      </form>
      <div class="auth-links">
        <button data-action="auth-reset">Forgot password?</button>
        <button data-action="${mode === "signup" ? "auth" : "auth-signup"}">
          ${mode === "signup" ? "Sign in" : "Create an account"}
        </button>
      </div>`,
    () => (pending = []), // closing the form cancels what was waiting for it
  );
  showGoogle();
  document.querySelector("#auth-form").onsubmit = async (event) => {
    event.preventDefault();
    const button = event.target.querySelector("[type=submit]");
    button.disabled = true;
    try {
      await authenticate(mode, event.target);
    } catch (error) {
      document.querySelector("#auth-error").textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };
}

export async function lookup() {
  if (!user()) return null;
  if (user().own) return { emailVerified: true };
  const data = await firebase("lookup", { idToken: await token() });
  return data.users?.[0] || null;
}

export async function verified() {
  try {
    return (await lookup())?.emailVerified === true;
  } catch {
    return false;
  }
}

export async function resend() {
  try {
    await sendVerification(await token());
    toast("Verification email sent.");
  } catch (error) {
    toast(error.message);
  }
}

export function verificationPanel() {
  if (document.querySelector("#verify-panel")) return;
  const panel = document.createElement("div");
  panel.id = "verify-panel";
  panel.className = "inline-panel";
  panel.innerHTML = html`<h3>Confirm your email</h3>
    <p>Check your email, then try again.</p>
    <button data-action="verify">Resend verification email</button>
    <button data-action="verified">I have confirmed</button>`;
  (document.querySelector("#sheet-content") || document.querySelector("#dossier-content")).prepend(panel);
}

export async function confirmed() {
  try {
    await token(true);
    const data = await lookup();
    if (data?.emailVerified) {
      sessionStorage.removeItem("nx-unverified");
      document.querySelector("#verify-panel")?.remove();
      toast("Email confirmed.");
    } else toast("Email is not confirmed yet.");
  } catch (error) {
    toast(error.message);
  }
}

export async function account() {
  const value = user();
  sheet(
    html`<div class="sheet-head">
        <span class="eyebrow">YOUR ACCOUNT</span>
        <h2 id="sheet-title">Your details.</h2>
        <p>Public posts show only your name and handle.</p>
      </div>
      <form id="account-form">
        <label>Name<input name="name" value="${esc(value?.displayName || "")}" /> </label>
        <label
          >Handle<input name="handle" pattern="[a-z0-9_]{3,20}" placeholder="your_handle" />
          <small>3–20 lowercase letters, numbers or underscore.</small>
        </label>
        <div class="home-card">
          <strong>Home</strong>
          <p id="home-name">No home set</p>
          <button type="button" data-action="change-home">Change home</button>
        </div>
        <p class="muted">Open a place and choose “Set as my home”.</p>
        <button class="primary" type="submit">Save changes</button>
      </form>
      <div class="auth-links">
        ${value?.app
          ? html`<p class="muted">You are signed in through the app. Sign out or delete your account on its Me page.</p>`
          : html`${value?.own ? "" : html`<button data-action="verify">Resend verification email</button>`}
              <button data-action="signout">Sign out</button>
              <button class="danger" data-action="delete-account">Delete account</button>`}
      </div>`,
  );
  const api = await import("/next/api.js?v=16");
  try {
    const profile = await api.get("/v2/me", { auth: true });
    for (const name of ["name", "handle"]) {
      const input = document.querySelector(`[name=${name}]`);
      if (input && profile[name]) input.value = profile[name];
    }
    if (profile.home) {
      const home = await unit(profile.home, {
        district: profile.homePath?.find((x) => x.startsWith("D")),
        path: profile.homePath,
      }).catch(() => null);
      document.querySelector("#home-name").textContent = home?.name || "Home set";
    }
    document.querySelector("#account-form").onsubmit = async (event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(event.target));
      if (!/^[a-z0-9_]{3,20}$/.test(data.handle)) return toast("Use 3–20 lowercase letters, numbers or underscore.");
      try {
        await api.put("/v2/me", data, { auth: true });
        toast("Changes saved.");
      } catch (error) {
        toast(error.message);
      }
    };
  } catch {}
}

export async function deleteAccount() {
  sheet(
    html`<div class="sheet-head">
        <h2 id="sheet-title">Delete your account?</h2>
        <p>Your posts and comments will be anonymised.</p>
      </div>
      <div class="auth-links">
        <button class="danger" data-action="delete-account-confirm">Delete account</button>
        <button data-action="close-sheet">Cancel</button>
      </div>`,
  );
}

// An older Firebase login exists too, and only Google can prove whose it is.
function confirmWithGoogle() {
  if (appBridge()) return appGoogleToken(googleClientId());
  return new Promise((resolve, reject) => {
    sheet(
      html`<div class="sheet-head">
          <h2 id="sheet-title">Confirm it is you.</h2>
          <p>Choose the Google account you use here. Your account is then deleted.</p>
        </div>
        <div id="google-confirm"></div>
        <div class="auth-links"><button data-action="close-sheet">Cancel</button></div>`,
      () => reject(Object.assign(Error("Your account was not deleted."), { quiet: true })),
    );
    googleButton(document.querySelector("#google-confirm"), resolve).catch(() =>
      reject(Error("Google could not be reached. Try again.")),
    );
  });
}

export async function deleteAccountConfirm() {
  const api = await import("/next/api.js?v=16");
  try {
    const value = user();
    let login = null;
    if (value.own && value.firebase) {
      login = await firebaseGoogle(await confirmWithGoogle());
      if ((login.email || "").toLowerCase() !== value.email.toLowerCase()) throw Error("Choose the Google account you use here.");
    }
    const bearer = await token(value.own);
    const app = await fetch(configured("APP") + "/me", {
      method: "DELETE",
      headers: { Authorization: "Bearer " + bearer },
    });
    if (!app.ok && app.status !== 404) throw Error("Your account was not fully deleted. Try again.");
    // The feed server also ends the session, so it comes after everything that needs one.
    await api.del("/v2/me", { auth: true });
    if (!value.own) await firebase("delete", { idToken: await token() });
    else if (login) await firebase("delete", { idToken: login.idToken });
    signout();
    closeSheet();
  } catch (error) {
    if (error.code === "CREDENTIAL_TOO_OLD_LOGIN_AGAIN") {
      sessionStorage.setItem("nx-delete-pending", "1");
      signout();
      auth("signin");
      toast("Sign in again to confirm account deletion.");
    } else toast(error.message);
  }
}
