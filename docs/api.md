# 聊天工具参考

包名：`image_workbench_plus`。包及子包启用后可在会话工具里选择。所有请求使用图像工坊自己保存的连接；缺少所选服务商的 API Key 时，不会向上游发送请求。

| 工具 | 输入 | 输出和作用 |
| --- | --- | --- |
| `get_settings` | `{}` | 默认图片/视频模型、当前图片模型的 `default_size`（未设为 `null`）及各服务商的配置状态；`mode` 为 `local`（在图像工坊配置）或 `unset`（未配置），不返回密钥 |
| `fetch_models` | `provider?` | 从所选配置的上游读取模型目录，返回 `models[]`、`fetchedAt`、`partial`，并保存缓存 |
| `set_default` | `provider`, `model`, `kind?` | 保存用于后续工作台和聊天调用的默认值；只在用户要求更改时调用 |
| `set_default_size` | `provider`, `model`, `size` | 按服务商和准确大小写的模型 ID 保存默认像素尺寸；`size: "auto"` 清除。只在用户明确要求时调用，不改变默认模型 |
| `preview_request` | `prompt`, `kind?`, `provider?`, `model?`, `size?`, `aspect_ratio?` | 离线解析模型、图片 `size`、显式 `aspect_ratio` 和请求地址。`size: null` 表示未指定具体像素尺寸，沿用适配器原有行为；无目录时 `catalog_endpoint` 为 `null`。不检查上游权限或尺寸支持 |
| `generate_image` | `prompt`, `provider?`, `model?`, 服务商支持的图片参数 | 生成并保存图片，返回 `data.assets`、`data.markdown`、模型等信息 |
| `generate_video` | `prompt`, `model?`, xAI 视频参数 | 保存生成的视频并归档，返回文件和引用 |

服务商 ID：`openai`、`qwen`、`zhipu`、`xai`、`minimax`、`nanobanana`。工具 `generate_image` 只传 `prompt` 即可使用保存的默认组合：

```json
{"prompt":"海岸上骑着单车的鹈鹕，暖色绘本插画"}
```

`size` 使用 `宽x高`。例如 `{"provider":"openai","model":"gpt-image-1","size":"1536x1024"}` 可用于 `set_default_size`。生成时具体像素尺寸和服务商支持的 `aspect_ratio` 二选一；显式设置覆盖已存默认尺寸。`generate_image` 的 `size: "auto"` 只跳过这一次的保存值（不传 `size` 给上游，或保留固定的厂商适配器基线），它与 `set_default_size` 的 `auto` 不同。只支持比例或分辨率的模型不保存默认像素尺寸。对于支持批量的方式，`count` 取 1–4（通义千问）或 1–9（MiniMax）。视频时长 1–15 秒、分辨率 480p / 720p；编辑参考视频时不同时指定比例、时长或参考图片。具体参数与服务商映射以工具元数据、工坊页面及网关能力为准。`reference_images` 接受 MiniMax 和 Nano Banana 的参考 URL/VFS 数组；含本地文件时须明确设置 `allow_reference_upload: true`，表示用户已确认使用 Beeimg。

正常返回 `{success:true,message,data}`；生成或拉取目录失败返回 `{success:false,message,issue}`，可能带一个失败条目和请求 ID。目录查询失败时，`issue.request` 可包含请求方法及脱敏后的地址（不含认证头）。平台参数错误可能在执行前由宿主直接报告。不得把猜测的展示名称当成 API ID；也不要在收到超时后自动再次生成。
