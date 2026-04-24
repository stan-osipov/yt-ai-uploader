import ffmpeg from 'fluent-ffmpeg';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Anthropic from '@anthropic-ai/sdk';

// ── Frame + Audio Extraction ──────────────────────────────────────────

function getVideoDuration(videoPath) {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(videoPath, (err, metadata) => {
      if (err) return reject(err);
      resolve(metadata.format.duration);
    });
  });
}

function extractFrameAt(videoPath, timestamp, outputPath) {
  return new Promise((resolve, reject) => {
    ffmpeg(videoPath)
      .seekInput(timestamp)
      .frames(1)
      .size('640x?')
      .output(outputPath)
      .on('end', resolve)
      .on('error', reject)
      .run();
  });
}

function extractAudio(videoPath, outputPath) {
  return new Promise((resolve, reject) => {
    ffmpeg(videoPath)
      .audioCodec('libmp3lame')
      .audioBitrate('64k')
      .audioChannels(1)
      .noVideo()
      .output(outputPath)
      .on('end', resolve)
      .on('error', reject)
      .run();
  });
}

/**
 * Extract 10 frames + audio from a video.
 * @param {string} videoPath
 * @returns {Promise<{framePaths: string[], audioPath: string, durationSec: number, tmpDir: string}>}
 */
export async function extractMedia(videoPath) {
  const tmpDir = await mkdtemp(join(tmpdir(), 'yt-uploader-'));
  const durationSec = await getVideoDuration(videoPath);

  // Extract 10 evenly-spaced frames (skip first/last 5% to avoid black frames)
  const start = durationSec * 0.05;
  const end = durationSec * 0.95;
  const interval = (end - start) / 9;

  const framePaths = [];
  for (let i = 0; i < 10; i++) {
    const timestamp = start + interval * i;
    const framePath = join(tmpDir, `frame-${String(i).padStart(2, '0')}.jpg`);
    await extractFrameAt(videoPath, timestamp, framePath);
    framePaths.push(framePath);
  }

  // Extract audio
  const audioPath = join(tmpDir, 'audio.mp3');
  await extractAudio(videoPath, audioPath);

  return { framePaths, audioPath, durationSec, tmpDir };
}

// ── Metadata Generation via Claude ────────────────────────────────────

/**
 * Generate video metadata using Claude.
 * @param {string[]} framePaths - paths to 10 JPEG frames
 * @param {string} transcript - transcript text (can be empty)
 * @param {string} channelContext - description of the channel
 * @param {string} filename - original video filename (fallback)
 * @returns {Promise<{title: string, description: string, tags: string[], thumbnailFrameIndex: number, thumbnailText: string|null}>}
 */
export async function generateMetadata(framePaths, transcript, channelContext, filename) {
  const client = new Anthropic();

  // Build content blocks: channel context + frames + transcript
  const content = [];

  content.push({
    type: 'text',
    text: `You are generating YouTube video metadata. Here is context about the channel:\n\n${channelContext}\n\nI'm going to show you 10 frames from this video (evenly spaced). The original filename is "${filename}".${transcript ? `\n\nTranscript:\n${transcript}` : ''}\n\nAnalyze these frames and generate metadata. Respond with ONLY valid JSON, no markdown fences:\n{\n  "title": "string, under 100 characters, engaging and descriptive",\n  "description": "string, 2-4 paragraphs with relevant details",\n  "tags": ["array", "of", "10-15", "lowercase", "tags"],\n  "thumbnailFrameIndex": 0,\n  "thumbnailText": "2-4 WORD overlay text or null"\n}`,
  });

  // Add all 10 frames as image content blocks
  for (let i = 0; i < framePaths.length; i++) {
    const imageData = await readFile(framePaths[i]);
    content.push({
      type: 'image',
      source: {
        type: 'base64',
        media_type: 'image/jpeg',
        data: imageData.toString('base64'),
      },
    });
    content.push({
      type: 'text',
      text: `Frame ${i}/9`,
    });
  }

  // First attempt
  let response = await client.messages.create({
    model: 'claude-sonnet-4-6-20250514',
    max_tokens: 2000,
    messages: [{ role: 'user', content }],
  });

  let text = response.content[0].text.trim();
  let parsed = tryParseJSON(text);

  // Retry once with stricter prompt
  if (!parsed) {
    const retry = await client.messages.create({
      model: 'claude-sonnet-4-6-20250514',
      max_tokens: 2000,
      messages: [
        { role: 'user', content },
        { role: 'assistant', content: text },
        { role: 'user', content: [{ type: 'text', text: 'That was not valid JSON. Respond with ONLY the JSON object, no markdown fences, no explanation.' }] },
      ],
    });
    text = retry.content[0].text.trim();
    parsed = tryParseJSON(text);
  }

  // Fallback to filename-based metadata
  if (!parsed) {
    console.warn('Claude JSON parsing failed, falling back to filename-based metadata');
    const cleanName = filename.replace(/\.[^.]+$/, '').replace(/[_-]/g, ' ');
    return {
      title: cleanName.slice(0, 100),
      description: cleanName,
      tags: ['video'],
      thumbnailFrameIndex: 4, // middle frame
      thumbnailText: null,
    };
  }

  return {
    title: String(parsed.title || filename).slice(0, 100),
    description: String(parsed.description || ''),
    tags: Array.isArray(parsed.tags) ? parsed.tags.map(String) : [],
    thumbnailFrameIndex: Number(parsed.thumbnailFrameIndex) || 0,
    thumbnailText: parsed.thumbnailText || null,
  };
}

function tryParseJSON(text) {
  // Strip markdown fences if present
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Clean up temporary extraction directory.
 */
export async function cleanupMedia(tmpDir) {
  await rm(tmpDir, { recursive: true, force: true });
}
