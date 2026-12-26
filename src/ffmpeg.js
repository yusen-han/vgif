import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { CliError } from './errors.js';
import { secondsArg } from './utils.js';

const require = createRequire(import.meta.url);

export const GIF_PRESETS = Object.freeze({
  small: Object.freeze({ width: 360, fps: 10, colors: 128, dither: 'bayer' }),
  balanced: Object.freeze({ width: 480, fps: 15, colors: 256, dither: 'sierra2_4a' }),
  high: Object.freeze({ width: 720, fps: 20, colors: 256, dither: 'sierra2_4a' }),
});

export const DITHER_METHODS = Object.freeze([
  'sierra2_4a',
  'bayer',
  'none',
  'floyd_steinberg',
  'heckbert',
  'burkes',
  'atkinson',
  'sierra2',
]);

export const ENCODER_PRESETS = Object.freeze([
  'ultrafast',
  'superfast',
  'veryfast',
  'faster',
  'fast',
  'medium',
  'slow',
  'slower',
  'veryslow',
]);

let cachedFfmpeg = null;

/**
 * 查找 ffmpeg：优先 VGIF_FFMPEG / FFMPEG_PATH，其次 npm 安装的 ffmpeg-static，
 * 最后回退到 PATH 中的 ffmpeg。
 */
export function resolveFfmpeg() {
  if (cachedFfmpeg) return cachedFfmpeg;

  const envPath = process.env.VGIF_FFMPEG || process.env.FFMPEG_PATH;
  if (envPath) {
    if (!fs.existsSync(envPath)) {
      throw new CliError(`环境变量 VGIF_FFMPEG 指向的 ffmpeg 不存在：${envPath}`);
    }
    cachedFfmpeg = envPath;
    return cachedFfmpeg;
  }

  let bundled = null;
  try {
    bundled = require('ffmpeg-static');
  } catch {
    bundled = null;
  }
  if (bundled && fs.existsSync(bundled)) {
    cachedFfmpeg = bundled;
    return cachedFfmpeg;
  }

  cachedFfmpeg = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  return cachedFfmpeg;
}

function spawnError(error) {
  if (error && error.code === 'ENOENT') {
    return new CliError(
      '找不到 ffmpeg。请重新运行 npm install 安装内置 ffmpeg，或通过环境变量 VGIF_FFMPEG 指定 ffmpeg 可执行文件。',
    );
  }
  return new CliError(`无法启动 ffmpeg：${error?.message ?? error}`);
}

function lastNonEmptyLine(text) {
  const lines = String(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 0 ? lines[lines.length - 1] : '';
}

/** 解析 `ffmpeg -i` 输出的媒体信息，便于单元测试。 */
export function parseProbe(stderr) {
  const text = String(stderr ?? '');
  const durationMatch = text.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!durationMatch) return null;

  const duration =
    Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3]);

  const formatMatch = text.match(/Input #0,\s*(.+?),\s*from\s*'([^']*)'/);
  const bitrateMatch = text.match(/Duration:.*?bitrate:\s*(\d+)\s*kb\/s/);
  const lines = text.split(/\r?\n/);
  const videoLine = lines.find((line) => /Stream #\d+:\d+.*: Video:/.test(line));
  const audioLine = lines.find((line) => /Stream #\d+:\d+.*: Audio:/.test(line));

  return {
    duration,
    format: formatMatch ? formatMatch[1].trim() : 'unknown',
    bitrateKbps: bitrateMatch ? Number(bitrateMatch[1]) : null,
    video: videoLine ? parseVideoLine(videoLine) : null,
    audio: audioLine ? parseAudioLine(audioLine) : null,
  };
}

function parseVideoLine(line) {
  const body = line.split(/: Video:\s*/)[1] ?? '';
  const first = body.match(/^([^\s,]+)(?:\s*\(([^)]*)\))?/);
  const dimensions = body.match(/(?:^|[\s,])(\d{2,5})x(\d{2,5})(?=[\s,\[]|$)/);
  const fps = body.match(/(\d+(?:\.\d+)?)\s+fps/);
  const bitrate = body.match(/(\d+)\s*kb\/s/);

  return {
    codec: first?.[1] ?? 'unknown',
    profile: first?.[2] ?? null,
    width: dimensions ? Number(dimensions[1]) : null,
    height: dimensions ? Number(dimensions[2]) : null,
    fps: fps ? Number(fps[1]) : null,
    bitrateKbps: bitrate ? Number(bitrate[1]) : null,
  };
}

function parseAudioLine(line) {
  const body = line.split(/: Audio:\s*/)[1] ?? '';
  const first = body.match(/^([^\s,]+)(?:\s*\(([^)]*)\))?/);
  const sampleRate = body.match(/(\d+)\s+Hz/);
  const channels = body.match(/\d+\s+Hz,\s*([^,\s]+)/);
  const bitrate = body.match(/(\d+)\s*kb\/s/);

  return {
    codec: first?.[1] ?? 'unknown',
    profile: first?.[2] ?? null,
    sampleRate: sampleRate ? Number(sampleRate[1]) : null,
    channels: channels?.[1] ?? null,
    bitrateKbps: bitrate ? Number(bitrate[1]) : null,
  };
}

/**
 * 读取媒体信息。若文件没有视频轨道或无法识别，抛出 CliError。
 */
export function probeMedia(file) {
  const ffmpeg = resolveFfmpeg();
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-i', file], {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });

    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > 300_000) stderr = stderr.slice(-150_000);
    });
    child.on('error', (error) => reject(spawnError(error)));
    child.on('close', () => {
      const info = parseProbe(stderr);
      if (!info) {
        const detail = lastNonEmptyLine(stderr);
        reject(new CliError(`无法识别这个视频文件：${file}${detail ? `\n${detail}` : ''}`));
        return;
      }
      if (!info.video) {
        reject(new CliError(`文件里没有视频轨道：${file}`));
        return;
      }
      let size = 0;
      try {
        size = fs.statSync(file).size;
      } catch {
        size = 0;
      }
      resolve({ ...info, size });
    });
  });
}

function formatFfmpegFailure(stderr, code) {
  const lines = String(stderr)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line &&
        line !== 'Conversion failed!' &&
        !line.startsWith('frame=') &&
        !line.startsWith('size='),
    );
  const tail = lines.slice(-6).join('\n');
  return `ffmpeg 处理失败（退出码 ${code}）${tail ? `：\n${tail}` : '。'}`;
}

/**
 * 运行 ffmpeg。onProgress(seconds, duration, ended) 在提供时启用 -progress 解析。
 */
export function runFfmpeg(args, { onProgress, duration } = {}) {
  const ffmpeg = resolveFfmpeg();
  return new Promise((resolve, reject) => {
    const fullArgs = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
    if (onProgress) fullArgs.push('-progress', 'pipe:1', '-nostats');
    fullArgs.push(...args);

    const child = spawn(ffmpeg, fullArgs, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderr = '';
    let stdoutBuffer = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000);
    });

    if (onProgress) {
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        stdoutBuffer += chunk;
        const lines = stdoutBuffer.split(/\r?\n/);
        stdoutBuffer = lines.pop() ?? '';
        for (const line of lines) {
          const eq = line.indexOf('=');
          if (eq === -1) continue;
          const key = line.slice(0, eq);
          const value = line.slice(eq + 1).trim();
          if (key === 'out_time_us' || key === 'out_time_ms') {
            const microseconds = Number(value);
            if (Number.isFinite(microseconds)) {
              onProgress(Math.max(0, microseconds / 1_000_000), duration, false);
            }
          } else if (key === 'progress' && value === 'end') {
            onProgress(duration ?? 0, duration, true);
          }
        }
      });
    } else {
      child.stdout.resume();
    }

    child.on('error', (error) => reject(spawnError(error)));
    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stderr });
      } else if (code === null) {
        reject(new CliError('ffmpeg 被中断。'));
      } else {
        reject(new CliError(formatFfmpegFailure(stderr, code)));
      }
    });
  });
}

function seekInputArgs(input, start, duration) {
  const args = [];
  if (start > 0) args.push('-ss', secondsArg(start));
  args.push('-i', input);
  if (duration !== null && duration !== undefined) args.push('-t', secondsArg(duration));
  return args;
}

/**
 * GIF 的两遍调色板滤镜：
 * 1) palettegen 先扫描全片生成专属调色板；
 * 2) paletteuse 用该调色板编码 GIF。
 */
export function buildGifFilters({ fps, width, colors, dither, reverse = false, speed = 1 }) {
  const chain = [];
  if (speed !== 1) chain.push(`setpts=PTS/${secondsArg(speed)}`);
  chain.push(`fps=${secondsArg(fps)}`);
  chain.push(`scale='min(${width},iw)':-2:flags=lanczos`);
  if (reverse) chain.push('reverse');

  const base = chain.join(',');
  return {
    paletteFilter: `${base},palettegen=stats_mode=diff:max_colors=${colors}`,
    gifFilter: `${base},split[s0][s1];[s0]palettegen=stats_mode=diff:max_colors=${colors}[p];[s1][p]paletteuse=dither=${dither}:diff_mode=rectangle`,
  };
}

export function buildGifArgs({
  input,
  output,
  palettePath,
  start,
  duration,
  fps,
  width,
  colors,
  dither,
  reverse = false,
  speed = 1,
  loop = 0,
  overwrite = false,
}) {
  const { paletteFilter, gifFilter } = buildGifFilters({ fps, width, colors, dither, reverse, speed });
  return {
    paletteArgs: [
      '-y',
      ...seekInputArgs(input, start, duration),
      '-vf',
      paletteFilter,
      '-frames:v',
      '1',
      '-update',
      '1',
      palettePath,
    ],
    gifArgs: [
      overwrite ? '-y' : '-n',
      ...seekInputArgs(input, start, duration),
      '-filter_complex',
      gifFilter,
      '-loop',
      String(loop),
      output,
    ],
  };
}

export function buildCompressArgs({
  input,
  output,
  crf = 28,
  encoderPreset = 'medium',
  maxWidth = null,
  overwrite = false,
}) {
  const args = [overwrite ? '-y' : '-n', '-i', input];
  if (maxWidth) {
    args.push('-vf', `scale='min(${maxWidth},iw)':-2:flags=lanczos`);
  }
  args.push(
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    '-c:v',
    'libx264',
    '-preset',
    encoderPreset,
    '-crf',
    secondsArg(crf),
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    output,
  );
  return args;
}

export function buildTrimArgs({
  input,
  output,
  start = 0,
  duration,
  copy = false,
  crf = 20,
  encoderPreset = 'medium',
  overwrite = false,
}) {
  const args = [overwrite ? '-y' : '-n'];
  if (start > 0) args.push('-ss', secondsArg(start));
  args.push('-i', input);
  if (duration !== null && duration !== undefined) args.push('-t', secondsArg(duration));
  args.push('-map', '0:v:0', '-map', '0:a:0?');

  if (copy) {
    args.push('-c', 'copy', '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart');
  } else {
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      encoderPreset,
      '-crf',
      secondsArg(crf),
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
    );
  }
  args.push(output);
  return args;
}
