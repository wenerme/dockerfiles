ARG ALPINE_RELEASE=3.24.3

FROM wener/app:${ALPINE_RELEASE}-ssh

ARG ALPINE_RELEASE
ARG TARGETARCH
ARG TARGETVARIANT
# Keep Bun 1.4 behavior until the 1.5 compatibility changes are reviewed.
ARG BUN_VERSION=1.4.5
ARG PNPM_VERSION=12.30.1
ARG YARN_VERSION=1.22.22
# Keep the existing Claude Code thinking settings compatible.
ARG CLAUDE_CODE_VERSION=2.1.353
ARG PI_VERSION=1.11.0

RUN --mount=type=cache,id=apk-${TARGETARCH}${TARGETVARIANT},sharing=locked,target=/etc/apk/cache set -eux; \
    case "$ALPINE_RELEASE" in \
        3.25|3.25.*) apk upgrade --no-cache apk-tools apk-tools-bash-completion libapk ;; \
    esac; \
    apk add --no-cache \
    bash \
    bash-completion \
    bind-tools \
    ccache \
    coreutils \
    crane \
    curl \
    diffutils \
    docker-cli \
    docker-cli-buildx \
    docker-cli-compose \
    fastfetch \
    fd \
    file \
    findutils \
    gawk \
    git \
    github-cli \
    glab \
    go \
    grep \
    gzip \
    htop \
    icu-data-full \
    jq \
    just \
    kitty-terminfo \
    lsof \
    make \
    mariadb-client \
    ncurses \
    ncurses-terminfo \
    nodejs \
    npm \
    openssl \
    patch \
    pigz \
    postgresql18-client \
    procps-ng \
    python3 \
    rclone \
    ripgrep \
    rsync \
    sed \
    shadow \
    sqlite \
    socat \
    sysstat \
    tar \
    tcpdump \
    tmux \
    tree \
    unzip \
    util-linux \
    uv \
    wget \
    xxd \
    xz \
    yq-go \
    zip; \
    case "$ALPINE_RELEASE" in \
        3.24|3.24.*) \
            apk add --upgrade -X https://mirrors.aliyun.com/alpine/edge/community zellij; \
            apk add -X https://mirrors.aliyun.com/alpine/edge/community duckdb ;; \
        *) apk add --no-cache duckdb zellij ;; \
    esac; \
    curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash -s -- "bun-v${BUN_VERSION}"; \
    test "$(bun --version)" = "$BUN_VERSION"

# npm 12 blocks global lifecycle scripts by default. Claude's postinstall
# replaces its placeholder executable with the packaged native binary.
RUN set -eu; \
    case "$ALPINE_RELEASE" in \
        3.24|3.24.*) set -- ;; \
        *) set -- --allow-scripts=@anthropic-ai/claude-code ;; \
    esac; \
    npm add -g "$@" \
        "pnpm@$PNPM_VERSION" \
        "yarn@$YARN_VERSION" \
        "@anthropic-ai/claude-code@$CLAUDE_CODE_VERSION" \
        "@earendil-works/pi-coding-agent@$PI_VERSION"; \
    test "$(pnpm --version)" = "$PNPM_VERSION"; \
    test "$(yarn --version)" = "$YARN_VERSION"; \
    claude_version=$(claude --version); \
    test "${claude_version%% *}" = "$CLAUDE_CODE_VERSION"; \
    test "$(pi --version)" = "$PI_VERSION"; \
    npm cache clean --force

COPY rootfs /
COPY workspace-setup.test.sh /tmp/workspace-setup.test.sh

RUN sh -n /etc/init.d/workspace-setup \
    && sh -n /usr/local/sbin/workspace-setup \
    && install -d /usr/share/workspace/rootfs/etc \
    && rm -f /etc/ssh/ssh_host_* \
    && cp -a /etc/ssh /usr/share/workspace/rootfs/etc/ssh \
    && sh /tmp/workspace-setup.test.sh \
    && rm /tmp/workspace-setup.test.sh \
    && rm -f /etc/ssh/ssh_host_* \
    && printf '%s\n' \
      '' \
      'rc_need="workspace-setup"' \
      'sshd_disable_keygen=yes' \
      >> /etc/conf.d/sshd \
    && printf '%s\n' 'rc_cgroup_mode="none"' >> /etc/rc.conf \
    && for link in /etc/runlevels/*/machine-id; do \
        if [ -L "$link" ]; then \
            runlevel=${link%/machine-id}; \
            rc-update del machine-id "${runlevel##*/}" || exit 1; \
        fi; \
    done \
    && rm -f /etc/init.d/acpid /etc/init.d/machine-id /etc/init.d/watchdog \
    && rc-update add workspace-setup sysinit \
    && ssh-keygen -A \
    && sshd -t \
    && rm -f /etc/ssh/ssh_host_* \
    && mkdir -p /workspace

WORKDIR /workspace
