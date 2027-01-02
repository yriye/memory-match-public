# 二十四节气配对音采样来源与许可

本目录 4 个 WAV 均为 BigSoundBank（https://bigsoundbank.com）发布的 **CC0 1.0 公有领域**录音，
可自由用于商业/非商业项目，无需署名；此处保留来源、作者与处理记录备查。下载日期：2026-12-23。

| 文件 | 季节 | 源录音 | 作者 | 来源页 | 许可 |
|------|------|--------|------|--------|------|
| `spring.wav` | 春（鸟鸣） | Robin #1（#1667） | Joseph SARDIN | https://bigsoundbank.com/robin-1-s1667.html | CC0 1.0 |
| `summer.wav` | 夏（蝉鸣） | Cicada 2, short（#2398） | Joseph SARDIN | https://bigsoundbank.com/cicada-2-short-s2398.html | CC0 1.0 |
| `autumn.wav` | 秋（草木沙沙） | Miscanthus sinensis #1（#1811） | Joseph SARDIN | https://bigsoundbank.com/miscanthus-sinensis-1-s1811.html | CC0 1.0 |
| `winter.wav` | 冬（踩雪） | Footstep in the Snow #1（#0208） | gamin | https://bigsoundbank.com/on-snow-s0208.html | CC0 1.0 |

许可全文：https://creativecommons.org/publicdomain/zero/1.0/

## 处理记录

均为 `ffmpeg` 裁切 + `afade` 首尾淡入淡出（入 12ms / 出 170ms）+ `loudnorm=I=-16:TP=-2:LRA=11`
+ 输出 `32kHz / 单声道 / 16-bit PCM WAV`（`-fflags +bitexact -flags:a +bitexact -map_metadata -1`）：

| 文件 | 源起止 | 时长 |
|------|--------|------|
| `spring.wav` | 0.18s 起 0.85s | 0.85s |
| `summer.wav` | 1.00s 起 0.80s | 0.80s |
| `autumn.wav` | 0.25s 起 0.85s | 0.85s |
| `winter.wav` | 0.55s 起 0.75s | 0.75s |
