<img src="assets/icon.svg" width="64" height="64" alt="">

# AI HTML Studio v1.0

面向公众号长图文、竖版画报和海报的本地 HTML 编辑工作台。

```sh
npm install
npm run dev
```

打开终端显示的 Vite 地址（默认 `http://127.0.0.1:5173`）。Express 在 `127.0.0.1:3001` 提供 API。每个浏览器首次访问时会创建自己的工作区，并载入「山野接力 · 赛事回顾」示例。画布所用的 Tailwind 浏览器运行时和示例素材均由本地服务提供。

在画布上双击文字，失焦或按 Esc 保存。点击图片后，可以从弹出的项目图库选择替换图片，也可以上传新图。选中区块后，浮动工具条可移动、复制和删除区块。使用撤销按钮或 Cmd/Ctrl+Z 恢复上一份区块操作快照。

在顶部「设置」中选择服务商预设，或填写 OpenAI 兼容服务的 Base URL、模型名称和 API Key。浏览器将个人配置保存在本地，并在生成或精修请求中传送给服务端。自定义服务地址支持公开 HTTPS，也可使用自托管实例配置的服务地址。在左栏用自然语言描述页面风格。勾选「追加」或输入「再加第八个区块」等追加指令，就会保留当前区块并沿用现有页面大纲。选中画布中的区块后，对话框会自动带上该区块的上下文，可移除标签回到整页生成。支持上传、拖入或粘贴图片，也可从「图库」附加已有图片。点击对话中的「撤回此次修改」可恢复到该次修改前的项目快照。

进入顶部「导出」模式后，项目首次没有裁切线时会按区块底部生成裁切线。可以重新对齐区块、在最高分图的中点添加裁切线，或拖动、删除现有裁切线。拖动时靠近区块边界会吸附，按住 Shift 可暂时关闭吸附。裁切线会自动保存到项目。

画布上方的工具条可导出 2× 或 3× 无损 PNG、多图 ZIP、无缝长 PDF、按裁切线分页的 PDF，以及内嵌 Tailwind CSS 和项目图片的离线 HTML。PNG 单张输出高度上限为 16000 像素。导出和导出测试需要本机安装 Chrome 或 Chromium，安装在非标准位置时可通过 `CHROME_PATH` 指定可执行文件。

顶部「分享」会生成包含素材的公开只读快照，持有链接的人即可查看。后续编辑或删除原项目均不影响快照。工作区数据位于 `projects/<workspaceId>/`，公开快照位于 `shares/`，自托管实例配置和导出偏好位于 `data/config.json`。可用 `STUDIO_STORAGE_ROOT` 指定存储目录。

## 公网部署指南（Docker 一键上线）

准备一台至少 2 核 CPU、4 GB 内存的 VPS，安装 Docker 和 Docker Compose，并将域名的 DNS 记录指向 VPS。在项目根目录启动服务：

```sh
docker compose up -d
curl -fsS http://127.0.0.1:3001/api/health
```

Compose 将应用端口发布到 VPS 的回环地址。使用同一台 VPS 上的 Caddy 做公网入口，把 [Caddyfile.example](Caddyfile.example) 的域名替换为自己的域名，载入 Caddy 配置并开放 TCP 80 和 443 端口。Caddy 会自动签发和续期 HTTPS 证书。项目、分享快照和配置持久化到宿主机的 `./storage`，备份时包含这个目录。

| 环境变量 | 部署设置 |
| --- | --- |
| `STUDIO_PUBLIC` | 镜像和 Compose 默认启用（`1`），要求项目 API 提供工作区标识，限制高开销接口的请求频率，并要求 AI 服务使用公网 HTTPS 地址。 |
| `EXPORT_CONCURRENCY` | 默认同时渲染 2 个导出任务。可在 Compose 的 `.env` 中调整。 |
| `EXPORT_MAX_QUEUE` | 默认允许 10 个导出任务排队，队列满时返回 HTTP 429。可在 Compose 的 `.env` 中调整。 |
| `STUDIO_STORAGE_ROOT` | 镜像内默认为 `/app/storage`。修改时同步调整挂载的容器路径。 |
| `TRUST_PROXY` | Compose 默认启用（`1`），由应用信任一跳反向代理以识别客户端 IP。使用该设置时，保持应用端口仅供可信代理访问。 |

```sh
npm run typecheck
npm run build
npm run test:smoke
npm run test:ai
npm run test:export
npm run test:editor
```

测试会在临时目录启动独立 Express 实例。AI 集成测试使用本地模拟模型服务。导出测试使用真实 Chromium 验证示例和超长项目的 PNG 像素尺寸、PDF 分页和离线 HTML。构建后可运行 `npm start`，从 Express 的同一地址访问界面与 API。
