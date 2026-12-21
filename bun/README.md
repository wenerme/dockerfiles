# Bun

[Bun](https://bun.sh) on `wener/base` (Alpine), for amd64 and arm64. The binary is the musl build from the official `oven/bun:<version>-alpine` image; `bunx` is a symlink.

`latest` stays on Bun 1.4. To use Bun 1.5, choose `:1.5` or a specific version such as `:1.5.0`. Check the [Bun 1.5 release notes](https://bun.com/blog/bun-v1.5.0) for changes to serving, bundling, and testing before switching.

```bash
docker run --rm ghcr.io/wenerme/dockerfiles/bun:1.5.0 bun --version
```

Pin a canonical tag such as `:1.5-1.5.0-alpine-3.25.1-r0` or a digest for reproducible builds.

`node-builder` also includes bun for builds that need Node.js as well.
