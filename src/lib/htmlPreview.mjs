// Explicit language labels only: never execute a block based on its contents.
export function isHtmlLanguage(language) {
	return /^(html|htm)$/i.test(language || '');
}

export function htmlPreviewDocument(html, escapeToken) {
	// Opaque sandbox origin, no app bridge, no network connections or nested frames.
	// The parent policy also applies; this policy only tightens it.
	return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob: https:; font-src data:; base-uri 'none'; form-action 'none'"><script>addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();parent.postMessage({type:'preview:escape',token:${JSON.stringify(escapeToken)}},'*')}});</script>${html}`;
}
