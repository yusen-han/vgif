import fs from 'node:fs';
import path from 'node:path';
import { CliError } from './errors.js';

/**
 * 解析时间参数：纯秒数（3、1.5）或时钟格式（00:03、1:02:03.5）。
 * 返回秒数；非法输入抛出 CliError。
 */
export function parseTime(value, label = '时间') {
  const text = String(value ?? '').trim();
  if (text === '') {
    throw new CliError(`${label} 不能为空。支持 3、1.5、00:03、01:02:03.5 这类写法。`);
  }

  let seconds;
  let match = text.match(/^(\d+(?:\.\d+)?)$/);
  if (match) {
    seconds = Number(match[1]);
  } else if ((match = text.match(/^(\d+):([0-5]?\d(?:\.\d+)?)$/))) {
    seconds = Number(match[1]) * 60 + Number(match[2]);
  } else if ((match = text.match(/^(\d+):([0-5]?\d):([0-5]?\d(?:\.\d+)?)$/))) {
    seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  } else {
    throw new CliError(
      `无法解析 ${label}：${value}。支持 3、1.5、00:03、01:02:03.5 这类写法。`,
    );
  }

  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new CliError(`${label} 必须是非负数：${value}`);
  }
  return seconds;
}

/**
 * 读取数值选项并校验范围。未提供时返回 defaultValue。
 */
export function parseNumericOption(value, label, options = {}) {
  const {
    min = -Infinity,
    max = Infinity,
    integer = false,
    defaultValue,
  } = options;

  if (value === undefined) return defaultValue;
  const text = String(value).trim();
  if (!/^[-+]?(\d+(\.\d+)?|\.\d+)$/.test(text)) {
    throw new CliError(`${label} 需要一个数字，收到：${value}`);
  }
  const number = Number(text);
  if (!Number.isFinite(number)) {
    throw new CliError(`${label} 不是一个有效数字：${value}`);
  }
  if (integer && !Number.isInteger(number)) {
    throw new CliError(`${label} 必须是整数，收到：${value}`);
  }
  if (number < min || number > max) {
    const range = Number.isFinite(max) ? `${min} 到 ${max}` : `不小于 ${min}`;
    throw new CliError(`${label} 必须在 ${range} 之间，收到：${value}`);
  }
  return number;
}

/** 00:00:03.500 形式，用于信息展示。 */
export function formatDuration(seconds) {
  const totalMs = Math.max(0, Math.round(Number(seconds) * 1000));
  const ms = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

/** 0:03 / 1:02:03 形式，用于简短片段描述。 */
export function formatClock(seconds) {
  const totalSeconds = Math.max(0, Math.floor(Number(seconds) + 1e-6));
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return '未知大小';
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  const digits = size >= 100 ? 0 : size >= 10 ? 1 : 2;
  return `${size.toFixed(digits)} ${units[index]}`;
}

/** 去掉多余的小数零，如 15.0 -> 15、0.50 -> 0.5。 */
export function trimNumber(value) {
  return Number(Number(value).toFixed(4)).toString();
}

/** 用于传给 ffmpeg 的秒数，避免 0.1 + 0.2 这类浮点尾巴。 */
export function secondsArg(value) {
  return String(Math.round(Number(value) * 1e6) / 1e6);
}

/**
 * 计算输出路径。output 为空时使用“同目录 + 原名 + suffix + ext”；
 * output 以斜杠结尾或指向已存在目录时，在该目录内生成默认文件名。
 */
export function resolveOutputPaths(input, output, { suffix = '', ext = '' } = {}) {
  const inputAbs = path.resolve(input);
  const parsed = path.parse(inputAbs);
  const defaultName = `${parsed.name}${suffix}${ext}`;

  if (output === undefined || output === null || output === '') {
    return { outputPath: path.join(parsed.dir, defaultName), defaultName };
  }

  const raw = String(output);
  const resolved = path.resolve(raw);
  let isDirectory = /[\\/]$/.test(raw);
  if (!isDirectory) {
    try {
      isDirectory = fs.statSync(resolved).isDirectory();
    } catch {
      isDirectory = false;
    }
  }

  return {
    outputPath: isDirectory ? path.join(resolved, defaultName) : resolved,
    defaultName,
  };
}
