# Node.js Builder

Node.js on the repository's Alpine base, with npm, pnpm, Yarn Classic, Bun, Biome, full ICU, and system build tools. Published for amd64 and arm64.

| Node release line | Tag |
|---|---|
| 26 LTS | `wener/node-builder:26` |
| 24 LTS | `wener/node-builder:24.24.0-r1` |

Pin a fixed tag from the [image index](../README.md#managed-images) for reproducible builds. For example, `26.15.1-r0` and `26.15.1-r0-alpine-3.25.1-r1` pin the same build. The first revision belongs to the builder; the last belongs to its Alpine base. Existing fixed Node 24 tags remain available.
