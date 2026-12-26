import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { CliError } from '../src/errors.js';
import { parseArgs } from '../src/args.js';
import {
  parseTime,
  parseNumericOption,
  formatDuration,
  formatClock,
  formatBytes,
  trimNumber,
  secondsArg,
  resolveOutputPaths,
} from '../src/utils.js';
import {
  parseProbe,
  buildGifFilters,
  buildGifArgs,
  buildCompressArgs,
  buildTrimArgs,
  GIF_PRESETS,
} from '../src/ffmpeg.js';

function isCliError(pattern) {
  return (error) => error instanceof CliError && pattern.test(error.message);
}

test('parseTime 支持秒数、MM:SS 和 HH:MM:SS', () => {
  assert.equal(parseTime('3'), 3);
  assert.equal(parseTime('1.5'), 1.5);
  assert.equal(parseTime('00:03'), 3);
  assert.equal(parseTime('01:02:03.5'), 3723.5);
  assert.equal(parseTime('1:02:03'), 3723);
  assert.equal(parseTime('0'), 0);
});

test('parseTime 拒绝非法输入', () => {
  for (const value of ['', 'abc', '-1', '1:60', '1:2:3:4', '1.2.3', 'NaN', 'Infinity']) {
    assert.throws(() => parseTime(value, '--start'), isCliError(/--start/), `应拒绝：${value}`);
  }
});

test('parseNumericOption 校验数字、整数与范围', () => {
  assert.equal(parseNumericOption(undefined, '--fps', { min: 1, max: 60, defaultValue: 15 }), 15);
  assert.equal(parseNumericOption('12.5', '--fps', { min: 1, max: 60 }), 12.5);
  assert.equal(parseNumericOption('-1', '--loop', { min: -1, max: 100, integer: true }), -1);
  assert.throws(() => parseNumericOption('0', '--fps', { min: 1, max: 60 }), isCliError(/1 到 60/));
  assert.throws(() => parseNumericOption('abc', '--fps'), isCliError(/需要一个数字/));
  assert.throws(
    () => parseNumericOption('1.5', '--width', { min: 16, max: 100, integer: true }),
    isCliError(/必须是整数/),
  );
});

test('格式化工具函数', () => {
  assert.equal(formatDuration(3723.5), '01:02:03.500');
  assert.equal(formatDuration(0), '00:00:00.000');
  assert.equal(formatClock(65), '1:05');
  assert.equal(formatClock(3723), '1:02:03');
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.50 KB');
  assert.equal(formatBytes(10 * 1024 * 1024), '10.0 MB');
  assert.equal(formatBytes(150 * 1024 * 1024), '150 MB');
  assert.equal(trimNumber(15.0), '15');
  assert.equal(trimNumber(0.5), '0.5');
  assert.equal(secondsArg(0.1 + 0.2), '0.3');
});

test('parseArgs 解析长选项、短选项、等号和布尔选项', () => {
  const { options, positionals } = parseArgs(
    ['input.mp4', '-o', 'out.gif', '-w', '320', '--fps=12', '--reverse', '-y', '-q'],
    ['output', 'width', 'fps', 'reverse', 'overwrite', 'quiet'],
  );
  assert.deepEqual(positionals, ['input.mp4']);
  assert.deepEqual(options, {
    output: 'out.gif',
    width: '320',
    fps: '12',
    reverse: true,
    overwrite: true,
    quiet: true,
  });
});

test('parseArgs 支持 -- 分隔符，并拒绝未知选项和缺失值', () => {
  const parsed = parseArgs(['--', '--weird-name.mp4'], ['output']);
  assert.deepEqual(parsed.positionals, ['--weird-name.mp4']);
  assert.deepEqual(parsed.options, {});

  assert.throws(() => parseArgs(['--nope'], ['output']), isCliError(/未知选项：--nope/));
  assert.throws(() => parseArgs(['-z'], ['output']), isCliError(/未知选项：-z/));
  assert.throws(() => parseArgs(['-o'], ['output']), isCliError(/需要一个值/));
  assert.throws(() => parseArgs(['--output='], ['output']), isCliError(/需要一个值/));
  assert.throws(() => parseArgs(['--reverse=true'], ['reverse']), isCliError(/不接受值/));

  const help = parseArgs(['-h'], []);
  assert.equal(help.options.help, true);
});

test('parseProbe 解析 ffmpeg -i 输出', () => {
  const text = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'demo.mp4':
  Metadata:
    major_brand     : isom
  Duration: 00:00:08.00, start: 0.000000, bitrate: 1234 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 1280x720 [SAR 1:1 DAR 16:9], 30 fps, 30 tbr, 15360 tbn (default)
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 128 kb/s (default)
At least one output file must be specified
`;
  const info = parseProbe(text);
  assert.ok(info);
  assert.equal(info.duration, 8);
  assert.equal(info.format, 'mov,mp4,m4a,3gp,3g2,mj2');
  assert.equal(info.bitrateKbps, 1234);
  assert.deepEqual(info.video, {
    codec: 'h264',
    profile: 'High',
    width: 1280,
    height: 720,
    fps: 30,
    bitrateKbps: null,
  });
  assert.deepEqual(info.audio, {
    codec: 'aac',
    profile: 'LC',
    sampleRate: 44100,
    channels: 'stereo',
    bitrateKbps: 128,
  });
});

test('parseProbe 对非媒体输出返回 null', () => {
  assert.equal(parseProbe('random text'), null);
  assert.equal(parseProbe(''), null);
});

test('buildGifFilters 生成两遍调色板滤镜并处理速度与倒放', () => {
  const plain = buildGifFilters({ fps: 15, width: 480, colors: 256, dither: 'sierra2_4a' });
  assert.equal(
    plain.paletteFilter,
    "fps=15,scale='min(480,iw)':-2:flags=lanczos,palettegen=stats_mode=diff:max_colors=256",
  );
  assert.equal(
    plain.gifFilter,
    "fps=15,scale='min(480,iw)':-2:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff:max_colors=256[p];[s1][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle",
  );

  const fancy = buildGifFilters({
    fps: 12,
    width: 320,
    colors: 128,
    dither: 'bayer',
    reverse: true,
    speed: 2,
  });
  assert.equal(
    fancy.paletteFilter,
    "setpts=PTS/2,fps=12,scale='min(320,iw)':-2:flags=lanczos,reverse,palettegen=stats_mode=diff:max_colors=128",
  );
  assert.ok(fancy.gifFilter.includes('paletteuse=dither=bayer:diff_mode=rectangle'));
});

test('buildGifArgs 把 -ss 放在 -i 之前并传入循环次数', () => {
  const input = 'input.mp4';
  const output = 'out.gif';
  const palettePath = 'C:\\tmp\\palette.png';
  const { paletteArgs, gifArgs } = buildGifArgs({
    input,
    output,
    palettePath,
    start: 1.5,
    duration: 3,
    fps: 15,
    width: 480,
    colors: 256,
    dither: 'sierra2_4a',
    loop: 2,
    overwrite: false,
  });

  const ss = paletteArgs.indexOf('-ss');
  const inputIndex = paletteArgs.indexOf('-i');
  assert.ok(ss !== -1 && ss < inputIndex);
  assert.equal(paletteArgs[ss + 1], '1.5');
  assert.equal(paletteArgs[inputIndex + 1], input);
  assert.equal(paletteArgs[paletteArgs.indexOf('-t') + 1], '3');
  assert.equal(paletteArgs.at(-1), palettePath);
  assert.equal(paletteArgs[0], '-y');

  assert.equal(gifArgs[0], '-n');
  assert.equal(gifArgs[gifArgs.indexOf('-i') + 1], input);
  assert.equal(gifArgs[gifArgs.indexOf('-t') + 1], '3');
  assert.deepEqual(gifArgs.slice(-3), ['-loop', '2', output]);
});

test('buildCompressArgs 生成 H.264 压缩参数', () => {
  const args = buildCompressArgs({
    input: 'in.mp4',
    output: 'out.mp4',
    crf: 30,
    encoderPreset: 'slow',
    maxWidth: null,
    overwrite: true,
  });
  assert.equal(args[0], '-y');
  assert.ok(!args.includes('-vf'));
  assert.equal(args[args.indexOf('-c:v') + 1], 'libx264');
  assert.equal(args[args.indexOf('-preset') + 1], 'slow');
  assert.equal(args[args.indexOf('-crf') + 1], '30');
  assert.equal(args.at(-1), 'out.mp4');

  const scaled = buildCompressArgs({
    input: 'in.mp4',
    output: 'out.mp4',
    crf: 28,
    encoderPreset: 'medium',
    maxWidth: 1280,
  });
  assert.equal(scaled[0], '-n');
  assert.equal(scaled[scaled.indexOf('-vf') + 1], "scale='min(1280,iw)':-2:flags=lanczos");
});

test('buildTrimArgs 区分精确重编码与 --copy 流复制', () => {
  const accurate = buildTrimArgs({
    input: 'in.mp4',
    output: 'out.mp4',
    start: 5,
    duration: 3,
    crf: 20,
    encoderPreset: 'medium',
  });
  assert.equal(accurate[accurate.indexOf('-ss') + 1], '5');
  assert.equal(accurate[accurate.indexOf('-c:v') + 1], 'libx264');
  assert.equal(accurate[accurate.indexOf('-crf') + 1], '20');
  assert.ok(!accurate.includes('copy'));

  const copy = buildTrimArgs({
    input: 'in.mp4',
    output: 'out.mp4',
    start: 0,
    duration: 3,
    copy: true,
  });
  assert.ok(!copy.includes('-ss'));
  assert.equal(copy[copy.indexOf('-c') + 1], 'copy');
  assert.equal(copy.at(-1), 'out.mp4');
});

test('GIF 档位保持合理默认值', () => {
  assert.deepEqual(GIF_PRESETS.small, { width: 360, fps: 10, colors: 128, dither: 'bayer' });
  assert.deepEqual(GIF_PRESETS.balanced, { width: 480, fps: 15, colors: 256, dither: 'sierra2_4a' });
  assert.deepEqual(GIF_PRESETS.high, { width: 720, fps: 20, colors: 256, dither: 'sierra2_4a' });
});

test('resolveOutputPaths 处理默认名、文件、已有目录和未创建目录', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgif-unit-'));
  try {
    const input = path.join(dir, 'clip.mp4');
    assert.equal(
      resolveOutputPaths(input, undefined, { ext: '.gif' }).outputPath,
      path.join(dir, 'clip.gif'),
    );
    assert.equal(
      resolveOutputPaths(input, path.join(dir, 'out.gif'), { ext: '.gif' }).outputPath,
      path.join(dir, 'out.gif'),
    );
    assert.equal(
      resolveOutputPaths(input, path.join(dir, 'custom-name'), { ext: '.gif' }).outputPath,
      path.join(dir, 'custom-name'),
    );

    fs.mkdirSync(path.join(dir, 'clips'));
    assert.equal(
      resolveOutputPaths(input, path.join(dir, 'clips'), { ext: '.gif' }).outputPath,
      path.join(dir, 'clips', 'clip.gif'),
    );
    assert.equal(
      resolveOutputPaths(input, path.join(dir, 'newdir') + path.sep, {
        suffix: '.compressed',
        ext: '.mp4',
      }).outputPath,
      path.join(dir, 'newdir', 'clip.compressed.mp4'),
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
