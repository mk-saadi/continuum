import React from 'react';
import Tooltip from '../Tooltip.jsx';
import { validateToolImageSource } from '../../lib/imageValidation.mjs';
import { MediaGalleryProvider, useRegisterMedia } from './MediaGallery.jsx';

function Image({ src, compact }) {
  const [missing, setMissing] = React.useState(false);
  const registration = useRegisterMedia({ src, video: false, title: 'Image viewed by agent' });
  if (missing) return <span role="status" className="text-sm opacity-70">Screenshot unavailable — the file was removed.</span>;
  const image = <img onError={() => setMissing(true)} src={src} alt="Image viewed by agent" loading="lazy"
    className="max-h-64 max-w-full ui-radius-control object-contain"
    style={compact ? { width: 420, maxHeight: 320 } : undefined} />;
  return registration ? <Tooltip content="Open image"><button type="button" className="markdown-media-button"
    aria-label="Open image viewed by agent" onClick={() => registration.gallery.open(registration.id)}>
    {image}
  </button></Tooltip> : image;
}

// Kept outside the collapsed text details so the same pixels supplied to the
// model remain visible to the user, including after loading a saved chat.
export default function ToolImagePreview({ images, compact = false }) {
  const sources = React.useMemo(() => [...new Set((Array.isArray(images) ? images : [])
    .map(src => validateToolImageSource(src)).filter(Boolean))], [images]);
  if (!sources.length) return null;
  return <MediaGalleryProvider>
    <div aria-label="Images viewed by agent" className="flex flex-wrap gap-2 px-3 pb-3">
      {sources.map(src => <Image key={src} src={src} compact={compact} />)}
    </div>
  </MediaGalleryProvider>;
}
