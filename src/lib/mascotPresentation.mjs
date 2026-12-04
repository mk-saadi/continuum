// Transient ownership: retained, inactive chat tabs must not hide the companion.
const welcomeOwners = new Set();
const listeners = new Set();
export const getWelcomeMascotVisible = () => welcomeOwners.size > 0;
export const subscribeWelcomeMascot = listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};
export function registerWelcomeMascot() {
    const owner = {};
    const notify = () => listeners.forEach(listener => listener());
    welcomeOwners.add(owner);
    if (welcomeOwners.size === 1) notify();
    return () => {
        if (welcomeOwners.delete(owner) && welcomeOwners.size === 0) notify();
    };
}
