import { html } from "/next/ui.js?v=1";

/*
 * Where the writer stands, for a post. Read only when the browser already lets this site see it,
 * so nobody is asked, and the writer can untick it before posting.
 */
export async function here() {
  try {
    const permission = await navigator.permissions.query({ name: "geolocation" });
    if (permission.state !== "granted") return null;
  } catch {
    return null;
  }
  return new Promise((resolve) =>
    navigator.geolocation.getCurrentPosition(
      ({ coords: { latitude: lat, longitude: lon } }) =>
        resolve(lat >= 6 && lat <= 37.6 && lon >= 68 && lon <= 97.6 ? [+lat.toFixed(5), +lon.toFixed(5)] : null),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    ),
  );
}

export function hereSwitch(id, point, checked) {
  return html`<label class="as-me"
    ><input type="checkbox" id="${id}" name="addHere" ${checked ? "checked" : ""} /> Add my location
    <small translate="no">${point[0]}, ${point[1]}</small></label
  >`;
}
