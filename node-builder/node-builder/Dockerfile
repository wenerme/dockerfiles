ARG ALPINE_RELEASE=3.24.3
FROM wener/base:${ALPINE_RELEASE}

ARG TARGETARCH
ARG TARGETVARIANT
ARG VERSION=24.22.1
ARG NPM_VERSION=11.21.1
ARG PNPM_VERSION=11.28.7
ARG YARN_VERSION=1.22.22
ARG BIOME_VERSION=2.6.2
ARG BUN_VERSION=1.4.3
ARG FULL_ICU_VERSION=1.6.0
ARG NODE_DOWNLOAD_BASE=https://unofficial-builds.nodejs.org/download/release

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    NODE_ICU_DATA=/usr/local/lib/node_modules/full-icu \
    npm_config_fund=false \
    npm_config_audit=false \
    npm_config_update_notifier=false \
    npm_config_registry=https://registry.npmmirror.com

RUN --mount=type=cache,id=apk-${TARGETARCH}${TARGETVARIANT},sharing=locked,target=/etc/apk/cache \
    set -eux; \
    apk add --no-cache \
      bash \
      build-base \
      ca-certificates \
      curl \
      file \
      git \
      gcompat \
      jq \
      gzip \
      just \
      libstdc++ \
      make \
      openssh-client \
      pkgconf \
      python3 \
      rsync \
      tar \
      unzip \
      xz; \
    mkdir -p /workspace

RUN set -eux; \
    case "${TARGETARCH}" in \
      amd64) node_arch="x64" ;; \
      arm64) node_arch="arm64" ;; \
      *) echo "unsupported TARGETARCH=${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    release="${NODE_DOWNLOAD_BASE}/v${VERSION}"; \
    archive="node-v${VERSION}-linux-${node_arch}-musl.tar.xz"; \
    curl -fsSLo /tmp/SHASUMS256.txt "${release}/SHASUMS256.txt"; \
    digest="$(awk -v file="$archive" '$2 == file { if (NF != 2 || length($1) != 64 || $1 ~ /[^0-9a-f]/) exit 1; print $1; n++ } END { if (n != 1) exit 1 }' /tmp/SHASUMS256.txt)"; \
    curl -fsSLo /tmp/node.tar.xz "${release}/${archive}"; \
    printf '%s  /tmp/node.tar.xz\n' "$digest" | sha256sum -c -; \
    tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 --no-same-owner; \
    rm -f /tmp/node.tar.xz /tmp/SHASUMS256.txt; \
    ln -sf /usr/local/bin/node /usr/local/bin/nodejs; \
    test "$(node --version)" = "v${VERSION}"

RUN --mount=type=cache,target=/root/.npm \
    set -eux; \
    set --; \
    if [ "$NPM_VERSION" != bundled ]; then set -- "npm@${NPM_VERSION}"; fi; \
    npm install -g "$@" \
      "pnpm@${PNPM_VERSION}" \
      "yarn@${YARN_VERSION}" \
      "@biomejs/biome@${BIOME_VERSION}" \
      "bun@${BUN_VERSION}" \
      "full-icu@${FULL_ICU_VERSION}"

WORKDIR /workspace

RUN set -eux; \
    node --version; \
    npm --version; \
    pnpm --version; \
    yarn --version; \
    bun --version; \
    biome --version; \
    node -e 'const expected="zh-CN"; const actual=new Intl.DateTimeFormat(expected,{month:"long"}).resolvedOptions().locale; if (actual !== expected) throw new Error(`full ICU unavailable: ${actual}`); console.log(`icu ${process.versions.icu} ${actual}`)'; \
    git --version; \
    make --version | head -1; \
    just --version; \
    jq --version; \
    python3 --version; \
    curl --version | head -1; \
    ssh -V; \
    rsync --version | head -1

CMD ["node", "--version"]
