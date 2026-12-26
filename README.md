# vgif

一个以 **MP4 转 GIF** 为核心的视频处理命令行工具：一条命令出图，同时附带压缩、裁剪和查看媒体信息。内置 ffmpeg，不需要单独配置环境变量；全中文提示，适合直接在终端里随手使用。

```bash
vgif demo.mp4
# → demo.gif
```

## 特性

- **零配置**：`vgif demo.mp4` 直接在旁边生成 `demo.gif`，自动创建输出目录。
- **画质更好**：GIF 使用两遍调色板（先分析全片颜色，再编码），比 ffmpeg 默认单遍转换更干净。
- **常用参数齐全**：三档预设、裁剪时段、变速、倒放、循环次数、颜色数、抖动算法、最大宽度。
- **不放大原视频**：`--width 480` 表示“最大 480px”，小视频不会被拉糊。
- **安全默认**：输出文件已存在时默认拒绝覆盖，需显式加 `-y / --overwrite`；输出路径与输入相同时直接报错。
- **不止 GIF**：`compress` 压缩 MP4、`trim` 裁剪片段、`info` 查看时长/分辨率/编码/音轨。
- **适合脚本**：`-q` 安静模式、明确的退出码（0 成功，1 失败）、支持 `--选项=值` 写法。

## 环境要求

- Node.js 18 或更高版本。
- ffmpeg 已通过 `ffmpeg-static` 作为可选依赖随 `npm install` 安装；也可以使用系统 ffmpeg（见[常见问题](#常见问题)）。

## 安装

在项目目录中执行：

```bash
npm install
npm link          # 可选：注册全局命令 vgif
vgif --help
```

不执行 `npm link` 也能用，把下面的 `vgif` 换成 `node bin/vgif.js` 即可：

```bash
node bin/vgif.js demo.mp4
```

> `npm link` 只是在本机创建一个指向当前项目的命令入口，不会上传或发布任何东西。取消可用 `npm unlink -g vgif-cli`。

## 先看一眼效果

仓库自带一段 4 秒的示例视频 `examples/demo.mp4`，可以直接体验：

```bash
vgif examples/demo.mp4 -w 480 -f 12 -d 3 --dither bayer
```

生成结果就是 `examples/demo.gif`（已随项目附带，可直接打开查看）。

## 快速开始

```bash
# 1. 最常用：MP4 → GIF
vgif demo.mp4

# 2. 只要前 5 秒，宽度 640，15 帧
vgif demo.mp4 -w 640 -f 15 -d 5

# 3. 截取 3s–8s，倒放，高质量档位，输出到子目录
vgif gif demo.mp4 -p high -s 00:03 -e 00:08 --reverse -o clips/demo.gif

# 4. 两倍速、只播放一次
vgif gif demo.mp4 --speed 2 --loop -1

# 5. 压缩大视频
vgif compress big.mp4 --crf 28 --max-width 1280

# 6. 裁剪片段（默认精确重编码）
vgif trim demo.mp4 -s 5 -d 3

# 7. 快速裁剪（不重编码，按关键帧对齐）
vgif trim long.mp4 -s 1:30 -d 20 --copy

# 8. 查看视频信息
vgif info demo.mp4
```

GIF 转换成功后的输出类似：

```text
vgif · demo.mp4 → demo.gif
  balanced 档位 · 宽 ≤ 480px · 15 fps · 256 色 · sierra2_4a
  正在分析画面并生成调色板…
✓ 已生成 demo.gif
  1.82 MB · 用时 1.4s
```

## GIF 档位

| 档位 | 最大宽度 | 帧率 | 颜色数 | 抖动算法 | 适用场景 |
| --- | --- | --- | --- | --- | --- |
| `small` | 360px | 10 fps | 128 | `bayer` | 聊天表情、追求小体积 |
| `balanced`（默认） | 480px | 15 fps | 256 | `sierra2_4a` | 日常分享，画质与体积平衡 |
| `high` | 720px | 20 fps | 256 | `sierra2_4a` | 演示、教程、需要更清晰 |

显式传入的 `--width`、`--fps`、`--colors`、`--dither` 会覆盖档位默认值。

## 命令说明

### `vgif gif <输入视频> [选项]` / `vgif <输入视频> [选项]`

省略子命令时默认执行 GIF 转换。默认输出到输入文件同目录，文件名相同、扩展名为 `.gif`。

| 选项 | 说明 |
| --- | --- |
| `-o, --output <文件>` | 输出路径。可以是文件，也可以是已存在的目录或以 `/` 结尾的新目录（自动使用默认文件名） |
| `-p, --preset <档位>` | `small`、`balanced`、`high`，默认 `balanced` |
| `-w, --width <像素>` | 最大宽度，16–4096；只缩小不放大 |
| `-f, --fps <帧率>` | 帧率，1–60，支持小数 |
| `--colors <数量>` | 调色板颜色数，2–256 |
| `--dither <算法>` | `sierra2_4a`（默认）、`bayer`、`none`、`floyd_steinberg`、`heckbert`、`burkes`、`atkinson`、`sierra2` |
| `-s, --start <时间>` | 开始时间，默认 0 |
| `-e, --end <时间>` | 结束时间，与 `--duration` 二选一 |
| `-d, --duration <时间>` | 截取时长，与 `--end` 二选一；超出视频结尾会自动截到结尾 |
| `--speed <倍率>` | 播放速度，0.1–10；`2` 表示两倍速，`0.5` 表示慢放 |
| `--reverse` | 倒放 |
| `--loop <次数>` | `0` 无限循环（默认）、`-1` 不循环、`N` 循环 N 次 |
| `-y, --overwrite` | 覆盖已存在的输出文件 |
| `-q, --quiet` | 安静模式，不打印进度和结果 |

时间参数支持：纯秒数（`3`、`1.5`）、`MM:SS`（`00:03`）、`HH:MM:SS`（`01:02:03.5`）。

> 提示：GIF 体积对宽度和帧率最敏感。文件太大时优先降 `-w` 和 `-f`，其次用 `-p small` 或缩短片段。

### `vgif compress <输入视频> [选项]`

把视频压缩为 H.264 + AAC 的 MP4，默认输出 `<原名>.compressed.mp4`。不传 `--max-width` 时保持原分辨率。

| 选项 | 说明 |
| --- | --- |
| `-o, --output <文件>` | 输出路径 |
| `--crf <质量>` | 0–51，越大文件越小、画质越低，默认 `28`；`23` 更接近原画质，`30+` 适合极限压缩 |
| `--encoder-preset <档位>` | `ultrafast`、`superfast`、`veryfast`、`faster`、`fast`、`medium`（默认）、`slow`、`slower`、`veryslow` |
| `--max-width <像素>` | 最大宽度，只缩小不放大 |
| `-y, --overwrite` | 覆盖已存在的输出文件 |
| `-q, --quiet` | 安静模式 |

```bash
vgif compress big.mp4                          # CRF 28，保持原分辨率
vgif compress big.mp4 --crf 26 --max-width 1280
vgif compress big.mp4 --crf 30 --encoder-preset slow -o small.mp4
```

### `vgif trim <输入视频> [选项]`

裁剪一段视频，默认输出 `<原名>.trimmed.mp4`。至少需要 `--start`、`--end`、`--duration` 之一。

| 选项 | 说明 |
| --- | --- |
| `-o, --output <文件>` | 输出路径 |
| `-s, --start <时间>` | 开始时间 |
| `-e, --end <时间>` | 结束时间，与 `--duration` 二选一 |
| `-d, --duration <时间>` | 时长，与 `--end` 二选一 |
| `--copy` | 不重编码，按关键帧对齐，速度极快；起点可能略早于指定时间 |
| `--crf <质量>` | 重新编码时的质量，0–51，默认 `20`；不能与 `--copy` 同用 |
| `--encoder-preset <档位>` | x264 编码档位，默认 `medium`；不能与 `--copy` 同用 |
| `-y, --overwrite` | 覆盖已存在的输出文件 |
| `-q, --quiet` | 安静模式 |

```bash
vgif trim demo.mp4 -s 5 -d 3                 # 精确裁剪 5s 起 3 秒
vgif trim demo.mp4 -s 00:10 -e 00:25         # 精确裁剪 10s–25s
vgif trim long.mp4 -s 1:30 -d 20 --copy      # 快速裁剪，不重编码
```

### `vgif info <输入视频>`

查看文件大小、容器、时长、总码率、视频编码/分辨率/帧率/码率、音频编码/采样率/声道/码率。

```text
文件   C:\videos\demo.mp4
大小   4.82 MB
容器   mov,mp4,m4a,3gp,3g2,mj2
时长   00:00:08.000
总码率 5053 kb/s
视频   h264 (High) · 1920x1080 · 30 fps
音频   aac (LC) · 44100 Hz · stereo · 128 kb/s
```

### 全局选项

| 选项 | 说明 |
| --- | --- |
| `-h, --help` | 显示总帮助；`vgif <命令> --help` 或 `vgif help <命令>` 查看子命令帮助 |
| `-V, --version` | 显示版本号 |

## 输入格式与边界行为

- 输入不限于 MP4：MOV、MKV、WebM 等 ffmpeg 能解码的格式都可以作为输入。
- GIF 输出不含音频（GIF 格式本身不支持音频）。
- 输出目录不存在会自动创建。
- 默认不覆盖已有文件；`-o` 指向输入文件本身会直接报错，避免误删源文件。
- 开始时间大于等于视频时长会报错；结束时间或时长超出视频结尾会自动截到结尾。
- GIF 转换的临时调色板文件放在系统临时目录，结束后自动清理。

## 退出码与脚本用法

- `0`：成功（包括 `--help`、`--version`）。
- `1`：参数错误、文件不存在、ffmpeg 处理失败等。

```bash
# 安静模式，只关心结果文件
vgif demo.mp4 -q -y -w 480 -f 12

# 失败时停止后续命令
vgif demo.mp4 -q && echo "转换成功"
```

## 工作原理

GIF 转换分两遍：

1. **调色板分析**：用 `palettegen=stats_mode=diff` 扫描截取范围内的画面，生成最多 `--colors` 种颜色的专属调色板（临时 PNG）。
2. **编码**：用 `paletteuse` 按该调色板逐帧量化并抖动，写入 GIF。缩放使用 lanczos，宽度表达式为 `min(指定宽度, 原宽)`，因此不会放大。

压缩使用 `libx264 -pix_fmt yuv420p -movflags +faststart`，音频转 AAC 128k；裁剪默认重编码以保证切点精确，`--copy` 则直接流复制。

## 常见问题

**`npm install` 下载 ffmpeg 很慢或失败？**

`ffmpeg-static` 是可选依赖，下载失败不会让整个安装失败，此时工具会回退到系统 PATH 中的 `ffmpeg`。也可以主动跳过下载并使用自己的 ffmpeg：

```bash
npm install --omit=optional
# Git Bash / macOS / Linux
VGIF_FFMPEG=/path/to/ffmpeg vgif demo.mp4
# PowerShell
$env:VGIF_FFMPEG = "C:\ffmpeg\bin\ffmpeg.exe"; vgif demo.mp4
```

若 `npm install` 中断后留下不完整的 `ffmpeg.exe`，删除 `node_modules` 后重新安装即可。

**提示“找不到 ffmpeg”？**

说明内置二进制没有安装成功，且 PATH 中也没有 ffmpeg。重新执行 `npm install`，或按上一条设置 `VGIF_FFMPEG`。

**PowerShell 提示“无法将 vgif 识别为 cmdlet、函数、脚本文件或可运行程序的名称”？**

说明全局命令入口所在目录不在当前 PowerShell 的 `PATH` 中。标准 Node.js 的全局目录是 `%APPDATA%\npm`（默认已在用户 PATH 里），把入口注册到那里即可：

```powershell
$env:npm_config_prefix = "$env:APPDATA\npm"
npm link
```

按上面方式注册后，`vgif.cmd` / `vgif.ps1` 会位于 `%APPDATA%\npm`。如果旧 PowerShell 窗口仍找不到命令，重开一个窗口再试。

**GIF 太大？**

依次尝试：降低 `-w`（如 320）、降低 `-f`（如 10）、用 `-p small`、缩短片段（`-s` / `-d`）、加 `--dither bayer`、减少 `--colors`。

**`--copy` 裁剪出来的起点不准确？**

流复制只能从关键帧开始，这是正常现象。需要精确切点时去掉 `--copy`（默认会重新编码）。

**在脚本里输出路径不好处理？**

加 `-q`，然后用 `-o` 明确指定输出路径；工具会创建缺失的父目录。

## 开发与测试

```bash
npm test              # 单元测试 + 端到端测试
npm run test:unit     # 只跑纯函数测试
npm run test:e2e      # 生成一段 2 秒测试视频，跑真实转换
```

端到端测试会在系统临时目录生成 320x240、24fps、2 秒的测试 MP4（带音轨），依次验证 GIF、裁剪/倒放/变速、覆盖保护、压缩、裁剪、信息查询、帮助与错误提示，结束后自动清理。

## 项目结构

```text
bin/vgif.js        命令行入口
src/cli.js         参数分发、各子命令、进度与输出
src/args.js        选项定义与解析
src/ffmpeg.js      ffmpeg 查找、媒体探测、参数构建、执行
src/utils.js       时间/数字/大小解析与输出路径
src/errors.js      CliError
test/unit.test.js  纯函数单元测试
test/e2e.test.js   真实视频端到端测试
examples/demo.mp4  示例视频
examples/demo.gif  vgif 生成的示例 GIF
```
