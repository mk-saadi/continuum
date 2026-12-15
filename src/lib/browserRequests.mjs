// User actions open a tab in the owning chat's built-in browser.
export function openBrowser(input) {
  window.dispatchEvent(new CustomEvent('continuum:open-browser', { detail: input }));
}
