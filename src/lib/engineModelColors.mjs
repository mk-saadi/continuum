// Shared by the dashboard and log source labels; CSS variables follow themes.
const colors = ['var(--accent)', 'var(--info, var(--link))', 'var(--success)', 'var(--warning)'];
export const engineModelColor = index => colors[Math.max(0, index) % colors.length];
