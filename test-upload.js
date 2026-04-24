/**
 * Test the uploader with a real video file.
 * Usage: node test-upload.js <video-path> [thumbnail-path]
 *
 * Make sure you've run test-login.js first to set up the browser profile.
 */
import { upload } from './src/uploader.js';

const videoPath = process.argv[2];
const thumbnailPath = process.argv[3] || undefined;

if (!videoPath) {
  console.error('Usage: node test-upload.js <video-path> [thumbnail-path]');
  process.exit(1);
}

console.log(`Uploading: ${videoPath}`);

try {
  const url = await upload({
    videoPath,
    title: 'Test Upload — Delete Me',
    description: 'This is an automated test upload. Please delete this video.',
    tags: ['test', 'automated', 'delete-me'],
    thumbnailPath,
    visibility: 'private',
    headless: false, // run headful so we can watch it work
  });
  console.log(`Upload successful! URL: ${url}`);
} catch (err) {
  console.error(`Upload failed: ${err.message}`);
  if (err.name === 'AuthRequiredError') {
    console.error('Run: node test-login.js');
  }
  process.exit(1);
}
