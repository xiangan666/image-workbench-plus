# 本地开发与贡献

在项目目录用 Node.js 20+、npm 和 Python 3.10+ 执行 `npm ci --ignore-scripts --no-bin-links`。改动服务商、存储或界面时运行 `npm run check && npm test && npm run build && npm run verify`。不要改写 `types/v201/` 上游声明来掩盖类型错误。请求示例、测试和报告不得使用真实 Key 或带签名的媒体地址。

行为变更补测试和文档，按语义化版本同步 `manifest.json`、`package.json`、`package-lock.json`，注明用户影响。提交建议使用 Conventional Commits。源码评审检查证书有效性、同源路由、无意重发生成任务和本地媒体隐私。

在 [Issues](https://github.com/xiangan666/image-workbench-plus/issues) 报告可公开的问题；敏感问题按 [SECURITY.md](SECURITY.md) 私下提交。提交 PR 前先与维护者确认范围和对原创代码的贡献许可。PR 指向 `main`，写明影响、测试、升级和回滚要求，待维护者审阅与 Actions 的 `Verify` 工作流通过。该工作流覆盖 Node.js 20 / Python 3.10 和 Node.js 24 / Python 3.14，运行锁定安装、测试、构建及归档校验。
