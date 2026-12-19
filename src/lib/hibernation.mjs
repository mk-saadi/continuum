export const HIBERNATION_KEY = 'continuum_hibernation_minutes';
export const HIBERNATION_OPTIONS = [1, 5, 15, 30, 0];
export function readHibernationDelay() {
  let value;
  try { value = Number(localStorage.getItem(HIBERNATION_KEY) ?? 5); } catch { value = 5; }
  return (HIBERNATION_OPTIONS.includes(value) ? value : 5) * 60000;
}
export function setHibernationMinutes(minutes) {
  if (!HIBERNATION_OPTIONS.includes(minutes)) return;
  localStorage.setItem(HIBERNATION_KEY, String(minutes));
  window.dispatchEvent(new Event('continuum:hibernation-settings'));
}
