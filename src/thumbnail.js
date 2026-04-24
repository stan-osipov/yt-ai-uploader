import sharp from 'sharp';

/**
 * Generate a 1280x720 YouTube thumbnail from a frame.
 * Optionally composites bold text overlay.
 *
 * @param {string} framePath - path to the source frame JPEG
 * @param {string} outputPath - where to save the thumbnail JPEG
 * @param {string|null} overlayText - 2-4 word overlay text, or null
 * @returns {Promise<string>} - outputPath
 */
export async function generateThumbnail(framePath, outputPath, overlayText = null) {
  let pipeline = sharp(framePath)
    .resize(1280, 720, { fit: 'cover' });

  if (overlayText) {
    // Escape XML special chars for SVG
    const escaped = overlayText
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

    // Bold Impact-style white text with thick black stroke, bottom-left
    const svg = `
      <svg width="1280" height="720">
        <style>
          .title {
            font-family: Impact, Arial Black, sans-serif;
            font-size: 80px;
            font-weight: bold;
            text-transform: uppercase;
          }
        </style>
        <text x="60" y="660" class="title"
              stroke="black" stroke-width="8" stroke-linejoin="round"
              fill="white" paint-order="stroke">
          ${escaped}
        </text>
      </svg>`;

    pipeline = pipeline.composite([{
      input: Buffer.from(svg),
      gravity: 'centre',
    }]);
  }

  await pipeline
    .jpeg({ quality: 90 })
    .toFile(outputPath);

  return outputPath;
}
