# DSH 与 Nacos 联调测试镜像

[English](README.md) | 中文

使用仓库审核后的离线运行包构建 `dsh-scmms:1.7.0`，并使用对应版本的 Nacos Server 基础镜像构建 `nacos-scmms:3.3.0`。镜像不包含部署凭据或现有用户数据。DSH 数据保存在 `/var/lib/dsh`，Nacos 使用 `/home/nacos/data` 下的单机 Derby 存储。

## 构建与运行

从 `integration.env.example` 创建 Git 仓库外的 shell 环境文件，权限设为 0600。显式配置平台、注册中心、用户主体及 Nacos 密钥。默认 Nacos 控制台密码仅限隔离测试。模型和 RAG 凭据对启动健康检查不是必需的，但执行对应业务流程时必须配置。

依次使用 `DSH_DOCKER_ENV_FILE=/secure/path/integration.env ./integration-test.sh build`、`up`、`seed`、`status` 或 `down`，并保持环境文件一致。`seed` 使用 `SEED_MCP_LOGIN_NAME`（默认 `sysadm`）的密封主体发现平台 MCP 工具，并以幂等方式把非敏感描述注册到测试 Nacos。`build` 会先在 `DSH_DOCKER_ARTIFACT_ROOT`（默认 `/tmp/dsh-scmms-docker`）生成离线运行包，再构建两个镜像。只有复用该目录中已审核的运行包时才设置 `DSH_DOCKER_SKIP_OFFLINE_BUILD=1`。

测试默认发布 DSH Web `13080`、Gateway `13081`、Nacos Console `18080`、Nacos AI Registry `19080` 和 Nacos Server `18848`。远程浏览器访问前，在主机防火墙中只开放所需的高端口。`up` 为兼容麒麟 Docker 运行时而使用 host 网络，并创建持久化卷；`down` 只删除测试容器，保留数据卷。

该组合不包含集中运维平台、模型提供方或 RAG 服务，需要单独配置其可达地址。单机 Derby 和测试端口映射仅用于联调测试，不作为生产部署方案。
