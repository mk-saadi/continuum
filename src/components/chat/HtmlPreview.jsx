import React, { useMemo } from 'react';
import { htmlPreviewDocument } from '../../lib/htmlPreview.mjs';

// HTML runner surface. Presentation and tabs belong to PreviewHost/PreviewModal.
export default function HtmlPreview({ code, token, revision = 0, title = 'HTML preview', active = true }) {
	const source = useMemo(() => htmlPreviewDocument(code, token), [code, token]);
	return <iframe key={revision} title={title} srcDoc={source}
		data-preview-active={active ? 'true' : 'false'} sandbox="allow-scripts" referrerPolicy="no-referrer" />;
}
