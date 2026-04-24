#!/usr/bin/env node

import 'dotenv/config';
import { program } from 'commander';
import { resolve, join, basename } from 'node:path';
import { mkdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import PQueue from 'p-queue';
import { discoverVideos } from './src/discover.js';
import { loadState, markUploaded } from './src/state.js';
import { extractMedia, generateMetadata, cleanupMedia } from './src/analyze.js';
import { generateThumbnail } from './src/thumbnail.js';
import { upload, AuthRequiredError } from './src/uploader.js';

program
  .argument('<folder>', 'folder containing video files')
  .option('--visibility <type>', 'public, unlisted, or private', 'unlisted')
  .option('--dry-run', 'generate metadata only, skip upload')
  .option('--headful', 'show browser window')
  .option('--limit <n>', 'max videos to process', parseInt)
  .parse();

const folder = resolve(program.args[0]);
const opts = program.opts();

if (!existsSync(folder)) {
  console.error(`Folder not found: ${folder}`);
  process.exit(1);
}

const channelContext = process.env.CHANNEL_CONTEXT || 'A general YouTube channel.';

// Load state and discover new videos
const state = await loadState();
let videos = await discoverVideos(folder, state);

if (opts.limit) {
  videos = videos.slice(0, opts.limit);
}

if (videos.length === 0) {
  console.log('No new videos to process.');
  process.exit(0);
}

console.log(`Found ${videos.length} new video(s) to process.\n`);

const queue = new PQueue({ concurrency: 1 });
let succeeded = 0;
let failed = 0;
let skipped = 0;

for (const video of videos) {
  queue.add(async () => {
    console.log(`\n── Processing: ${video.filename} ──`);
    let tmpDir = null;

    try {
      // Step 1: Extract frames + audio
      console.log('  Extracting frames and audio...');
      const media = await extractMedia(video.path);
      tmpDir = media.tmpDir;

      // Step 2: Generate metadata via Claude
      console.log('  Generating metadata with Claude...');
      const transcript = ''; // Skip transcription for now (Step 4)
      const metadata = await generateMetadata(
        media.framePaths,
        transcript,
        channelContext,
        video.filename,
      );

      console.log(`  Title: ${metadata.title}`);
      console.log(`  Tags: ${metadata.tags.join(', ')}`);

      // Step 3: Generate thumbnail
      console.log('  Generating thumbnail...');
      const thumbOutputDir = opts.dryRun ? join('logs', 'dry-run') : tmpDir;
      await mkdir(thumbOutputDir, { recursive: true });
      const thumbnailPath = join(thumbOutputDir, `${video.hash.slice(0, 12)}-thumb.jpg`);
      await generateThumbnail(
        media.framePaths[metadata.thumbnailFrameIndex] || media.framePaths[4],
        thumbnailPath,
        metadata.thumbnailText,
      );

      // Dry-run: print metadata and save thumbnail, don't upload
      if (opts.dryRun) {
        console.log('\n  [DRY RUN] Metadata:');
        console.log(JSON.stringify(metadata, null, 2));
        console.log(`  Thumbnail saved to: ${thumbnailPath}`);
        succeeded++;
        return;
      }

      // Step 4: Upload
      console.log('  Uploading to YouTube...');
      const headless = !opts.headful;
      const url = await upload({
        videoPath: resolve(video.path),
        title: metadata.title,
        description: metadata.description,
        tags: metadata.tags,
        thumbnailPath,
        visibility: opts.visibility,
        headless,
      });

      console.log(`  Uploaded: ${url}`);

      // Step 5: Update state and archive
      await markUploaded(state, video.hash, {
        title: metadata.title,
        url,
        filename: video.filename,
      });

      // Move source video to archive folder
      const archiveDir = join(folder, 'archive');
      await mkdir(archiveDir, { recursive: true });
      const archivePath = join(archiveDir, video.filename);
      await rename(video.path, archivePath);
      console.log(`  Archived: ${archivePath}`);

      succeeded++;
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        console.error(`\n  AUTH REQUIRED: ${err.message}`);
        console.error('  Run: node test-login.js');
        // Stop the whole run
        queue.clear();
        skipped += videos.length - succeeded - failed - 1;
        failed++;
        return;
      }
      console.error(`  FAILED: ${err.message}`);
      failed++;
    } finally {
      if (tmpDir && !opts.dryRun) {
        await cleanupMedia(tmpDir);
      }
    }
  });
}

await queue.onIdle();

// Summary
console.log(`\n══ Summary ══`);
console.log(`  Succeeded: ${succeeded}`);
console.log(`  Failed:    ${failed}`);
console.log(`  Skipped:   ${skipped} (already uploaded)`);
