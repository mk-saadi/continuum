// Shared by the dashboard and log source labels; CSS variables follow themes.
const colors = ['var(--accent)', 'var(--info, #5298c8)', 'var(--success, #609a70)', 'var(--warning, #bf8740)'];
export const engineModelColor = index => colors[Math.max(0, index) % colors.length];
