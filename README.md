# BigFace

极简移动端外语口语对话 PWA（兼容 iOS Safari 与 Android Chrome），支持 10 种常用外语、L1–L6 考级晋级体系、0 Token 日常快练、四层 Token 缓存省费与独立云端控制台 `/admin`。

## 云端一键部署（Docker）

```bash
git clone https://github.com/HunterLzap/BigFace.git
cd BigFace
cp .env.example .env
# 编辑 .env 设置 APP_ACCESS_CODE 和 ADMIN_PASSWORD（模型可在 /admin 网页随时热配置）
docker compose up -d --build
```

默认监听本机 `127.0.0.1:8000`（容器端口 `8000`）。

## 挂载到已有域名的子路径（例如 `https://你的域名/bigface/`）

前端与 `/admin` 均已做成相对路径自适应，只需在反代中去掉子路径前缀并转发 WebSocket 即可。

### Nginx 配置示例

```nginx
# 强制把 /bigface 重定向到 /bigface/（确保相对路径正确）
location = /bigface {
    return 301 /bigface/;
}

location /bigface/ {
    proxy_pass http://127.0.0.1:8000/;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 3600s;
}
```

### Caddy 配置示例

```caddy
你的域名 {
    redir /bigface /bigface/ 301
    handle_path /bigface/* {
        reverse_proxy 127.0.0.1:8000
    }
}
```

部署完成后访问：
- 学习端：`https://你的域名/bigface/`（iPhone Safari / Android Chrome 可「添加到主屏幕」全屏使用）
- 云端控制台：`https://你的域名/bigface/admin`（配置对话模型 / ASR / TTS 并查看 Token 缓存命中率）
