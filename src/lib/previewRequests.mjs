export function isLocalPreviewUrl(value) {
	try {
		const url = new URL(value);
		return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
			(/^(localhost|\[::1\])$/.test(url.hostname) || /^127(?:\.\d{1,3}){3}$/.test(url.hostname));
	} catch { return false; }
}
export function openPreview(input) {
	window.dispatchEvent(new CustomEvent('continuum:open-preview', { detail: input }));
}
