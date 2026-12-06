# Orahako Plugins

这是我个人维护的 [酸橙盒（Orahako）](https://github.com/Youwenqwq/orahako) 插件合集仓库。

说明一下定位：这个仓库**不是“官方插件仓”**，我和社区里其他插件作者处于完全平级的位置——这里的每一个插件都只使用 npm 上公开的 `@orahako/sdk`、`@orahako/ui-primitives`、`@orahako/academic-sdk` 与 `@orahako/cli` 打包构建，不依赖宿主私有接口，也没有任何特殊权限。

## 仓库结构

- [`plugins/`](plugins/)：目前在维护的插件源码与测试（具体有哪些直接看目录即可）。
- [`archived/`](archived/)：暂停维护的历史源码，不参与构建与发布。

如果你是想安装使用这些插件，直接在 Orahako 应用内的插件市场安装即可；发布索引与不可变 ZIP 归档统一由社区市场仓库 [`orahako-community/plugin-registry`](https://github.com/orahako-community/plugin-registry) 管理，本仓库只放源码。

## 给想写插件的开发者

这里的实现都可以直接拿来做 API v1 的实战参考。如果你在写插件时发现宿主公开的 SDK、Slot 或原生能力不够用，**不要通过探测宿主私有存储/全局变量、未声明原生插件或修改宿主自有 DOM 来硬凑 workaround**——欢迎直接到主仓库[提能力扩展 Issue](https://github.com/Youwenqwq/orahako/issues/new?template=plugin-capability-request.yml)，说明你的场景和期望契约，我会尽量直接在宿主本体把能力补上。

完整的 SDK 契约与打包规范见主仓库的 [SDK 指南](https://github.com/Youwenqwq/orahako/blob/main/packages/core/sdk/README.md)。

## 本地开发与构建

需要 Node.js 24+ 与 pnpm 12：

```sh
pnpm install
pnpm test
pnpm build                          # 打包 plugins/ 下全部插件到 artifacts/
pnpm build:plugin -- orahako.skbird # 仅打包单个插件
```

插件发布通过打 `<plugin-id>@<version>` tag 触发 CI 自动向 `orahako-community/plugin-registry` 提交收录 PR；具体开发约束与发版规范见 [AGENTS.md](AGENTS.md)。
