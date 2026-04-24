/**
 * Run this first to log into YouTube in the persistent browser profile.
 * Usage: node test-login.js
 *
 * A browser window will open. Log in to your Google/YouTube account.
 * Then navigate to https://studio.youtube.com to confirm access.
 * Close the browser when done — the session is saved in yt-profile/.
 */
import { chromium } from 'playwright';

const context = await chromium.launchPersistentContext('./yt-profile', {
  headless: false,
  args: ['--disable-blink-features=AutomationControlled'],
  viewport: { width: 1280, height: 900 },
});

const page = context.pages()[0] || await context.newPage();
await page.goto('https://studio.youtube.com');

console.log('Browser opened. Log in to YouTube, then close the browser window when done.');
console.log('Your session will be saved in ./yt-profile/');

// Wait for user to close the browser
context.on('close', () => {
  console.log('Browser closed. Profile saved.');
  process.exit(0);
});
