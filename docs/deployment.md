# 安装、升级和回滚

在 [GitHub Releases](https://github.com/xiangan666/image-workbench-plus/releases) 下载同一版本的 `.toolpkg` 和 `.toolpkg.sha256`。GitHub 自动生成的 `Source code` 压缩包不是安装包。校验后，在支持 ToolPkg API 2.0.1 的 Operit2 使用包管理导入 `.toolpkg`。清单包 ID 为 `com.xiangan.image_workbench_plus`。启用容器与 `image_workbench_plus` 子包，工具箱和侧栏应出现「图像工坊」。

在下载目录执行 `sha256sum -c image-workbench-plus-<版本>.toolpkg.sha256`（将 `<版本>` 替换为所下载的版本）；PowerShell 可用 `Get-FileHash -Algorithm SHA256` 计算 `.toolpkg` 摘要，再与随包文件比较。从源码构建的安装包位于 `artifacts/`，在项目目录运行 `npm run verify` 核对内容和摘要。

安装后可调用 `get_settings` 和 `preview_request` 核对默认模型、默认尺寸及解析后的请求地址；配置上游服务后从创作页获取模型。图像工坊不依赖原工作台，凭据在图像工坊的设置页独立填写。升级保留原有的图像工坊专用凭据、默认模型、预设和图库。由 0.1.x 升级时，只用过自动沿用的连接需重新填写，旧版模型目录需重新获取。从 0.2.x 升级无需重新填写；既有设置没有尺寸字段时视为未设置，不修改原文件。需要时在创作页为当前模型保存尺寸。回退到 0.2.x 后不识别默认尺寸，在旧版重存设置可能丢弃这项新偏好。

同 ID 的普通本地包升级使用原位导入，保留宿主配置。升级前保留上一版归档，并将重要作品导出到自己选择的目录。遇到问题先停用新扩展（保留数据），再根据宿主支持导入旧版本。删除插件可能删除插件私有配置和输出；不要用删除重装作为默认回滚办法。回退到 0.1.x 会恢复沿用旧工作台配置的行为。若必须保持隔离，遇到问题先停用图像工坊，不回退到 0.1.x。

首次 GitHub 正式版为 `0.3.1`。从 `0.3.0` 升级不需要重新填入连接或迁移数据。早期本地交付不在 GitHub Releases 提供下载；GitHub 发布与 Operit 插件市场登记相互独立，本项目未登记到市场。安装位置由 Operit 决定。

## 维护者发版

1. 同步三处版本字段，更新 [CHANGELOG](../CHANGELOG.md)，按 [贡献流程](../CONTRIBUTING.md) 验证并构建。在与 `main` 待发布提交一致的源码上生成 `.toolpkg` 和 `.toolpkg.sha256`。
2. 等同一提交的 `Verify` 两个检查通过，推送指向该提交的 `v<版本>` 标签。使用已存在的标签创建草稿 Release 并上传两个资产。
3. 比对草稿资产的 SHA-256，再把草稿设为正式、最新版。用不带登录态的下载核对资产及摘要。已发布的标签和资产不覆盖；发行问题用后续版本修正。
