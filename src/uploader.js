import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export class AuthRequiredError extends Error {
  constructor(message = 'YouTube login required. Run with --headful and log in manually.') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

const STUDIO_URL = 'https://studio.youtube.com';
const UPLOAD_TIMEOUT = 10 * 60 * 1000; // 10 minutes for upload processing

async function saveDiagnostics(page, filename) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = 'logs';
  await mkdir(dir, { recursive: true });
  try {
    await page.screenshot({ path: join(dir, `${ts}-${filename}.png`), fullPage: true });
  } catch {}
  try {
    const html = await page.content();
    await writeFile(join(dir, `${ts}-${filename}.html`), html);
  } catch {}
}

/**
 * Upload a video to YouTube via Playwright browser automation.
 *
 * @param {object} opts
 * @param {string} opts.videoPath - absolute path to the video file
 * @param {string} opts.title - video title (<100 chars)
 * @param {string} opts.description - video description
 * @param {string[]} opts.tags - array of tags
 * @param {string} [opts.thumbnailPath] - path to thumbnail JPEG
 * @param {string} [opts.visibility='unlisted'] - public|unlisted|private
 * @param {boolean} [opts.headless=true] - run browser headless
 * @returns {Promise<string>} - the YouTube video URL
 */
export async function upload({ videoPath, title, description, tags = [], thumbnailPath, visibility = 'unlisted', headless = true }) {
  const context = await chromium.launchPersistentContext('./yt-profile', {
    headless,
    args: ['--disable-blink-features=AutomationControlled'],
    // YouTube Studio needs a decent viewport
    viewport: { width: 1280, height: 900 },
  });

  const page = context.pages()[0] || await context.newPage();

  try {
    // Navigate to YouTube Studio
    await page.goto(STUDIO_URL, { waitUntil: 'networkidle', timeout: 30000 });

    // Check for auth redirect
    if (page.url().includes('accounts.google.com')) {
      throw new AuthRequiredError();
    }

    // Wait for Studio to fully load — look for the upload/create button
    await page.waitForSelector('#create-icon, [id="upload-icon"], ytcp-button#create-icon', { timeout: 15000 });

    // --- Click Create → Upload videos ---
    // The "Create" button in YouTube Studio top bar
    await page.click('#create-icon, [id="upload-icon"], ytcp-button#create-icon');

    // Click "Upload videos" in the dropdown menu
    await page.waitForSelector('#text-item-0, tp-yt-paper-item:has-text("Upload videos")', { timeout: 5000 });
    await page.click('#text-item-0, tp-yt-paper-item:has-text("Upload videos")');

    // --- Set video file via hidden file input ---
    // Wait for the upload dialog with the file input
    await page.waitForSelector('input[type="file"]', { timeout: 10000 });
    const fileInput = await page.$('input[type="file"]');
    await fileInput.setInputFiles(videoPath);

    // --- Wait for the details form to appear ---
    // The title textbox has id="textbox" inside a div with aria-label containing "title"
    const titleBox = await page.waitForSelector(
      '#textbox[aria-label*="title" i], ytcp-social-suggestions-textbox #textbox, [id="title-textarea"] #textbox',
      { timeout: 30000 }
    );

    // --- Fill title ---
    // Clear the prefilled title (filename) and type our title
    await titleBox.click({ clickCount: 3 }); // select all
    await titleBox.press('Meta+a');
    await titleBox.fill('');
    await page.keyboard.type(title, { delay: 10 });

    // --- Fill description ---
    // Description textbox: similar structure, aria-label contains "description"
    const descBox = await page.waitForSelector(
      '#textbox[aria-label*="description" i], [id="description-textarea"] #textbox',
      { timeout: 5000 }
    );
    await descBox.click();
    await descBox.fill('');
    await page.keyboard.type(description, { delay: 5 });

    // --- Upload thumbnail ---
    if (thumbnailPath) {
      // Look for the thumbnail upload input
      const thumbInput = await page.$('input[accept*="image"]');
      if (thumbInput) {
        await thumbInput.setInputFiles(thumbnailPath);
        // Wait a moment for the thumbnail to process
        await page.waitForTimeout(2000);
      }
    }

    // --- Select "Not made for kids" ---
    // The radio button for "No, it's not made for kids"
    const notForKids = await page.waitForSelector(
      '[name="NOT_MADE_FOR_KIDS"], #audience [name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]',
      { timeout: 5000 }
    );
    await notForKids.click();

    // --- Show more → fill tags ---
    if (tags.length > 0) {
      // Click "Show more" to reveal tags input
      const showMore = await page.$('button:has-text("Show more"), ytcp-button:has-text("Show more")');
      if (showMore) {
        await showMore.click();
        await page.waitForTimeout(500);
      }

      // Tags input — inside the "Show more" section
      const tagsInput = await page.waitForSelector(
        'input[aria-label*="Tags" i], [id="tags-container"] input, input[placeholder*="Tag" i]',
        { timeout: 5000 }
      );
      await tagsInput.click();
      // YouTube expects comma-separated tags
      await page.keyboard.type(tags.join(', '), { delay: 5 });
    }

    // --- Click Next 3 times to reach Visibility step ---
    // Next button: #next-button or button with text "Next"
    for (let i = 0; i < 3; i++) {
      const nextBtn = await page.waitForSelector('#next-button, [id="next-button"]', { timeout: 5000 });
      await nextBtn.click();
      await page.waitForTimeout(1000);
    }

    // --- Select visibility ---
    const visibilityMap = {
      public: 'PUBLIC',
      unlisted: 'UNLISTED',
      private: 'PRIVATE',
    };
    const visName = visibilityMap[visibility] || 'UNLISTED';

    // The visibility radio buttons have name attributes
    const visRadio = await page.waitForSelector(
      `[name="${visName}"], tp-yt-paper-radio-button[name="${visName}"]`,
      { timeout: 5000 }
    );
    await visRadio.click();

    // --- Wait for upload/processing to finish ---
    // YouTube shows a progress indicator; wait for it to say "Checks complete" or similar
    // Also look for "Upload complete" or processing percentage reaching 100%
    await page.waitForFunction(() => {
      const text = document.body.innerText;
      return text.includes('Checks complete') ||
             text.includes('Upload complete') ||
             text.includes('Copyright check complete') ||
             (text.includes('100%') && text.includes('Processing'));
    }, { timeout: UPLOAD_TIMEOUT });

    // --- Click Publish/Save ---
    const publishBtn = await page.waitForSelector(
      '#done-button, [id="done-button"]',
      { timeout: 5000 }
    );
    await publishBtn.click();

    // --- Grab the video URL from confirmation dialog ---
    // After publishing, a dialog appears with the video link
    let videoUrl = '';
    try {
      const linkEl = await page.waitForSelector(
        'a.ytcp-video-info[href*="youtu"], a[href*="youtu.be"], span.video-url-fadeable a, [class*="video-url"] a',
        { timeout: 10000 }
      );
      videoUrl = await linkEl.getAttribute('href');
      if (videoUrl && !videoUrl.startsWith('http')) {
        videoUrl = 'https://studio.youtube.com' + videoUrl;
      }
    } catch {
      // Fallback: try to find the URL in the page text
      const content = await page.content();
      const match = content.match(/https:\/\/(youtu\.be|youtube\.com\/video)\/[\w-]+/);
      if (match) videoUrl = match[0];
    }

    // Close the dialog if there's a close button
    const closeBtn = await page.$('[aria-label="Close"], #close-button');
    if (closeBtn) await closeBtn.click();

    return videoUrl || 'uploaded (URL not captured)';
  } catch (err) {
    await saveDiagnostics(page, title.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 50));
    throw err;
  } finally {
    await context.close();
  }
}
