# DSH Linux 离线部署

本包包含 DSH Web、Gateway、运维插件、Node.js 和运行依赖。目标机不需要安装 pnpm 或编译源码。当前支持与构建机器一致的 Linux CPU 架构和兼容的 glibc；外部模型、运维平台、Nacos 和 RAG 服务不在包内。

## 安装

1. 使用 `sha256sum -c dsh-<版本>-linux-x64.tar.gz.sha256` 校验交付文件，解压到独立目录。
2. 执行 `./install.sh /opt/dsh /etc/dsh /var/lib/dsh`。安装器先校验文件，不覆盖已有版本、配置或数据，不自动注册服务。
3. 在启动环境中设置下表参数；按交付配置检查 `config/` 下的三个 patch 文件。不要把真实凭据写回源码仓库或交付包。
4. 使用 `DSH_CONFIG_DIR=/etc/dsh DSH_HOME=/var/lib/dsh /opt/dsh/releases/<版本>/bin/dsh` 启动。默认 Web 监听 127.0.0.1:3080，Gateway 监听 127.0.0.1:3081；对外开放前设置监听地址和认证来源。

| 环境变量 | 用途 |
| --- | --- |
| DSH_PLATFORM_ORIGIN | 对接平台地址，必填 |
| DSH_CONSOLE_ORIGIN | 用户浏览器访问 DSH 的完整地址，必填 |
| DSH_PLATFORM_SERVICE_TOKEN | 对接平台服务凭据，诊断工具及方案回传需要 |
| DEEPSEEK_API_KEY | 模型服务凭据，按实际模型提供方配置 |
| DSH_CONFIG_DIR / DSH_HOME | 外部配置及持久数据目录，必须是绝对路径 |
| DSH_DIAGNOSIS_WORKSPACE | 诊断工作区，默认位于 DSH_HOME/workspace |
| DSH_HOST / DSH_PORT | Web 监听地址及端口 |
| DSH_GATEWAY_HOST / DSH_GATEWAY_PORT | Gateway 监听地址及端口 |
| DSH_REGISTRY_ORIGIN / DSH_REGISTRY_TOKEN | 技能与 MCP 注册中心地址及凭据 |
| DSH_NACOS_CONSOLE_ORIGIN / DSH_NACOS_USERNAME / DSH_NACOS_PASSWORD | Nacos 控制台连接 |
| DSH_RAG_ORIGIN / DSH_RAG_AUTH_ORIGIN / DSH_RAG_USERNAME / DSH_RAG_PASSWORD | RAG 连接 |

## systemd 与升级

`dsh.service` 是模板；管理员需创建专用 dsh 用户，设置目录权限，将 `/opt/dsh/current` 指向选定版本，配置 `/etc/dsh/service.conf` 后再安装服务定义。服务环境文件应限制为管理员可读。安装脚本不自动覆盖现有 dsh.service。

升级前停止服务，备份配置和完整 DSH_HOME，再安装新版本并切换 current 链接。保留旧版本不等于保证数据降级兼容；数据格式升级后只能按该版本兼容说明恢复备份。回退不得覆盖升级后新增数据。

## 验证与排障

先运行 `bin/dsh --version`。启动后检查 Gateway `/health`、未登录拒绝访问、登录、诊断、审批、下发和结果回传。模型或外部平台不可达时不能据健康端口正常认定业务已验收。前台输出和 `journalctl -u dsh` 提供启动错误；不要将含凭据的完整环境输出到日志。

包内 `manifest.json` 记录版本、构建平台和源码修订，`app/dependencies.json` 记录顶层运行依赖及许可证声明，依赖本身的许可证保留在其目录中。第三方依赖可能包含自身源码和资源，交付包不包含本项目工作区源码、开发依赖或用户历史数据。

从审核后的源码执行 `node scripts/offline/build.mjs`，生成文件全部位于 `build/`。失败后可用 `--reuse-workspace` 重试同一份源码快照；该选项不刷新源码。使用 `node scripts/offline/verify.mjs <离线包.tar.gz>` 验证异地解压和独立启动。

## 外部团队配置与联调

完整接口方向清单、认证与验收步骤见 [联调接口参考](INTEGRATION.zh.md)。当前不包含泛云调度平台业务适配；本包仅用于集中运维平台及其联调副本。

安装后填写 /etc/dsh/service.conf 的空值并限制文件权限。systemd 自动加载 EnvironmentFile；前台启动与预检不自动读此文件，请在专用 shell 显式导出可信管理员配置。特殊字符须正确引用，不要执行不可信配置文件。

```sh
set -a
. /etc/dsh/service.conf
set +a
/opt/dsh/releases/<版本>/bin/check-config
/opt/dsh/releases/<版本>/bin/dsh
```

预检不会连接网络、审批方案或执行远程命令，不输出凭据值。完整默认插件组合要求注册中心、RAG 和模型配置；空配置不会自动禁用功能。裁剪 patch 后需另行审核预检项及插件依赖，默认预检针对随包完整组合。
