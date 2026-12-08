# 图像工坊 / Image Workbench Plus

Operit2 的独立生图扩展。适合用同一模型反复做图，也适合在兼容网关上查找准确的 API 模型 ID。用「创作 / 图库 / 设置」分开提交任务、管理作品和维护连接。默认模型和每个模型的默认像素尺寸由图像工坊界面和聊天工具共享，跨页面、跨会话保存。

## 开始使用

1. 从 [GitHub 最新正式版](https://github.com/xiangan666/image-workbench-plus/releases/latest) 下载 `.toolpkg` 与同名 `.toolpkg.sha256`。校验后，在支持 ToolPkg API 2.0.1 的 Operit2 包管理中导入 `.toolpkg`，启用 `com.xiangan.image_workbench_plus` 和子包 `image_workbench_plus`。在工具箱或侧栏打开「图像工坊」。
2. 在「设置 → 上游连接」填写当前服务商的 API Key。使用 OpenAI 兼容网关时，输入域名、`/v1` 基址或常见的完整接口地址即可，设置页会预览补齐后的目录和生图地址。图像工坊只用本插件保存的连接；已保存的密钥默认明文回填，也可点「隐藏密钥」。保存后再测试连接，测试只查目录，不提交生成任务。
3. 到「创作 → 模型与服务商」，点 **获取上游模型**。搜索或切换「全部模型」，点选 API ID，再点「设为默认」。只有配置同源目录的服务商才能拉取列表；也可直接填 API ID。网关报告的目录不保证当前令牌有生图路由。
4. 如需固定尺寸，在「创作 → 参数与生成」点选快捷尺寸或填「自定义像素尺寸」，再点「保存为该模型默认尺寸」。换模型会显示其自己的默认值。「仅本次自动」跳过保存值；「清除默认尺寸」移除当前模型的偏好。
5. 输入提示词，点「生成图片」。例如：`一只鹈鹕骑着薄荷绿单车，沿海岸公路迎着晨光，暖色绘本插画`。也可在聊天里只说「用图像工坊生成……」，工具只需 `prompt`，会使用保存的模型及其尺寸。临时指定具体尺寸不改写偏好。

## 功能

- OpenAI 兼容、通义千问、智谱、xAI、MiniMax 与 Nano Banana/Grsai；不同服务商显示对应参数。xAI 额外支持生成或编辑视频。
- 从上游获取模型、按 ID 搜索、筛选可能支持生图或视频的模型、保存账号的工作默认值。目录不可用时保留缓存与手填入口。
- 风格提示词、可更新的命名预设、常用尺寸与高级参数；支持的服务可选择参考图。MiniMax / Nano Banana 的本地参考图需确认上传到 Beeimg，且需要对应密钥。
- 持久化图库、搜索、收藏、图像预览、结果引用、导出和文件分享。失败记录显示可操作的诊断，手动重试不会覆盖原记录。
- 昼夜配色随宿主切换。密钥不出现在聊天工具响应、图库、预设或项目文件中。

## 开发和验证

目标接口为 Operit2 ToolPkg `2.0.1`。本地开发使用 Node.js 20+、npm 和 Python 3.10+；使用项目内随附的 [Operit2 类型声明](types/v201/NOTICE.md)，不需要系统级 TypeScript。GitHub Actions 对 `main` 和 PR 运行下列检查。

```sh
npm ci --ignore-scripts --no-bin-links
npm run check
npm test
npm run build
npm run verify
```

Android 共享存储可使用 Operit 的 Linux / PRoot 终端执行上述命令。SHA-256 文件与 `.toolpkg` 位于同一 `artifacts/` 目录。应用需要可访问配置好的上游服务；其他宿主与厂商的兼容性以实际验证为准。

## 文档

- [变更日志](CHANGELOG.md) · [贡献说明](CONTRIBUTING.md) · [行为准则](CODE_OF_CONDUCT.md) · [许可状态](LICENSE) · [安全与隐私](SECURITY.md)
- [架构](docs/architecture.md) · [工具接口](docs/api.md) · [安装和回滚](docs/deployment.md) · [排障](docs/troubleshooting.md) · [架构决策](docs/adr/README.md)
