# Dockerfiles

English | [中文](README.zh-CN.md)

Container images maintained by Wener, mostly based on Alpine Linux and built for `linux/amd64` and `linux/arm64`.

## Registries

| Registry | Image reference |
|---|---|
| GHCR | `ghcr.io/wenerme/dockerfiles/<image>:<tag>` |
| Docker Hub | `docker.io/wener/<image>:<tag>` |
| Quay | `quay.io/wener/<image>:<tag>` |

[Managed images](#managed-images) are published to GHCR; PHP is also available on Docker Hub. [Other images](#other-images) are published from their own directories, usually to Docker Hub and Quay.

```bash
docker pull ghcr.io/wenerme/dockerfiles/php:8.4
docker pull wener/php:8.4
```

## Tags

| Tag | Meaning | Example |
|---|---|---|
| `<version>-r<N>` | Canonical tag: upstream version and build revision | `5.0.7-r2` |
| `<version>-r<N>-alpine-<alpine>-r<M>` | Fixed tag with both image and Alpine base revisions | `26.15.1-r1-alpine-3.25.1-r1` |
| `<flavor>-<version>-r<N>` | Fixed tag for a distinct image flavor | `workspace-3.25.1-r3` |
| Alias | Moving tag that follows the latest build in its release line | `26`, `8.4`, `latest` |

Canonical tags are never overwritten. Pin a canonical tag or digest for reproducible deployments, and use a short tag to receive updates. The revision `r<N>` increases when an image is rebuilt without a version change, for example to pick up Alpine security fixes; a new version starts again at `r0`.

For example, `node:26.15.1-r1` and `node:26.15.1-r1-alpine-3.25.1-r1` pin the same build. `node:26` follows the release line. Historical fixed tags remain available; the table lists the current names.

## Notes

- Images built on `wener/base` use the TUNA Alpine mirror (`mirrors.tuna.tsinghua.edu.cn`) in `/etc/apk/repositories`.
- Debian images use the TUNA apt mirror with backports enabled; packages are installed from `deb.debian.org` during the build.
- PHP 8.2 remains on Alpine 3.19 with PHP 8.2.26 and no longer receives updates. Use PHP 8.4 or 8.5.
- Managed images carry the OCI labels `org.opencontainers.image.source`, `org.opencontainers.image.version`, and `org.opencontainers.image.revision`.

## Images

<!-- BEGIN GENERATED IMAGES -->

### Managed Images

Published to GHCR. Canonical tags are never overwritten; short tags follow the latest canonical tag.

| Image | Canonical tag | Short tags | Alpine | Base | Source |
|---|---|---|---|---|---|
| base | `ghcr.io/wenerme/dockerfiles/base:3.25.1-r1` | `latest`<br>`3.25.1`<br>`3.25` | 3.25.1 | `scratch (Alpine minirootfs)` | [base/base](base/base/) |
| base openrc | `ghcr.io/wenerme/dockerfiles/base:openrc-3.25.1-r1` | `openrc`<br>`3.25.1-openrc`<br>`3.25-openrc` | 3.25.1 | `base` | [base](base/) |
| app | `ghcr.io/wenerme/dockerfiles/app:3.25.1-r1` | `latest`<br>`3.25.1`<br>`3.25` | 3.25.1 | `base:openrc` | [app](app/) |
| app ssh | `ghcr.io/wenerme/dockerfiles/app:ssh-3.25.1-r1` | `ssh`<br>`3.25.1-ssh`<br>`3.25-ssh` | 3.25.1 | `app` | [app](app/) |
| app workspace | `ghcr.io/wenerme/dockerfiles/app:workspace-3.25.1-r3` | `workspace`<br>`3.25.1-workspace`<br>`3.25-workspace` | 3.25.1 | `app:ssh` | [app](app/) |
| agent | `ghcr.io/wenerme/dockerfiles/agent:3.25.1-r1` | - | 3.25.1 | `base` | [agent](agent/) |
| pdns | `ghcr.io/wenerme/dockerfiles/pdns:5.0.10-r0` | - | 3.24.4 | `ghcr.io/wenerme/dockerfiles/base:3.24.4-r0` | [pdns](pdns/) |
| node 26 | `ghcr.io/wenerme/dockerfiles/node:26.15.1-r1`<br>`ghcr.io/wenerme/dockerfiles/node:26.15.1-r1-alpine-3.25.1-r1` | `26`<br>`26.15.1`<br>`latest` | 3.25.1 | `base` | [node](node/) |
| node 24 | `ghcr.io/wenerme/dockerfiles/node:24.24.0-r1`<br>`ghcr.io/wenerme/dockerfiles/node:24.24.0-r1-alpine-3.25.1-r1` | `24`<br>`24.24.0` | 3.25.1 | `base` | [node](node/) |
| frp | `ghcr.io/wenerme/dockerfiles/frp:0.72.1-alpine-3.25.1-r1` | `0.72.1`<br>`latest` | 3.25.1 | `base` | [frp](frp/) |
| frpc | `ghcr.io/wenerme/dockerfiles/frpc:0.72.1-alpine-3.25.1-r1` | `0.72.1`<br>`latest` | 3.25.1 | `base` | [frp](frp/) |
| frps | `ghcr.io/wenerme/dockerfiles/frps:0.72.1-alpine-3.25.1-r1` | `0.72.1`<br>`latest` | 3.25.1 | `base` | [frp](frp/) |
| bun | `ghcr.io/wenerme/dockerfiles/bun:1.4.5-alpine-3.25.1-r1` | `1.4.5`<br>`latest` | 3.25.1 | `base` | [bun](bun/) |
| bun 1.5 | `ghcr.io/wenerme/dockerfiles/bun:1.5.0-r1`<br>`ghcr.io/wenerme/dockerfiles/bun:1.5.0-r1-alpine-3.25.1-r1` | `1.5`<br>`1.5.0` | 3.25.1 | `base` | [bun](bun/) |
| node-builder | `ghcr.io/wenerme/dockerfiles/node-builder:24.24.0-r1`<br>`ghcr.io/wenerme/dockerfiles/node-builder:24.24.0-r1-alpine-3.25.1-r1` | - | 3.25.1 | `base` | [node-builder](node-builder/) |
| node-builder 26 | `ghcr.io/wenerme/dockerfiles/node-builder:26.15.1-r0`<br>`ghcr.io/wenerme/dockerfiles/node-builder:26.15.1-r0-alpine-3.25.1-r1` | `26` | 3.25.1 | `base` | [node-builder](node-builder/) |
| go | `ghcr.io/wenerme/dockerfiles/go:1.26.12-r0-alpine-3.24.4-r0` | `latest` | 3.24.4 | `ghcr.io/wenerme/dockerfiles/base:3.24.4-r0` | [go](go/) |
| go 1.27 | `ghcr.io/wenerme/dockerfiles/go:1.27.5-r0`<br>`ghcr.io/wenerme/dockerfiles/go:1.27.5-r0-alpine-3.25.1-r0` | `1.27` | 3.25.1 | `ghcr.io/wenerme/dockerfiles/base:3.25.1-r0` | [go](go/) |
| go-builder | `ghcr.io/wenerme/dockerfiles/go-builder:1.26.12-r0-alpine-3.24.4-r0` | - | 3.24.4 | `go` | [go-builder](go-builder/) |
| go-builder 1.27 | `ghcr.io/wenerme/dockerfiles/go-builder:1.27.5-r0`<br>`ghcr.io/wenerme/dockerfiles/go-builder:1.27.5-r0-alpine-3.25.1-r0` | `1.27` | 3.25.1 | `go:1.27` | [go-builder](go-builder/) |
| nginx | `ghcr.io/wenerme/dockerfiles/nginx:1.30.9-r0-alpine-3.25.1-r1` | - | 3.25.1 | `base` | [nginx](nginx/) |
| php 8.2 | `ghcr.io/wenerme/dockerfiles/php:8.2.26-r0` | `8.2`<br>`8.2-alpine-3.19.1` | 3.19.1 | `quay.io/wener/nginx:alpine-3.19.1` | [php](php/) |
| php 8.3 | `ghcr.io/wenerme/dockerfiles/php:8.3.38-r1`<br>`ghcr.io/wenerme/dockerfiles/php:8.3.38-r1-alpine-3.25.1-r1` | `8.3`<br>`8.3-alpine-3.25.1` | 3.25.1 | `nginx` | [php](php/) |
| php 8.4 | `ghcr.io/wenerme/dockerfiles/php:8.4.29-r1`<br>`ghcr.io/wenerme/dockerfiles/php:8.4.29-r1-alpine-3.25.1-r1` | `8.4`<br>`8.4-alpine-3.25.1` | 3.25.1 | `nginx` | [php](php/) |
| php 8.5 | `ghcr.io/wenerme/dockerfiles/php:8.5.14-r1`<br>`ghcr.io/wenerme/dockerfiles/php:8.5.14-r1-alpine-3.25.1-r1` | `8.5`<br>`8.5-alpine-3.25.1` | 3.25.1 | `nginx` | [php](php/) |
| debian | `ghcr.io/wenerme/dockerfiles/debian:13.8-r0` | `13`<br>`trixie`<br>`latest` | - | `docker.io/library/debian:13.8` | [debian](debian/) |
| debian bookworm | `ghcr.io/wenerme/dockerfiles/debian:bookworm-12.15-r0` | `12`<br>`bookworm` | - | `docker.io/library/debian:12.15` | [debian](debian/) |
| postgres | `ghcr.io/wenerme/dockerfiles/postgres:18.7-r0` | `18`<br>`18.7`<br>`latest` | - | `docker.io/library/postgres:18.7-alpine3.24` | [postgres](postgres/) |

### Other Images

25 image groups published from their own directories; see each directory for registries and tags. Variants lists additional image variants; Base lists parent image repositories.

| Image | Variants | Base |
|---|---|---|
| [builder](builder/) | - | `wener/app`<br>`wener/base` |
| [caddy](caddy/) | full, docker-proxy | `caddy`<br>`wener/base` |
| [chromium](chromium/) | - | `wener/xvfb` |
| [continue-server](continue-server/) | - | `wener/base` |
| [dante](dante/) | - | `wener/base` |
| [dev](dev/) | - | `wener/node` |
| [dnsmasq](dnsmasq/) | - | `wener/base` |
| [docker](docker/) | - | `wener/base` |
| [gitea-runner](gitea-runner/) | - | `wener/builder` |
| [httpd](httpd/) | - | `wener/base` |
| [java](java/) | 8, 8-builder, 8-ui, 17 | `wener/base` |
| [jenkins](jenkins/) | agent | `jenkins`<br>`jenkins/ssh-agent` |
| [juicefs](juicefs/) | - | `wener/base` |
| [ligolo-ng](ligolo-ng/) | - | `golang`<br>`wener/base` |
| [mihomo](mihomo/) | - | `golang`<br>`wener/base` |
| [ml](ml/) | pytorch | `python`<br>`quay.io/wener/pytorch` |
| [surya-ocr](ml/surya-ocr/) | - | `quay.io/wener/pytorch` |
| [samba](samba/) | - | `wener/app` |
| [sing-box](sing-box/) | - | `wener/base` |
| [sni-rev-proxy](sni-rev-proxy/) | - | `wener/base` |
| [next-standalone](templates/next-standalone/) | web | `wener/node` |
| [tinyproxy](tinyproxy/) | - | `wener/base` |
| [ubuntu](ubuntu/) | jammy, focal, bionic, ml | `ubuntu` |
| [xray](xray/) | - | `ghcr.wener.me/xtls/xray-core`<br>`wener/base` |
| [xvfb](xvfb/) | - | `wener/app` |

<!-- END GENERATED IMAGES -->

## License

[MIT](LICENSE)
