import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, OPTION_DEFS } from './args.js';
import { CliError } from './errors.js';
import {
  GIF_PRESETS,
  DITHER_METHODS,
  ENCODER_PRESETS,
  probeMedia,
  buildGifArgs,
  buildCompressArgs,
  buildTrimArgs,
  runFfmpeg,
} from './ffmpeg.js';
import {
  parseTime,
  parseNumericOption,
  formatDuration,
  formatClock,
  formatBytes,
  trimNumber,
  resolveOutputPaths,
} from './utils.js';

const VERSION = readVersion();

function readVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const COMMAND_OPTIONS = {
  gif: [
    'output',
    'preset',
    'width',
    'fps',
    'colors',
    'dither',
    'start',
    'end',
    'duration',
    'speed',
    'reverse',
    'loop',
    'overwrite',
    'quiet',
  ],
  compress: ['output', 'crf', 'encoderPreset', 'maxWidth', 'overwrite', 'quiet'],
  trim: ['output', 'start', 'end', 'duration', 'copy', 'crf', 'encoderPreset', 'overwrite', 'quiet'],
  info: [],
};

const COMMAND_META = {
  gif: {
    usage: 'vgif gif <输入视频> [选项]',
    summary: '把视频转成 GIF（两遍调色板，画质更好）。省略 gif 时默认执行本命令。',
    notes: [
      '默认输出：输入文件同目录、同名 .gif（demo.mp4 -> demo.gif）。',
      '档位 small    = 宽 360 · 10 fps · 128 色 · bayer 抖动',
      '档位 balanced = 宽 480 · 15 fps · 256 色 · sierra2_4a 抖动（默认）',
      '档位 high     = 宽 720 · 20 fps · 256 色 · sierra2_4a 抖动',
      '显式传入的 --width / --fps / --colors / --dither 会覆盖档位默认值。',
      '宽度只缩小不放大；时间参数支持 3、1.5、00:03、01:02:03.5。',
    ],
    examples: [
      'vgif demo.mp4',
      'vgif demo.mp4 -w 640 -f 15 -d 5',
      'vgif gif demo.mp4 -p high -s 00:03 -e 00:08 --reverse -o clips/demo.gif',
      'vgif gif demo.mp4 --speed 2 --loop -1 -o loop-once.gif',
    ],
  },
  compress: {
    usage: 'vgif compress <输入视频> [选项]',
    summary: '把视频压缩为 H.264 + AAC 的 MP4，默认输出 <原名>.compressed.mp4。',
    notes: [
      '--crf 越大文件越小、画质越低；28 适合快速分享，23 更接近原画质。',
      '--max-width 只缩小不放大；不传则保持原分辨率。',
    ],
    examples: [
      'vgif compress big.mp4',
      'vgif compress big.mp4 --crf 26 --max-width 1280',
      'vgif compress big.mp4 --crf 30 --encoder-preset slow -o small.mp4',
    ],
  },
  trim: {
    usage: 'vgif trim <输入视频> [选项]',
    summary: '裁剪一段视频，默认输出 <原名>.trimmed.mp4。',
    notes: [
      '默认重新编码，切点精确；加 --copy 则不重编码、速度极快，但起点会对齐到最近的关键帧。',
      '至少需要 --start、--end、--duration 之一。',
      '--copy 不能与 --crf / --encoder-preset 同时使用。',
    ],
    examples: [
      'vgif trim demo.mp4 -s 5 -d 3',
      'vgif trim demo.mp4 -s 00:10 -e 00:25 -o clips/part.mp4',
      'vgif trim long.mp4 -s 1:30 -d 20 --copy',
    ],
  },
  info: {
    usage: 'vgif info <输入视频>',
    summary: '查看视频的时长、分辨率、帧率、编码和音轨信息。',
    notes: [],
    examples: ['vgif info demo.mp4'],
  },
};

function generalHelp() {
  return `vgif v${VERSION} — 把视频快速变成 GIF，也能压缩和裁剪

用法
  vgif <输入视频> [选项]              直接转成 GIF（等同于 vgif gif）
  vgif gif <输入视频> [选项]          转成高质量 GIF（两遍调色板）
  vgif compress <输入视频> [选项]     压缩为 H.264 MP4
  vgif trim <输入视频> [选项]         精确裁剪片段
  vgif info <输入视频>                查看时长、分辨率、编码等信息

GIF 常用选项
  -o, --output <文件>       输出路径；默认与输入同目录、同名 .gif
  -p, --preset <档位>       small | balanced | high（默认 balanced）
  -w, --width <像素>        最大宽度，不放大（默认 360 / 480 / 720）
  -f, --fps <帧率>          帧率 1-60（默认 10 / 15 / 20）
  --colors <数量>           调色板颜色数 2-256
  --dither <算法>           抖动算法：sierra2_4a（默认）、bayer、none 等
  -s, --start <时间>        开始时间，如 3、1.5、00:03、01:02:03.5
  -e, --end <时间>          结束时间（与 --duration 二选一）
  -d, --duration <时间>     截取时长（与 --end 二选一）
  --speed <倍率>            播放速度 0.1-10，2 表示两倍速
  --reverse                 倒放
  --loop <次数>             0 无限循环（默认）、-1 不循环、N 循环 N 次
  -y, --overwrite           覆盖已存在的输出文件
  -q, --quiet               安静模式，不打印进度和结果

压缩常用选项
  -o, --output <文件>       输出路径；默认 <原名>.compressed.mp4
  --crf <质量>              H.264 质量 0-51，越大越小（默认 28）
  --encoder-preset <档位>   x264 编码档位（默认 medium）
  --max-width <像素>        最大宽度，不放大

裁剪常用选项
  -o, --output <文件>       输出路径；默认 <原名>.trimmed.mp4
  -s, -e, -d                开始 / 结束 / 时长
  --copy                    不重编码，按关键帧快速裁剪
  --crf <质量>              重编码质量（默认 20）

示例
  vgif demo.mp4
  vgif demo.mp4 -w 640 -f 15 -d 5
  vgif gif demo.mp4 -p high -s 00:03 -e 00:08 --reverse -o clips/demo.gif
  vgif compress big.mp4 --crf 28 --max-width 1280
  vgif trim demo.mp4 -s 5 -d 3 --copy
  vgif info demo.mp4

提示
  · 输入不限于 MP4，ffmpeg 能解码的 MOV / MKV / WebM 等也可以。
  · 每个子命令都有独立选项，运行 vgif <命令> --help 查看。
  · 退出码：0 成功，1 失败。
`;
}

function displayWidth(text) {
  let width = 0;
  for (const char of String(text)) {
    const code = char.codePointAt(0);
    const wide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe4f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6);
    width += wide ? 2 : 1;
  }
  return width;
}

function padEndDisplay(text, width) {
  return `${text}${' '.repeat(Math.max(0, width - displayWidth(text)))}`;
}

function formatOptionHelp(command) {
  const lines = COMMAND_OPTIONS[command].map((key) => {
    const def = OPTION_DEFS[key];
    const flags = def.short ? `-${def.short}, --${def.long}` : `    --${def.long}`;
    const left = def.type === 'value' ? `${flags} ${def.valueHint}` : flags;
    return `  ${padEndDisplay(left, 32)} ${def.desc}`;
  });
  lines.push(`  ${padEndDisplay('-h, --help', 32)} 显示本命令帮助`);
  return lines.join('\n');
}

function commandHelp(command) {
  const meta = COMMAND_META[command];
  const parts = [
    `vgif ${command} — ${meta.summary}`,
    '',
    '用法',
    `  ${meta.usage}`,
    '',
    '选项',
    formatOptionHelp(command),
  ];
  if (meta.notes.length > 0) {
    parts.push('', '说明', ...meta.notes.map((note) => `  ${note}`));
  }
  parts.push('', '示例', ...meta.examples.map((example) => `  ${example}`), '');
  return parts.join('\n');
}

function requireSingleInput(positionals, command) {
  const usage = COMMAND_META[command].usage;
  if (positionals.length === 0) {
    throw new CliError(`缺少输入视频。用法：${usage}`);
  }
  if (positionals.length > 1) {
    throw new CliError(
      `一次只能处理一个视频，收到了 ${positionals.length} 个输入：${positionals.join('、')}。`,
    );
  }
  return positionals[0];
}

function ensureInputFile(input) {
  let stat;
  try {
    stat = fs.statSync(input);
  } catch {
    throw new CliError(`找不到输入文件：${input}`);
  }
  if (!stat.isFile()) {
    throw new CliError(`输入路径不是文件：${input}`);
  }
}

function parseTimeOptions(opts) {
  const start = opts.start !== undefined ? parseTime(opts.start, '--start') : 0;
  const end = opts.end !== undefined ? parseTime(opts.end, '--end') : null;
  const duration = opts.duration !== undefined ? parseTime(opts.duration, '--duration') : null;

  if (end !== null && duration !== null) {
    throw new CliError('--end 和 --duration 不能同时使用，请只保留一个。');
  }
  if (end !== null && end <= start) {
    throw new CliError(`--end（${formatClock(end)}）必须大于 --start（${formatClock(start)}）。`);
  }
  if (duration !== null && duration <= 0) {
    throw new CliError('--duration 必须大于 0。');
  }
  return { start, end, duration };
}

function selectRange(info, { start, end, duration }) {
  if (start >= info.duration) {
    throw new CliError(
      `开始时间 ${formatClock(start)} 超过了视频时长 ${formatClock(info.duration)}。`,
    );
  }

  let selectedEnd =
    duration !== null ? start + duration : end !== null ? end : info.duration;
  let clamped = false;
  if (selectedEnd > info.duration + 1e-6) {
    selectedEnd = info.duration;
    clamped = true;
  }

  const selectedDuration = selectedEnd - start;
  if (!(selectedDuration > 0.0005)) {
    throw new CliError('截取后的时长为 0，请检查 --start / --end / --duration。');
  }
  return { selectedEnd, selectedDuration, clamped };
}

function prepareOutput(input, output, { suffix = '', ext = '', overwrite = false } = {}) {
  const { outputPath } = resolveOutputPaths(input, output, { suffix, ext });
  const inputAbs = path.resolve(input);
  const outputAbs = path.resolve(outputPath);
  const same =
    process.platform === 'win32'
      ? inputAbs.toLowerCase() === outputAbs.toLowerCase()
      : inputAbs === outputAbs;
  if (same) {
    throw new CliError('输出文件不能和输入文件相同，请用 -o 指定其他路径。');
  }

  if (fs.existsSync(outputAbs)) {
    let stat = null;
    try {
      stat = fs.statSync(outputAbs);
    } catch {
      stat = null;
    }
    if (stat && stat.isDirectory()) {
      throw new CliError(`输出路径是一个已存在的目录，请在该目录后写出文件名：${outputAbs}`);
    }
    if (!overwrite) {
      throw new CliError(
        `输出文件已存在：${outputAbs}\n如需覆盖，请加 --overwrite（或 -y）；或用 -o 指定其他路径。`,
      );
    }
  }

  fs.mkdirSync(path.dirname(outputAbs), { recursive: true });
  return outputAbs;
}

function displayPath(file) {
  const rel = path.relative(process.cwd(), file);
  if (!rel) return file;
  if (rel.startsWith('..') || path.isAbsolute(rel)) return file;
  return rel;
}

function writeHeader(io, input, output, details) {
  io.stdout.write(`vgif · ${path.basename(input)} → ${displayPath(output)}\n`);
  for (const detail of details) {
    io.stdout.write(`  ${detail}\n`);
  }
}

function createProgress(enabled, label, stderr) {
  const width = 24;
  let lastPercent = -1;
  let active = false;
  return {
    update(seconds, duration, ended = false) {
      if (!enabled || !duration || duration <= 0) return;
      const current = ended ? duration : seconds;
      const percent = Math.min(100, Math.max(0, Math.round((current / duration) * 100)));
      if (percent === lastPercent) return;
      lastPercent = percent;
      const filled = Math.round((percent / 100) * width);
      stderr.write(
        `\r  ${label} [${'█'.repeat(filled)}${'░'.repeat(width - filled)}] ${String(percent).padStart(3)}%`,
      );
      active = true;
    },
    finish() {
      if (active) {
        stderr.write('\n');
        active = false;
      }
    },
  };
}

function elapsedSeconds(startedAt) {
  return Number(process.hrtime.bigint() - startedAt) / 1e9;
}

function sizeChangeText(inputSize, outputSize) {
  if (!(inputSize > 0)) return '';
  const ratio = (outputSize - inputSize) / inputSize;
  if (Math.abs(ratio) < 0.005) return '与原文件大小基本一致';
  if (ratio < 0) return `比原文件小 ${Math.round(-ratio * 100)}%`;
  return `比原文件大 ${Math.round(ratio * 100)}%`;
}

function formatVideoStream(video) {
  const parts = [`${video.codec}${video.profile ? ` (${video.profile})` : ''}`];
  if (video.width && video.height) parts.push(`${video.width}x${video.height}`);
  if (video.fps) parts.push(`${trimNumber(video.fps)} fps`);
  if (video.bitrateKbps) parts.push(`${video.bitrateKbps} kb/s`);
  return parts.join(' · ');
}

function formatAudioStream(audio) {
  const parts = [`${audio.codec}${audio.profile ? ` (${audio.profile})` : ''}`];
  if (audio.sampleRate) parts.push(`${audio.sampleRate} Hz`);
  if (audio.channels) parts.push(audio.channels);
  if (audio.bitrateKbps) parts.push(`${audio.bitrateKbps} kb/s`);
  return parts.join(' · ');
}

async function commandGif(positionals, opts, io) {
  const input = requireSingleInput(positionals, 'gif');
  ensureInputFile(input);

  const presetName = opts.preset ?? 'balanced';
  const preset = GIF_PRESETS[presetName];
  if (!preset) {
    throw new CliError(`未知的 GIF 档位：${presetName}。可选：small、balanced、high。`);
  }

  const width = parseNumericOption(opts.width, '--width', {
    min: 16,
    max: 4096,
    integer: true,
    defaultValue: preset.width,
  });
  const fps = parseNumericOption(opts.fps, '--fps', {
    min: 1,
    max: 60,
    defaultValue: preset.fps,
  });
  const colors = parseNumericOption(opts.colors, '--colors', {
    min: 2,
    max: 256,
    integer: true,
    defaultValue: preset.colors,
  });
  const dither = opts.dither ?? preset.dither;
  if (!DITHER_METHODS.includes(dither)) {
    throw new CliError(`未知的抖动算法：${dither}。可选：${DITHER_METHODS.join('、')}。`);
  }
  const loop = parseNumericOption(opts.loop, '--loop', {
    min: -1,
    max: 100000,
    integer: true,
    defaultValue: 0,
  });
  const speed = parseNumericOption(opts.speed, '--speed', {
    min: 0.1,
    max: 10,
    defaultValue: 1,
  });
  const reverse = Boolean(opts.reverse);
  const overwrite = Boolean(opts.overwrite);
  const quiet = Boolean(opts.quiet);
  const range = parseTimeOptions(opts);

  const info = await probeMedia(input);
  const { selectedEnd, selectedDuration } = selectRange(info, range);
  const output = prepareOutput(input, opts.output, { suffix: '', ext: '.gif', overwrite });

  if (!quiet) {
    const details = [
      `${presetName} 档位`,
      `宽 ≤ ${width}px`,
      `${trimNumber(fps)} fps`,
      `${colors} 色`,
      dither,
    ];
    if (speed !== 1) details.push(`${trimNumber(speed)}x 速度`);
    if (reverse) details.push('倒放');
    if (range.start > 0 || selectedEnd < info.duration - 0.001) {
      details.push(`片段 ${formatClock(range.start)}–${formatClock(selectedEnd)}`);
    }
    writeHeader(io, input, output, [details.join(' · ')]);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgif-'));
  const palettePath = path.join(tmpDir, 'palette.png');
  const startedAt = process.hrtime.bigint();

  try {
    const { paletteArgs, gifArgs } = buildGifArgs({
      input,
      output,
      palettePath,
      start: range.start,
      duration: selectedDuration,
      fps,
      width,
      colors,
      dither,
      reverse,
      speed,
      loop,
      overwrite,
    });

    if (!quiet) io.stdout.write('  正在分析画面并生成调色板…\n');
    await runFfmpeg(paletteArgs);

    const progress = createProgress(!quiet && Boolean(io.stderr.isTTY), '编码 GIF', io.stderr);
    try {
      await runFfmpeg(gifArgs, {
        duration: selectedDuration / speed,
        onProgress: progress.update,
      });
    } finally {
      progress.finish();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const elapsed = elapsedSeconds(startedAt);
  const size = fs.statSync(output).size;
  if (!quiet) {
    io.stdout.write(`✓ 已生成 ${displayPath(output)}\n  ${formatBytes(size)} · 用时 ${elapsed.toFixed(1)}s\n`);
  }
}

async function commandCompress(positionals, opts, io) {
  const input = requireSingleInput(positionals, 'compress');
  ensureInputFile(input);

  const crf = parseNumericOption(opts.crf, '--crf', { min: 0, max: 51, defaultValue: 28 });
  const encoderPreset = opts.encoderPreset ?? 'medium';
  if (!ENCODER_PRESETS.includes(encoderPreset)) {
    throw new CliError(
      `未知的编码档位：${encoderPreset}。可选：${ENCODER_PRESETS.join('、')}。`,
    );
  }
  const maxWidth =
    opts.maxWidth === undefined
      ? null
      : parseNumericOption(opts.maxWidth, '--max-width', {
          min: 16,
          max: 7680,
          integer: true,
        });
  const overwrite = Boolean(opts.overwrite);
  const quiet = Boolean(opts.quiet);

  const info = await probeMedia(input);
  const output = prepareOutput(input, opts.output, {
    suffix: '.compressed',
    ext: '.mp4',
    overwrite,
  });

  if (!quiet) {
    writeHeader(io, input, output, [
      [`H.264 · CRF ${trimNumber(crf)} · ${encoderPreset}`, maxWidth ? `宽 ≤ ${maxWidth}px` : '保持原分辨率'].join(
        ' · ',
      ),
    ]);
    io.stdout.write('  正在压缩…\n');
  }

  const startedAt = process.hrtime.bigint();
  const progress = createProgress(!quiet && Boolean(io.stderr.isTTY), '压缩视频', io.stderr);
  try {
    await runFfmpeg(
      buildCompressArgs({ input, output, crf, encoderPreset, maxWidth, overwrite }),
      { duration: info.duration, onProgress: progress.update },
    );
  } finally {
    progress.finish();
  }

  const elapsed = elapsedSeconds(startedAt);
  const outputSize = fs.statSync(output).size;
  if (!quiet) {
    const change = sizeChangeText(info.size, outputSize);
    const suffix = change ? `，${change}` : '';
    io.stdout.write(
      `✓ 已生成 ${displayPath(output)}\n  ${formatBytes(outputSize)}（原 ${formatBytes(info.size)}${suffix}）· 用时 ${elapsed.toFixed(1)}s\n`,
    );
  }
}

async function commandTrim(positionals, opts, io) {
  const input = requireSingleInput(positionals, 'trim');
  ensureInputFile(input);

  if (opts.start === undefined && opts.end === undefined && opts.duration === undefined) {
    throw new CliError(
      'trim 至少需要 --start、--end、--duration 之一。例如：vgif trim demo.mp4 -s 5 -d 3',
    );
  }

  const copy = Boolean(opts.copy);
  if (copy && (opts.crf !== undefined || opts.encoderPreset !== undefined)) {
    throw new CliError('--copy 不重新编码，不能与 --crf / --encoder-preset 同时使用。');
  }
  const crf = parseNumericOption(opts.crf, '--crf', { min: 0, max: 51, defaultValue: 20 });
  const encoderPreset = opts.encoderPreset ?? 'medium';
  if (!ENCODER_PRESETS.includes(encoderPreset)) {
    throw new CliError(
      `未知的编码档位：${encoderPreset}。可选：${ENCODER_PRESETS.join('、')}。`,
    );
  }
  const overwrite = Boolean(opts.overwrite);
  const quiet = Boolean(opts.quiet);
  const range = parseTimeOptions(opts);

  const info = await probeMedia(input);
  const { selectedEnd, selectedDuration } = selectRange(info, range);
  const output = prepareOutput(input, opts.output, {
    suffix: '.trimmed',
    ext: '.mp4',
    overwrite,
  });

  if (!quiet) {
    const mode = copy
      ? '快速裁剪 · 不重编码（按关键帧对齐）'
      : `精确裁剪 · H.264 CRF ${trimNumber(crf)} · ${encoderPreset}`;
    writeHeader(io, input, output, [
      `${mode} · 片段 ${formatClock(range.start)}–${formatClock(selectedEnd)}（${trimNumber(selectedDuration)}s）`,
    ]);
    io.stdout.write(copy ? '  正在裁剪（流复制）…\n' : '  正在裁剪并重新编码…\n');
  }

  const startedAt = process.hrtime.bigint();
  const progress = createProgress(!quiet && Boolean(io.stderr.isTTY), '裁剪视频', io.stderr);
  try {
    await runFfmpeg(
      buildTrimArgs({
        input,
        output,
        start: range.start,
        duration: selectedDuration,
        copy,
        crf,
        encoderPreset,
        overwrite,
      }),
      { duration: selectedDuration, onProgress: progress.update },
    );
  } finally {
    progress.finish();
  }

  const elapsed = elapsedSeconds(startedAt);
  const outputSize = fs.statSync(output).size;
  if (!quiet) {
    const change = sizeChangeText(info.size, outputSize);
    const suffix = change ? `，${change}` : '';
    io.stdout.write(
      `✓ 已生成 ${displayPath(output)}\n  ${formatBytes(outputSize)}（原 ${formatBytes(info.size)}${suffix}）· 用时 ${elapsed.toFixed(1)}s\n`,
    );
  }
}

async function commandInfo(positionals, io) {
  const input = requireSingleInput(positionals, 'info');
  ensureInputFile(input);

  const info = await probeMedia(input);
  const lines = [
    `文件   ${path.resolve(input)}`,
    `大小   ${formatBytes(info.size)}`,
    `容器   ${info.format}`,
    `时长   ${formatDuration(info.duration)}`,
  ];
  if (info.bitrateKbps) lines.push(`总码率 ${info.bitrateKbps} kb/s`);
  if (info.video) lines.push(`视频   ${formatVideoStream(info.video)}`);
  lines.push(`音频   ${info.audio ? formatAudioStream(info.audio) : '无'}`);
  io.stdout.write(`${lines.join('\n')}\n`);
}

async function run(argv, io) {
  if (!argv || argv.length === 0) {
    io.stdout.write(generalHelp());
    return 0;
  }

  const first = argv[0];
  if (first === '-h' || first === '--help') {
    io.stdout.write(generalHelp());
    return 0;
  }
  if (first === '-V' || first === '--version') {
    io.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (first === 'help') {
    const topic = argv[1];
    if (!topic) {
      io.stdout.write(generalHelp());
      return 0;
    }
    if (!Object.hasOwn(COMMAND_META, topic)) {
      throw new CliError(`未知命令：${topic}。可用命令：gif、compress、trim、info。`);
    }
    io.stdout.write(commandHelp(topic));
    return 0;
  }

  let command = 'gif';
  let rest = argv;
  if (Object.hasOwn(COMMAND_META, first)) {
    command = first;
    rest = argv.slice(1);
  }

  const { options, positionals } = parseArgs(rest, COMMAND_OPTIONS[command]);
  if (options.help) {
    io.stdout.write(commandHelp(command));
    return 0;
  }
  if (options.version) {
    io.stdout.write(`${VERSION}\n`);
    return 0;
  }

  switch (command) {
    case 'gif':
      await commandGif(positionals, options, io);
      break;
    case 'compress':
      await commandCompress(positionals, options, io);
      break;
    case 'trim':
      await commandTrim(positionals, options, io);
      break;
    case 'info':
      await commandInfo(positionals, io);
      break;
    default:
      throw new CliError(`未知命令：${command}`);
  }
  return 0;
}

export async function main(argv = process.argv.slice(2), streams = {}) {
  const io = {
    stdout: streams.stdout ?? process.stdout,
    stderr: streams.stderr ?? process.stderr,
  };

  try {
    return await run(argv, io);
  } catch (error) {
    const message =
      error instanceof CliError ? error.message : `发生意外错误：${error?.message ?? error}`;
    io.stderr.write(`错误：${message}\n`);
    if (!(error instanceof CliError) && process.env.VGIF_DEBUG) {
      io.stderr.write(`${error?.stack ?? ''}\n`);
    }
    return error instanceof CliError ? error.exitCode ?? 1 : 1;
  }
}
