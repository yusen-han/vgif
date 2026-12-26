import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveFfmpeg, probeMedia } from '../src/ffmpeg.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, '..', 'bin', 'vgif.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vgif-e2e-'));
let sample;
let sampleGif;

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    cwd: root,
    timeout: 120_000,
    env: { ...process.env, NO_COLOR: '1' },
  });
}

function readGifSize(file) {
  const buffer = fs.readFileSync(file);
  assert.equal(buffer.subarray(0, 3).toString('ascii'), 'GIF', '输出应是 GIF 文件');
  return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
}

before(() => {
  sample = path.join(root, 'sample.mp4');
  sampleGif = path.join(root, 'sample.gif');
  const result = spawnSync(
    resolveFfmpeg(),
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=320x240:rate=24',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=44100',
      '-t',
      '2',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-g',
      '24',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      sample,
    ],
    { encoding: 'utf8', timeout: 120_000 },
  );
  assert.equal(result.status, 0, `生成测试视频失败：${result.stderr}`);
  assert.ok(fs.existsSync(sample));
});

after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

test('默认命令把 MP4 转成 GIF，宽度不超过默认档位', () => {
  const result = runCli([sample]);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(sampleGif));
  assert.match(result.stdout, /已生成 sample\.gif/);
  assert.match(result.stdout, /balanced 档位/);
  const size = readGifSize(sampleGif);
  assert.equal(size.width, 320, '320px 的源视频不应被放大到 480px');
  assert.equal(size.height, 240);
  const loopExtension = fs.readFileSync(sampleGif).indexOf(Buffer.from('NETSCAPE2.0'));
  assert.ok(loopExtension >= 0, '默认应写入无限循环标记');
  assert.equal(fs.readFileSync(sampleGif).readUInt16LE(loopExtension + 13), 0);
});

test('--loop -1 不写循环标记，-q 安静模式无输出', () => {
  const output = path.join(root, 'once.gif');
  const result = runCli([sample, '-o', output, '--loop', '-1', '-q']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
  readGifSize(output);
  assert.equal(
    fs.readFileSync(output).indexOf(Buffer.from('NETSCAPE2.0')),
    -1,
    '不循环的 GIF 不应包含 NETSCAPE 循环扩展',
  );
});

test('gif 子命令支持裁剪、缩放、倒放、变速、循环和颜色参数', () => {
  const output = path.join(root, 'clips', 'custom.gif');
  const result = runCli([
    'gif',
    sample,
    '-o',
    output,
    '-w',
    '160',
    '-f',
    '10',
    '-s',
    '0.5',
    '-d',
    '1',
    '--colors',
    '64',
    '--dither',
    'bayer',
    '--loop',
    '1',
    '--reverse',
    '--speed',
    '2',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(output));
  assert.match(result.stdout, /倒放/);
  assert.match(result.stdout, /片段 0:00–0:01/);
  const size = readGifSize(output);
  assert.equal(size.width, 160);
  assert.equal(size.height, 120);
  assert.ok(fs.statSync(output).size > 1000);
});

test('输出已存在时默认拒绝覆盖，--overwrite 后才覆盖', () => {
  const blocked = runCli([sample, '-w', '240']);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /输出文件已存在/);
  assert.equal(readGifSize(sampleGif).width, 320, '被拒绝时不应改动已有文件');

  const overwritten = runCli([sample, '-y', '-w', '240']);
  assert.equal(overwritten.status, 0, overwritten.stderr);
  assert.equal(readGifSize(sampleGif).width, 240);
});

test('compress 压缩视频并限制最大宽度', async () => {
  const output = path.join(root, 'small.mp4');
  const result = runCli([
    'compress',
    sample,
    '-o',
    output,
    '--crf',
    '32',
    '--max-width',
    '160',
    '--encoder-preset',
    'veryfast',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(output));
  assert.match(result.stdout, /已生成 small\.mp4/);

  const info = await probeMedia(output);
  assert.equal(info.video.width, 160);
  assert.equal(info.video.height, 120);
  assert.equal(info.video.codec, 'h264');
  assert.ok(info.audio, '应保留音轨');
});

test('trim 默认精确裁剪，--copy 走流复制', async () => {
  const accurate = path.join(root, 'cut.mp4');
  const result = runCli(['trim', sample, '-o', accurate, '-s', '0.5', '-d', '1']);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(accurate));
  assert.match(result.stdout, /精确裁剪/);
  const info = await probeMedia(accurate);
  assert.ok(info.duration >= 0.8 && info.duration <= 1.25, `裁剪后时长应约为 1 秒，实际 ${info.duration}`);
  assert.equal(info.video.width, 320);

  const fast = path.join(root, 'fast.mp4');
  const copyResult = runCli(['trim', sample, '-o', fast, '-s', '0.5', '-d', '1', '--copy']);
  assert.equal(copyResult.status, 0, copyResult.stderr);
  assert.ok(fs.existsSync(fast));
  assert.match(copyResult.stdout, /快速裁剪/);
  const copyInfo = await probeMedia(fast);
  assert.ok(copyInfo.duration > 0);
});

test('info 输出分辨率、编码、时长和音轨信息', () => {
  const result = runCli(['info', sample]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /时长\s+00:00:02\.0\d\d/);
  assert.match(result.stdout, /视频\s+h264 \([^)]+\) · 320x240 · 24 fps/);
  assert.match(result.stdout, /音频\s+aac \(LC\) · 44100 Hz · (stereo|mono)/);
});

test('帮助与版本命令正常返回', () => {
  const help = runCli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /用法/);
  assert.match(help.stdout, /vgif compress/);

  const gifHelp = runCli(['gif', '--help']);
  assert.equal(gifHelp.status, 0);
  assert.match(gifHelp.stdout, /--preset/);
  assert.match(gifHelp.stdout, /sierra2_4a/);

  const version = runCli(['--version']);
  assert.equal(version.status, 0);
  assert.match(version.stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test('错误输入给出中文提示并以退出码 1 结束', () => {
  const cases = [
    { args: ['nope.mp4'], pattern: /找不到输入文件/ },
    { args: [sample, '--nope'], pattern: /未知选项：--nope/ },
    { args: [sample, '--start', '5'], pattern: /超过了视频时长/ },
    { args: [sample, '--end', '1', '--duration', '1'], pattern: /不能同时使用/ },
    { args: [sample, '-o', sample], pattern: /不能和输入文件相同/ },
    { args: ['gif'], pattern: /缺少输入视频/ },
    { args: ['trim', sample], pattern: /至少需要 --start、--end、--duration 之一/ },
    { args: [sample, '--fps', '99'], pattern: /--fps 必须在 1 到 60 之间/ },
    { args: [sample, '--preset', 'ultra'], pattern: /未知的 GIF 档位/ },
  ];

  for (const { args, pattern } of cases) {
    const result = runCli(args);
    assert.equal(result.status, 1, `应以 1 退出：vgif ${args.join(' ')}`);
    assert.match(result.stderr, pattern);
  }
});
