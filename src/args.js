import { CliError } from './errors.js';

/**
 * 所有可用选项的定义。key 即解析后 options 对象的属性名。
 */
export const OPTION_DEFS = {
  output: {
    short: 'o',
    long: 'output',
    type: 'value',
    valueHint: '<文件>',
    desc: '输出路径；默认写到输入文件旁边（也可指定已存在的目录）',
  },
  preset: {
    short: 'p',
    long: 'preset',
    type: 'value',
    valueHint: '<档位>',
    desc: 'GIF 档位：small、balanced、high（默认 balanced）',
  },
  width: {
    short: 'w',
    long: 'width',
    type: 'value',
    valueHint: '<像素>',
    desc: '最大宽度，不会放大原视频（默认随档位：360 / 480 / 720）',
  },
  fps: {
    short: 'f',
    long: 'fps',
    type: 'value',
    valueHint: '<帧率>',
    desc: '帧率，1-60（默认随档位：10 / 15 / 20）',
  },
  colors: {
    long: 'colors',
    type: 'value',
    valueHint: '<数量>',
    desc: '调色板颜色数，2-256（默认随档位：128 / 256）',
  },
  dither: {
    long: 'dither',
    type: 'value',
    valueHint: '<算法>',
    desc: '抖动算法：sierra2_4a（默认）、bayer、none 等',
  },
  start: {
    short: 's',
    long: 'start',
    type: 'value',
    valueHint: '<时间>',
    desc: '开始时间，如 3、1.5、00:03、01:02:03.5',
  },
  end: {
    short: 'e',
    long: 'end',
    type: 'value',
    valueHint: '<时间>',
    desc: '结束时间（与 --duration 二选一）',
  },
  duration: {
    short: 'd',
    long: 'duration',
    type: 'value',
    valueHint: '<时间>',
    desc: '截取时长（与 --end 二选一）',
  },
  speed: {
    long: 'speed',
    type: 'value',
    valueHint: '<倍率>',
    desc: '播放速度，0.1-10（2 表示两倍速）',
  },
  reverse: {
    long: 'reverse',
    type: 'boolean',
    desc: '倒放',
  },
  loop: {
    long: 'loop',
    type: 'value',
    valueHint: '<次数>',
    desc: '循环次数：0 无限（默认）、-1 不循环、N 循环 N 次',
  },
  overwrite: {
    short: 'y',
    long: 'overwrite',
    type: 'boolean',
    desc: '覆盖已存在的输出文件',
  },
  quiet: {
    short: 'q',
    long: 'quiet',
    type: 'boolean',
    desc: '安静模式，不打印进度和结果',
  },
  crf: {
    long: 'crf',
    type: 'value',
    valueHint: '<质量>',
    desc: 'H.264 质量 0-51，越大文件越小（compress 默认 28，trim 默认 20）',
  },
  encoderPreset: {
    long: 'encoder-preset',
    type: 'value',
    valueHint: '<档位>',
    desc: 'x264 编码档位：ultrafast…veryslow（默认 medium）',
  },
  maxWidth: {
    long: 'max-width',
    type: 'value',
    valueHint: '<像素>',
    desc: '最大宽度，不会放大原视频（默认保持原分辨率）',
  },
  copy: {
    long: 'copy',
    type: 'boolean',
    desc: '快速裁剪：不重编码，按关键帧对齐，速度极快',
  },
};

const GLOBAL_DEFS = {
  help: { short: 'h', long: 'help', type: 'boolean' },
  version: { short: 'V', long: 'version', type: 'boolean' },
};

/**
 * 解析 argv。allowedKeys 为该子命令允许的选项 key 列表。
 * 支持 --long value、--long=value、-s value；-- 之后全部视为位置参数。
 */
export function parseArgs(argv, allowedKeys) {
  const defs = new Map();
  for (const key of [...allowedKeys, ...Object.keys(GLOBAL_DEFS)]) {
    const def = OPTION_DEFS[key] ?? GLOBAL_DEFS[key];
    defs.set(key, { ...def, key });
  }

  const byLong = new Map();
  const byShort = new Map();
  for (const def of defs.values()) {
    byLong.set(def.long, def);
    if (def.short) byShort.set(def.short, def);
  }

  const options = {};
  const positionals = [];
  let onlyPositionals = false;

  const takeValue = (def, inlineValue, index) => {
    if (def.type === 'boolean') {
      if (inlineValue !== undefined) {
        throw new CliError(`选项 --${def.long} 不接受值。`);
      }
      options[def.key] = true;
      return index;
    }
    if (inlineValue !== undefined) {
      if (inlineValue === '') {
        throw new CliError(`选项 --${def.long} 需要一个值。`);
      }
      options[def.key] = inlineValue;
      return index;
    }
    const next = argv[index + 1];
    if (next === undefined) {
      throw new CliError(`选项 --${def.long} 需要一个值。`);
    }
    options[def.key] = next;
    return index + 1;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    if (onlyPositionals) {
      positionals.push(token);
      continue;
    }
    if (token === '--') {
      onlyPositionals = true;
      continue;
    }

    if (token.startsWith('--') && token.length > 2) {
      const eq = token.indexOf('=');
      const name = eq === -1 ? token.slice(2) : token.slice(2, eq);
      const inlineValue = eq === -1 ? undefined : token.slice(eq + 1);
      const def = byLong.get(name);
      if (!def) {
        throw new CliError(`未知选项：--${name}。运行 vgif --help 查看可用选项。`);
      }
      i = takeValue(def, inlineValue, i);
      continue;
    }

    if (token.startsWith('-') && token !== '-' && !token.startsWith('--')) {
      const name = token.slice(1);
      const def = byShort.get(name);
      if (!def) {
        throw new CliError(`未知选项：-${name}。运行 vgif --help 查看可用选项。`);
      }
      i = takeValue(def, undefined, i);
      continue;
    }

    positionals.push(token);
  }

  return { options, positionals };
}
