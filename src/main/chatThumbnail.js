'use strict';

// Decode one frame off the main JS thread. An unsupported format gets an
// icon, never an automatic fallback to the full image in the transcript.
async function chatThumbnail(input) {
  try {
    const bytes = await require('sharp')(input, { pages: 1 })
      .rotate().resize(320, 240, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 78 }).toBuffer();
    return 'data:image/webp;base64,' + bytes.toString('base64');
  } catch {
    return null;
  }
}

module.exports = { chatThumbnail };
