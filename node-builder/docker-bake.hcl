variable "IMAGE_NAME" { default = "node-builder" }
variable "VERSION" { default = "24.22.1" }
variable "VERSION_26" { default = "26.15.1" }
variable "ALPINE_RELEASE_26" { default = "3.25.1" }
variable "VERSION_MAJOR" { default = split(".", VERSION)[0] }
variable "VERSION_MAJOR_MINOR" { default = "${split(".", VERSION)[0]}.${split(".", VERSION)[1]}" }
variable "ALPINE_RELEASE" { default = "3.24.1" }
variable "ALPINE_VERSION" { default = "3.24" }
variable "REV" { default = "0" }

variable "NPM_VERSION" { default = "11.21.1" }
variable "PNPM_VERSION" { default = "11.28.7" }
variable "YARN_VERSION" { default = "1.22.22" }
variable "BIOME_VERSION" { default = "2.6.2" }
variable "BUN_VERSION" { default = "1.4.3" }
variable "FULL_ICU_VERSION" { default = "1.6.0" }

group "default" {
  targets = ["node-builder"]
}

target "_tools" {
  context    = "node-builder"
  dockerfile = "Dockerfile"
  platforms  = ["linux/amd64", "linux/arm64"]
  pull       = true
  args = {
    PNPM_VERSION      = PNPM_VERSION
    YARN_VERSION      = YARN_VERSION
    BIOME_VERSION     = BIOME_VERSION
    BUN_VERSION       = BUN_VERSION
    FULL_ICU_VERSION  = FULL_ICU_VERSION
  }
}

target "base" {
  inherits = ["_tools"]
  args = {
    ALPINE_RELEASE = ALPINE_RELEASE
    ALPINE_VERSION = ALPINE_VERSION
    VERSION        = VERSION
    NPM_VERSION    = NPM_VERSION
  }
  contexts = {
    "wener/base:${ALPINE_RELEASE}" = "docker-image://quay.io/wener/base:${ALPINE_RELEASE}"
  }
}

target "node-builder" {
  inherits = ["base"]
  tags     = tags("latest", VERSION, VERSION_MAJOR, VERSION_MAJOR_MINOR, ALPINE_VERSION)
}

# The manifest supplies release tags and replaces the local base context.
target "node-builder-26" {
  inherits = ["_tools"]
  args = {
    ALPINE_RELEASE = ALPINE_RELEASE_26
    ALPINE_VERSION = "${split(".", ALPINE_RELEASE_26)[0]}.${split(".", ALPINE_RELEASE_26)[1]}"
    VERSION        = VERSION_26
    NPM_VERSION    = "bundled"
  }
  contexts = {
    "wener/base:${ALPINE_RELEASE_26}" = "docker-image://ghcr.io/wenerme/dockerfiles/base:${ALPINE_RELEASE_26}-r1"
  }
}

function "tags" {
  params = [name, node_version, node_major, node_major_minor, alpine_version]
  result = distinct(compact([
    "docker.io/wener/${IMAGE_NAME}:${name}",
    "quay.io/wener/${IMAGE_NAME}:${name}",
    "ghcr.io/wenerme/dockerfiles/${IMAGE_NAME}:${name}",
    "docker.io/wener/${IMAGE_NAME}:${node_major}",
    "quay.io/wener/${IMAGE_NAME}:${node_major}",
    "ghcr.io/wenerme/dockerfiles/${IMAGE_NAME}:${node_major}",
    "docker.io/wener/${IMAGE_NAME}:${node_major_minor}",
    "quay.io/wener/${IMAGE_NAME}:${node_major_minor}",
    "ghcr.io/wenerme/dockerfiles/${IMAGE_NAME}:${node_major_minor}",
    "docker.io/wener/${IMAGE_NAME}:${node_version}",
    "quay.io/wener/${IMAGE_NAME}:${node_version}",
    "ghcr.io/wenerme/dockerfiles/${IMAGE_NAME}:${node_version}",
    "docker.io/wener/${IMAGE_NAME}:${node_version}-r${REV}",
    "quay.io/wener/${IMAGE_NAME}:${node_version}-r${REV}",
    "ghcr.io/wenerme/dockerfiles/${IMAGE_NAME}:${node_version}-r${REV}",
    "docker.io/wener/${IMAGE_NAME}:${node_version}-alpine-${alpine_version}-r${REV}",
    "quay.io/wener/${IMAGE_NAME}:${node_version}-alpine-${alpine_version}-r${REV}",
    "ghcr.io/wenerme/dockerfiles/${IMAGE_NAME}:${node_version}-alpine-${alpine_version}-r${REV}",
    notequal("latest", name) ? "docker.io/wener/${IMAGE_NAME}:${name}-alpine-${alpine_version}-r${REV}" : "",
    notequal("latest", name) ? "quay.io/wener/${IMAGE_NAME}:${name}-alpine-${alpine_version}-r${REV}" : "",
    notequal("latest", name) ? "ghcr.io/wenerme/dockerfiles/${IMAGE_NAME}:${name}-alpine-${alpine_version}-r${REV}" : "",
  ]))
}
