<p align="center">
  <img src="assets/icon.svg" width="64" height="64" alt="AI HTML Studio">
</p>

# AI HTML Studio

把「AI 写排版代码 → 浏览器预览 → 手动改字换图 → 截长图切分」这一串零碎步骤，收拢到一个网页里。

不需要懂代码，丢进文案、Word/PDF 文档和照片，就能做出公众号长图、小红书分图、赛事画报和个人作品集，所见即所得微调，一键导出高清分图或 PDF。

## 能做什么

- **对话生成排版 + 直接传文档和图片**：把文案、**Word (`.docx`) / PDF / Markdown / TXT** 或照片直接拖进对话框（支持 `Cmd/Ctrl+V` 粘贴截图），用大白话说你想要的风格（如“极简日式画报”“电影纪实感”），AI 逐块实时排版。
- **指哪改哪，不崩全局**：点选画布里的某一个区块，让 AI 只改这一块（比如“把这里改成两张图错位排”），其余区块零变动；每次修改自动留快照，随时一键撤回。
- **直接改字、调样式、换图**：双击改字，选中文字直接调**字体、字号、颜色**；点图片或虚线占位框直接拖图替换；顶栏「外观」内置 **18 套杂志配色 + 常用中英文字体** 一键切换。
- **拖红线高清分图 & 一键分享**：自动按区块边界生成红线（支持拖动微调），基于真实 Chromium 一键导出 **2× / 3× 高清 PNG（多图自动打 ZIP）**、**无缝长 PDF / 分页 PDF**、**离线单文件 HTML**，以及一键生成**公开只读分享页**。
- **开源免费，自带密钥更安心**：支持 DeepSeek、硅基流动、OpenAI、OpenRouter 等任意 OpenAI 兼容接口；**API Key 仅保存在你的浏览器本地**，服务器绝不存储。

## 本地运行

前置要求：Node.js 20+，本机已安装 Chrome 或 Chromium（用于高清导出）。

```bash
# 1. 克隆项目
git clone https://github.com/zyn070909-alt/ai-html-studio.git
cd ai-html-studio

# 2. 安装依赖
npm install

# 3. 启动应用
npm run dev
```

打开终端显示的地址（默认 `http://127.0.0.1:5173`）即可体验。首次打开自带示例作品，**不填 API Key 也能先玩改字、换图、换配色和导出**；在右上角「设置」选服务商并填入自己的 Key 即可开始 AI 创作。

## Docker 一键部署到公网服务器

镜像已内置 Chromium 和中文字体（思源黑体/宋体 + 楷体），适合 2 核 4G 云服务器：

```bash
git clone https://github.com/zyn070909-alt/ai-html-studio.git /opt/ai-html-studio
cd /opt/ai-html-studio
docker compose up -d --build
```

再用 Caddy 绑定域名自动签发 HTTPS 证书（见 [Caddyfile.example](Caddyfile.example)），用户数据与分享页持久化在 `./storage`。

<details>
<summary>公网环境变量说明</summary>

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `STUDIO_PUBLIC` | `1`（Docker 默认开启） | 开启公网模式：多浏览器自动隔离工作区、接口限流、拦截私网 AI 地址 |
| `EXPORT_CONCURRENCY` | `2` | 同时运行的 Chrome 导出数（2G 内存小机建议设为 `1`） |
| `EXPORT_MAX_QUEUE` | `10` | 最大导出排队数，满时返回 HTTP 429 |
| `STUDIO_STORAGE_ROOT` | `/app/storage` | 项目、素材与公开分享快照的存储目录 |
| `TRUST_PROXY` | `1` | 信任 Caddy/Nginx 反向代理传递的客户端 IP |

</details>

## License

[MIT](LICENSE)
