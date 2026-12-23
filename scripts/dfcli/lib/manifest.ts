import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { YAML } from 'bun';
import { capture, lastErrorLine, run } from './repo.ts';

export type VersionScheme = 'alpine' | 'app' | 'app-alpine' | 'apk-alpine' | 'versioned' | 'versioned-alpine';
type VersionField = 'app' | 'alpine' | 'revision';
export interface Dependency {
  image?: string;
  variant?: string;
  ref?: string;
  context: string;
  arg?: string;
}
/** Where newer application versions come from; exactly one source is set. */
export interface Track {
  /** Alpine package in the variant's Alpine branch (main or community); both architectures must agree. */
  apk?: string;
  /** GitHub repository whose latest release tag is the version, e.g. fatedier/frp. */
  github?: string;
  /** Node.js major line, resolved from the unofficial musl builds that node-builder downloads. */
  nodejs?: string;
  /** Docker Hub image whose tags carry the version, e.g. debian (official) or oven/bun. */
  docker?: string;
  /** docker only: the version must start with this, e.g. "13." keeps Debian on trixie. */
  prefix?: string;
  /** docker only: tag suffix after the version, e.g. "-alpine". */
  suffix?: string;
  /** apk only: keep the -rN package release in the version (default true). */
  pkgrel?: boolean;
}

export interface ManifestVariant {
  name: string;
  build: {
    dir: string; target: string; variables: Partial<Record<VersionField, string>>; prepare?: string;
    /**
     * Build each platform on a runner of that architecture instead of QEMU, then merge the digests.
     * For images too heavy to emulate (Rust/C++ toolchains); they may not depend on or be depended on by
     * other manifest images, because each runner only holds its own platform.
     */
    native?: boolean;
    /** native only: script in build.dir run as `bash <test> <image-ref>` against each platform build before it is used. */
    test?: string;
  };
  version: { scheme: VersionScheme; app?: string; alpine?: string; revision: number };
  base?: Dependency;
  inputs: Dependency[];
  /** Moving tags such as "8.4" or "8.4-alpine-${alpine}", repointed to the canonical tag after each publish. */
  aliases?: string[];
  track?: Track;
  /** Attach new names to an existing image only for this exact release. */
  retag?: { tag: string; digest: string };
}
export interface ImageManifest {
  schema: 1;
  registry: string;
  source: string;
  images: { name: string; variants: ManifestVariant[] }[];
}
export interface Release extends ManifestVariant {
  id: string;
  image: string;
  alpine?: string;
  tag: string;
  /** Registry repository without tag, e.g. ghcr.io/wenerme/dockerfiles/php. */
  repository: string;
  ref: string;
  /** Resolved alias tags; they never end in -rN, which is reserved for canonical tags. */
  aliasTags: string[];
  /** The actual Alpine base's version and build revision, if known. */
  alpineBaseTag?: string;
  /** An additional immutable name that includes the Alpine base tag. */
  alpineTag?: string;
  source: string;
  dependencies: string[];
}
export interface BakeTarget {
  context?: string;
  dockerfile?: string;
  platforms?: string[];
  args?: Record<string, string>;
  contexts?: Record<string, string>;
  tags?: string[];
  [key: string]: unknown;
}
export interface BakePrint {
  group?: Record<string, { targets: string[] }>;
  target?: Record<string, BakeTarget>;
}
export type Publication = {
  state: 'unchecked' | 'published' | 'missing' | 'inaccessible' | 'error';
  digest?: string;
  detail?: string;
};
export const regionStart = '<!-- BEGIN GENERATED IMAGES -->';
export const regionEnd = '<!-- END GENERATED IMAGES -->';

function object(value: unknown, label: string, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}: expected mapping`);
  const result = value as Record<string, unknown>;
  for (const key of Object.keys(result)) {
    if (!keys.includes(key)) throw new Error(`${label}: unknown field ${key}`);
  }
  return result;
}

function list(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value) || !value.length) throw new Error(`${label}: expected nonempty list`);
  return value;
}

function text(value: unknown, label: string, pattern?: RegExp): string {
  if (typeof value !== 'string' || !value || (pattern && !pattern.test(value))) {
    throw new Error(`${label}: invalid string ${JSON.stringify(value)}`);
  }
  return value;
}

const slug = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const templateField = /\$\{(?!alpine\}|app\})/;
// Aliases may also float on the Alpine minor branch, e.g. ${alpine_minor}-workspace -> 3.24-workspace.
const aliasField = /\$\{(?!alpine\}|alpine_minor\}|app\})/;
const tagPattern = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
const alpineVersion = /^\d+\.\d+\.\d+$/;
const appVersion = /^[0-9][a-zA-Z0-9_.-]*$/;
const apkVersion = /^(\d+\.\d+\.\d+)-r\d+$/;
const sha256Digest = /^sha256:[a-f0-9]{64}$/;
const qualifiedVersion = (scheme: VersionScheme) => scheme === 'apk-alpine' || scheme === 'versioned-alpine';
const versioned = (scheme: VersionScheme) => scheme === 'versioned' || qualifiedVersion(scheme);

function dependency(value: unknown, label: string): Dependency {
  const item = object(value, label, ['image', 'variant', 'ref', 'context', 'arg']);
  const arg = item.arg === undefined ? undefined : text(item.arg, `${label}.arg`, /^[A-Z][A-Z0-9_]*$/);
  const context = text(item.context, `${label}.context`);
  if (templateField.test(context) || /[\s|`]/.test(context)) {
    throw new Error(`${label}.context: only \${alpine} and \${app} substitutions are supported`);
  }
  if (item.ref !== undefined) {
    if (item.image !== undefined || item.variant !== undefined) throw new Error(`${label}: use ref or image/variant`);
    const ref = text(item.ref, `${label}.ref`, /^[a-zA-Z0-9_./:@${}-]+$/);
    if (templateField.test(ref) || /[{}]/.test(ref.replace(/\$\{(?:alpine|app)\}/g, ''))) {
      throw new Error(`${label}.ref: only \${alpine} and \${app} substitutions are supported`);
    }
    return { ref, context, arg };
  }
  return {
    image: text(item.image, `${label}.image`, slug),
    variant: text(item.variant ?? 'default', `${label}.variant`, slug),
    context,
    arg,
  };
}

function track(value: unknown, label: string, scheme: string): Track {
  const item = object(value, label, ['apk', 'github', 'nodejs', 'docker', 'pkgrel', 'prefix', 'suffix']);
  const sources = (['apk', 'github', 'nodejs', 'docker'] as const).filter((key) => item[key] !== undefined);
  if (sources.length !== 1) throw new Error(`${label}: set exactly one of apk, github, nodejs, docker`);
  if (scheme === 'alpine') throw new Error(`${label}: alpine scheme has no app version to track`);
  const result: Track = {};
  if (item.apk !== undefined) result.apk = text(item.apk, `${label}.apk`, /^[a-z0-9][a-z0-9_.+-]*$/);
  if (item.github !== undefined) result.github = text(item.github, `${label}.github`, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
  if (item.nodejs !== undefined) result.nodejs = text(String(item.nodejs), `${label}.nodejs`, /^\d+$/);
  if (item.docker !== undefined) result.docker = text(item.docker, `${label}.docker`, /^[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)?$/);
  for (const key of ['prefix', 'suffix'] as const) {
    if (item[key] === undefined) continue;
    if (!result.docker) throw new Error(`${label}.${key}: docker only`);
    result[key] = text(item[key], `${label}.${key}`, /^[A-Za-z0-9_.-]+$/);
  }
  if (item.pkgrel !== undefined) {
    if (typeof item.pkgrel !== 'boolean' || !result.apk) throw new Error(`${label}.pkgrel: boolean, apk only`);
    result.pkgrel = item.pkgrel;
  }
  return result;
}

export function parseManifest(source: string): ImageManifest {
  const config = object(YAML.parse(source), 'manifest', ['schema', 'registry', 'source', 'images']);
  if (config.schema !== 1) throw new Error('manifest.schema: expected 1');
  const registry = text(config.registry, 'manifest.registry', /^ghcr\.io\/[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/);
  const repository = text(config.source, 'manifest.source', /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
  const images = list(config.images, 'manifest.images').map((rawImage) => {
    const image = object(rawImage, 'image', ['name', 'variants']);
    const name = text(image.name, 'image.name', slug);
    const variants = list(image.variants, `${name}.variants`).map((rawVariant): ManifestVariant => {
      const label = `${name}.variant`;
      const variant = object(rawVariant, label, ['name', 'build', 'version', 'base', 'inputs', 'aliases', 'track', 'retag']);
      const build = object(variant.build, `${label}.build`, ['dir', 'target', 'variables', 'prepare', 'native', 'test']);
      const prepare = build.prepare === undefined ? undefined : text(build.prepare, `${label}.build.prepare`, /^[a-z][a-z0-9_-]*$/);
      if (prepare && ['push', 'build', 'load', 'print', 'info'].includes(prepare)) {
        throw new Error(`${label}.build.prepare: ${prepare} is a Bake action, not a preparation step`);
      }
      const dir = text(build.dir, `${label}.build.dir`);
      if (path.isAbsolute(dir) || dir.split(/[\\/]/).includes('..') || !/^[a-zA-Z0-9_./-]+$/.test(dir)) {
        throw new Error(`${label}.build.dir: expected repository-relative directory`);
      }
      const variables = object(build.variables, `${label}.build.variables`, ['app', 'alpine', 'revision']);
      const bindings: Partial<Record<VersionField, string>> = {};
      for (const [field, value] of Object.entries(variables)) {
        bindings[field as VersionField] = text(value, `${label}.build.variables.${field}`, /^[A-Z][A-Z0-9_]*$/);
      }
      if (new Set(Object.values(bindings)).size !== Object.keys(bindings).length) {
        throw new Error(`${label}.build.variables: duplicate variable binding`);
      }
      const version = object(variant.version, `${label}.version`, ['scheme', 'app', 'alpine', 'revision']);
      const scheme = text(version.scheme, `${label}.version.scheme`) as VersionScheme;
      if (!['alpine', 'app', 'app-alpine', 'apk-alpine', 'versioned', 'versioned-alpine'].includes(scheme)) throw new Error(`${label}: invalid version scheme ${scheme}`);
      if (!Number.isSafeInteger(version.revision) || (version.revision as number) < 0) {
        throw new Error(`${label}.version.revision: expected nonnegative integer`);
      }
      const app = version.app === undefined ? undefined : text(version.app, `${label}.version.app`, appVersion);
      const alpine = version.alpine === undefined ? undefined : text(version.alpine, `${label}.version.alpine`, alpineVersion);
      if (scheme !== 'alpine' && !app) throw new Error(`${label}: app version is required`);
      if (scheme === 'alpine' && app) throw new Error(`${label}: alpine scheme does not use app version`);
      if (!bindings.revision || (scheme !== 'alpine' && !bindings.app)) throw new Error(`${label}: missing version variable binding`);
      if (variant.inputs !== undefined && !Array.isArray(variant.inputs)) throw new Error(`${label}.inputs: expected list`);
      const aliases = variant.aliases === undefined ? [] : list(variant.aliases, `${label}.aliases`).map((alias) => {
        const value = text(alias, `${label}.aliases`, /^[A-Za-z0-9_.${}-]+$/);
        if (aliasField.test(value)) throw new Error(`${label}.aliases: only \${alpine}, \${alpine_minor} and \${app} substitutions are supported`);
        return value;
      });
      if (build.native !== undefined && typeof build.native !== 'boolean') throw new Error(`${label}.build.native: expected boolean`);
      const test = build.test === undefined ? undefined : text(build.test, `${label}.build.test`, /^[A-Za-z0-9_-][A-Za-z0-9_./-]*\.sh$/);
      if (test && (!build.native || test.split('/').includes('..'))) throw new Error(`${label}.build.test: native builds only, inside build.dir`);
      const retag = variant.retag === undefined ? undefined : object(variant.retag, `${label}.retag`, ['tag', 'digest']);
      if (retag && (!versioned(scheme) || build.native)) throw new Error(`${label}.retag: non-native versioned releases only`);
      return {
        name: text(variant.name, `${label}.name`, slug),
        build: {
          dir, target: text(build.target, `${label}.build.target`, /^[a-zA-Z0-9_.-]+$/), variables: bindings, prepare,
          ...(build.native ? { native: true } : {}), ...(test ? { test } : {}),
        },
        version: { scheme, app, alpine, revision: version.revision as number },
        base: variant.base === undefined ? undefined : dependency(variant.base, `${label}.base`),
        inputs: (variant.inputs as unknown[] | undefined ?? []).map((item) => dependency(item, `${label}.inputs`)),
        aliases,
        ...(variant.track === undefined ? {} : { track: track(variant.track, `${label}.track`, scheme) }),
        ...(retag && { retag: {
          tag: text(retag.tag, `${label}.retag.tag`, qualifiedVersion(scheme)
            ? /^\d+\.\d+\.\d+-r\d+-alpine-\d+\.\d+\.\d+-r\d+$/ : apkVersion),
          digest: text(retag.digest, `${label}.retag.digest`, sha256Digest),
        } }),
      };
    });
    return { name, variants };
  });
  if (new Set(images.map((image) => image.name)).size !== images.length) throw new Error('duplicate image name');
  return { schema: 1, registry, source: repository, images };
}

function internalId(dep: Dependency): string | undefined {
  return dep.image ? `${dep.image}.${dep.variant}` : undefined;
}

export function resolveManifest(manifest: ImageManifest): Release[] {
  const variants = new Map<string, ManifestVariant & { image: string }>();
  for (const image of manifest.images) {
    for (const variant of image.variants) {
      const id = `${image.name}.${variant.name}`;
      if (variants.has(id)) throw new Error(`duplicate variant ${id}`);
      variants.set(id, { ...variant, image: image.name });
    }
  }
  const resolved = new Map<string, Release>();
  const visiting: string[] = [];
  const visit = (id: string): Release => {
    const existing = resolved.get(id);
    if (existing) return existing;
    if (visiting.includes(id)) throw new Error(`dependency cycle: ${[...visiting, id].join(' -> ')}`);
    const variant = variants.get(id);
    if (!variant) throw new Error(`unknown dependency ${id}`);
    visiting.push(id);
    const dependencies = [...new Set([variant.base, ...variant.inputs].filter((dep): dep is Dependency => Boolean(dep)).map(internalId).filter((dep): dep is string => Boolean(dep)))];
    if (variant.build.native && dependencies.length) throw new Error(`${id}: native builds cannot depend on manifest images (${dependencies.join(', ')})`);
    for (const dep of dependencies) {
      if (variants.get(dep)?.build.native) throw new Error(`${id}: depends on native build ${dep}`);
      visit(dep);
    }
    const baseId = variant.base && internalId(variant.base);
    const parent = baseId ? resolved.get(baseId) : undefined;
    const inheritedAlpine = parent?.alpine;
    const alpine = variant.version.alpine ?? inheritedAlpine;
    if (variant.version.alpine && inheritedAlpine && variant.version.alpine !== inheritedAlpine) {
      throw new Error(`${id}: Alpine version conflicts with base ${baseId}`);
    }
    if (variant.version.scheme !== 'app' && variant.version.scheme !== 'versioned' && !alpine) {
      throw new Error(`${id}: missing Alpine version or inheritable base`);
    }
    if (alpine && !variant.build.variables.alpine) throw new Error(`${id}: missing Alpine variable binding`);
    const aliasTags = (variant.aliases ?? []).map((template) => {
      const alias = template.replace(/\$\{(alpine_minor|alpine|app)\}/g, (_, field: string) => {
        const value = field === 'app' ? variant.version.app : field === 'alpine_minor' ? alpine?.split('.').slice(0, 2).join('.') : alpine;
        if (!value) throw new Error(`${id}: alias ${template} requires ${field}`);
        return value;
      });
      if (!tagPattern.test(alias) || /-r\d+$/.test(alias)) throw new Error(`${id}: invalid alias ${alias}; -rN is reserved for canonical tags`);
      return alias;
    });
    const repository = `${manifest.registry}/${variant.image}`;
    // External parent refs may follow the variant's own version, e.g. docker.io/library/debian:${app}.
    const expandRef = (dep: Dependency): Dependency => dep.ref ? { ...dep, ref: dep.ref.replace(/\$\{(alpine|app)\}/g, (_, field: string) => {
      const value = field === 'alpine' ? alpine : variant.version.app;
      if (!value) throw new Error(`${id}: parent ref ${dep.ref} requires ${field}`);
      return value;
    }) } : dep;
    const base = variant.base && expandRef(variant.base);
    const { scheme, app, revision } = variant.version;
    const externalTag = /(?:^|\/)base:(\d+\.\d+\.\d+-r\d+)@sha256:[a-f0-9]{64}$/.exec(base?.ref ?? '')?.[1];
    const alpineBaseTag = parent?.alpineBaseTag ?? externalTag
      ?? (scheme === 'alpine' && !base && variant.name === 'default' ? `${alpine}-r${revision}` : undefined);
    let tag: string;
    let alpineTag: string | undefined;
    if (versioned(scheme)) {
      // app still pins the APK install; the public revision comes only from version.revision.
      const upstream = apkVersion.exec(app ?? '')?.[1] ?? (scheme !== 'apk-alpine' && alpineVersion.test(app ?? '') ? app : undefined);
      if (!upstream) throw new Error(`${id}: ${scheme} requires an app pin ${scheme === 'apk-alpine' ? 'X.Y.Z-rN' : 'X.Y.Z or X.Y.Z-rN'}`);
      tag = `${upstream}-r${revision}`;
      if (qualifiedVersion(scheme)) {
        if (!alpineBaseTag || !alpineBaseTag.startsWith(`${alpine}-r`)) {
          throw new Error(`${id}: ${scheme} requires a versioned Alpine base matching ${alpine} (pin external bases by digest)`);
        }
        alpineTag = `${tag}-alpine-${alpineBaseTag}`;
      }
    } else {
      const identity = scheme === 'alpine' ? alpine : scheme === 'app' ? app : `${app}-alpine-${alpine}`;
      const prefix = variant.name === 'default' ? '' : `${variant.name}-`;
      tag = `${prefix}${identity}-r${revision}`;
    }
    if (tag.length > 128 || (alpineTag && alpineTag.length > 128)) throw new Error(`${id}: tag exceeds 128 characters`);
    const release: Release = {
      ...variant, base, inputs: variant.inputs.map(expandRef),
      id, alpine, tag, repository, ref: `${repository}:${tag}`, aliasTags, source: manifest.source, dependencies,
      ...(alpineBaseTag && { alpineBaseTag }), ...(alpineTag && { alpineTag }),
    };
    resolved.set(id, release);
    visiting.pop();
    return release;
  };
  for (const id of variants.keys()) visit(id);
  const releases = [...resolved.values()];
  const refs = releases.flatMap((release) => releaseTags(release).map(({ tag }) => `${release.repository}:${tag}`));
  if (new Set(refs).size !== refs.length) throw new Error('canonical or alias tag collision');
  return releases;
}

export function loadReleases(root: string, file = 'manifest.yaml'): Release[] {
  return resolveManifest(parseManifest(readFileSync(path.resolve(root, file), 'utf8')));
}

export function selectRelease(releases: Release[], selector: string): Release {
  const matches = releases.filter((release) => release.id === selector || release.image === selector);
  if (matches.length !== 1) throw new Error(matches.length ? `ambiguous image ${selector}; use image.variant` : `unknown image ${selector}`);
  return matches[0];
}

/** Selectors are image or image.variant IDs only; option-like input such as --push is rejected. */
export function validateSelectors(selectors: string[]) {
  for (const selector of selectors) {
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(selector)) throw new Error(`invalid image selector ${JSON.stringify(selector)}`);
  }
}

/** Releases matching image or image.variant selectors, without dependencies. */
export function matchReleases(releases: Release[], selectors: string[]): Release[] {
  const ids = new Set(selectors.flatMap((selector) => {
    const matches = releases.filter((release) => release.image === selector || release.id === selector);
    if (!matches.length) throw new Error(`unknown image ${selector}`);
    return matches.map((release) => release.id);
  }));
  return releases.filter((release) => ids.has(release.id));
}

export function planReleases(releases: Release[], selectors: string[]): Release[] {
  if (!selectors.length) return releases;
  const affected = new Set(matchReleases(releases, selectors).map((release) => release.id));
  for (const release of releases) {
    if (release.dependencies.some((id) => affected.has(id))) affected.add(release.id);
  }
  const needed = new Set(affected);
  for (const release of [...releases].reverse()) {
    if (needed.has(release.id)) for (const dep of release.dependencies) needed.add(dep);
  }
  return releases.filter((release) => needed.has(release.id));
}

export function versionVariables(release: Release): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [field, variable] of Object.entries(release.build.variables)) {
    const value = field === 'alpine' ? release.alpine : field === 'app' ? release.version.app : release.version.revision;
    if (value === undefined) throw new Error(`${release.id}: missing value for ${field}`);
    result[variable] = String(value);
  }
  if (release.alpine) result.ALPINE_VERSION = release.alpine.split('.').slice(0, 2).join('.');
  return result;
}

export async function inspectBake(root: string, release: Release): Promise<BakePrint> {
  const dir = path.resolve(root, release.build.dir);
  for (const file of ['Makefile', 'docker-bake.hcl']) {
    if (!existsSync(path.join(dir, file))) throw new Error(`${release.id}: missing ${release.build.dir}/${file}`);
  }
  const args = Object.entries(versionVariables(release)).map(([key, value]) => `${key}=${value}`);
  // Make echoes nothing with -s; BuildKit progress goes to stderr, so stdout is the Bake JSON.
  const result = await capture(['make', '-s', '--no-print-directory', ...args,
    `DOCKER_BUILD_BAKE=docker buildx bake ${release.build.target}`, 'print'], { cwd: dir, timeoutMs: 30_000 });
  if (result.timedOut) throw new Error(`${release.id}: make print timed out after 30s`);
  if (result.exitCode !== 0) {
    const detail = lastErrorLine(result.stderr);
    throw new Error(`${release.id}: make print failed${detail ? `: ${detail}` : ''}`);
  }
  const bake = JSON.parse(result.stdout) as BakePrint;
  const target = bake.target?.[release.build.target];
  if (!target) throw new Error(`${release.id}: Bake target ${release.build.target} not found`);
  const context = target.context ?? '.';
  if (!existsSync(path.resolve(dir, context, target.dockerfile ?? 'Dockerfile'))) {
    throw new Error(`${release.id}: target Dockerfile not found`);
  }
  return bake;
}

export interface BakeOptions {
  platforms?: string[];
  revision?: string;
  /** Push target instead of the canonical GHCR ref (verification builds). */
  ref?: string;
  /** Internal dependency ID -> image ref, for parents built earlier in the same verification run. */
  dependencyRefs?: Map<string, string>;
  /** Push by digest only (native per-platform builds); the canonical tag is written when the digests are merged. */
  byDigest?: boolean;
}

export function generatedBake(bake: BakePrint, release: Release, releases: Release[], options: BakeOptions = {}): BakePrint {
  const source = bake.target?.[release.build.target];
  if (!source) throw new Error(`${release.id}: Bake target not found`);
  const contexts = { ...source.contexts };
  const args = { ...source.args, ...versionVariables(release) };
  for (const dep of [release.base, ...release.inputs].filter((item): item is Dependency => Boolean(item))) {
    const key = dep.context.replace(/\$\{(alpine|app)\}/g, (_, field: string) => {
      const value = field === 'alpine' ? release.alpine : release.version.app;
      if (!value) throw new Error(`${release.id}: context requires ${field}`);
      return value;
    });
    const id = internalId(dep);
    const ref = dep.ref ?? (id && options.dependencyRefs?.get(id)) ?? releases.find((item) => item.id === id)?.ref;
    if (!ref) throw new Error(`${release.id}: dependency ref not resolved`);
    contexts[key] = `docker-image://${ref}`;
    if (dep.arg) args[dep.arg] = key;
  }
  if (options.revision !== undefined && !/^[a-f0-9]{7,40}$/.test(options.revision)) {
    throw new Error(`${release.id}: invalid source revision`);
  }
  const labels: Record<string, string> = {
    ...(source.labels as Record<string, string> | undefined),
    'org.opencontainers.image.source': release.source,
    'org.opencontainers.image.version': release.tag,
    ...(options.revision ? { 'org.opencontainers.image.revision': options.revision } : {}),
  };
  const ref = options.ref ?? release.ref;
  return {
    group: { default: { targets: [release.build.target] } },
    target: { [release.build.target]: {
      ...source,
      args,
      contexts,
      labels,
      ...(options.byDigest
        ? { tags: [], output: [`type=image,name=${ref.slice(0, ref.lastIndexOf(':'))},push-by-digest=true,name-canonical=true,push=true`] }
        : { tags: [ref] }),
      ...(options.platforms?.length ? { platforms: options.platforms } : {}),
    } },
  };
}

const platformPattern = /^linux\/(?:amd64|arm64|386|arm\/v[67]|ppc64le|s390x|riscv64)$/;

export function parsePlatforms(value: string | undefined): string[] | undefined {
  if (!value?.trim()) return undefined;
  const platforms = [...new Set(value.split(',').map((item) => item.trim()).filter(Boolean))];
  for (const platform of platforms) {
    if (!platformPattern.test(platform)) throw new Error(`unsupported platform ${platform}`);
  }
  return platforms;
}

/**
 * Verification builds push to a throwaway registry on the runner, never to a shared one.
 * Only loopback addresses are accepted, so a typo cannot redirect images elsewhere.
 */
export function parseLocalRegistry(value: string): string {
  if (!/^(?:localhost|127\.0\.0\.1):\d{2,5}$/.test(value)) throw new Error(`verify registry must be localhost:<port>, got ${value}`);
  return value;
}

/** Rewrite a canonical ref onto the local registry, keeping repository path and tag. */
export function localRef(ref: string, registry: string): string {
  const slash = ref.indexOf('/');
  if (slash < 0) throw new Error(`invalid image ref ${ref}`);
  return `${registry}${ref.slice(slash)}`;
}

/** Canonical tag, optional immutable Alpine-qualified tag, then moving aliases. */
export function releaseTags(release: Release): { tag: string; immutable: boolean }[] {
  return [
    { tag: release.tag, immutable: true },
    ...(release.alpineTag ? [{ tag: release.alpineTag, immutable: true }] : []),
    ...release.aliasTags.map((tag) => ({ tag, immutable: false })),
  ];
}

/** Target namespace for copies outside GHCR, e.g. docker.io/wener or quay.io/wener. */
export function parseNamespace(value: string): string {
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?\/[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(value)) {
    throw new Error(`target must be <registry>/<namespace>, e.g. docker.io/wener; got ${value}`);
  }
  return value;
}

export interface TagSync { ref: string; digest: string; action: 'current' | 'updated' | 'would update' }
export interface TagTarget { ref: string; immutable: boolean }

/** Before writing anything, require every target to be readable or missing and protect fixed names. */
export function tagsToCopy(digest: string, states: (TagTarget & { publication: Publication })[]): string[] {
  return states.flatMap(({ ref, immutable, publication }) => {
    if (publication.state !== 'published' && publication.state !== 'missing') {
      throw new Error(`${ref}: ${publication.detail ?? `registry state ${publication.state}`}`);
    }
    if (publication.digest === digest) return [];
    if (immutable && publication.state === 'published') {
      throw new Error(`${ref}: immutable tag points at ${publication.digest}, expected ${digest}`);
    }
    return [ref];
  });
}

/**
 * Point every target tag at `repository@digest`. Tags already on that digest are left alone.
 * imagetools copies the index unchanged, so targets end up with the same digest; this is verified after writing.
 * Unknown registry state stops the sync instead of overwriting a tag that might be fine.
 */
export async function syncTags(repository: string, digest: string, targets: TagTarget[], write: boolean): Promise<TagSync[]> {
  const states = await Promise.all(targets.map(async (target) => ({ ...target, publication: await inspectPublication(target.ref) })));
  const stale = tagsToCopy(digest, states);
  if (write && stale.length) {
    await run(['docker', 'buildx', 'imagetools', 'create', '--prefer-index=false', ...stale.flatMap((ref) => ['--tag', ref]), `${repository}@${digest}`], {
      timeoutMs: 60 * 60_000,
    });
    for (const ref of stale) {
      const written = await inspectPublication(ref);
      if (written.digest !== digest) throw new Error(`${ref}: expected ${digest}, registry reports ${written.digest ?? written.state}`);
    }
  }
  return states.map(({ ref, publication }) => ({
    ref, digest, action: publication.digest === digest ? 'current' : write ? 'updated' : 'would update',
  }));
}

/**
 * Verification runs without registry credentials. GHCR answers an anonymous query for a package that does not
 * exist yet with "unauthorized" instead of 404; since every package is public, that means "not published yet".
 * Publishing is logged in and keeps the strict interpretation.
 */
export function anonymousPublication(publication: Publication): Publication {
  return publication.state === 'inaccessible' ? { state: 'missing' } : publication;
}

/** Missing tags are built; existing canonical tags are immutable; unknown registry state stops publishing. */
export function publishAction(publication: Publication): 'build' | 'skip' {
  if (publication.state === 'missing') return 'build';
  if (publication.state === 'published') return 'skip';
  throw new Error(publication.detail ?? `registry state ${publication.state}; refusing to publish`);
}

/** Bake resolves relative local contexts from the working directory; pin them before writing a temporary file. */
export function executionBake(bake: BakePrint, dir: string): BakePrint {
  const copy = structuredClone(bake);
  for (const target of Object.values(copy.target ?? {})) {
    target.context = path.resolve(dir, target.context ?? '.');
    for (const [key, value] of Object.entries(target.contexts ?? {})) {
      if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && !value.startsWith('target:')) {
        target.contexts![key] = path.resolve(dir, value);
      }
    }
  }
  return copy;
}

// Build logs go to stderr so stdout stays a clean result table.
export async function prepareBuild(root: string, release: Release) {
  if (!release.build.prepare) return;
  const args = Object.entries(versionVariables(release)).map(([key, value]) => `${key}=${value}`);
  await run(['make', '--no-print-directory', ...args, release.build.prepare], {
    cwd: path.resolve(root, release.build.dir), timeoutMs: 30 * 60_000,
  });
}

export async function pushBake(root: string, release: Release, bake: BakePrint, byDigest = false): Promise<string | undefined> {
  const dir = path.resolve(root, release.build.dir);
  const temp = mkdtempSync(path.join(tmpdir(), 'dockerfiles-bake-'));
  try {
    const file = path.join(temp, 'docker-bake.json');
    const metadata = path.join(temp, 'metadata.json');
    writeFileSync(file, JSON.stringify(executionBake(bake, dir), null, 2));
    // --push would replace the push-by-digest output, which already pushes.
    await run(['docker', 'buildx', 'bake', '--file', file, '--metadata-file', metadata, ...(byDigest ? [] : ['--push']), release.build.target], {
      cwd: dir, timeoutMs: 5 * 60 * 60_000,
    });
    if (!byDigest) return undefined;
    const digest = (JSON.parse(readFileSync(metadata, 'utf8')) as Record<string, Record<string, unknown>>)[release.build.target]?.['containerimage.digest'];
    if (typeof digest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(digest)) throw new Error(`${release.id}: build metadata has no image digest`);
    return digest;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** Platform of the Docker daemon, e.g. linux/arm64; native builds refuse to run emulated. */
export async function hostPlatform(): Promise<string> {
  const result = await capture(['docker', 'version', '--format', '{{.Server.Os}}/{{.Server.Arch}}'], { timeoutMs: 30_000 });
  if (result.exitCode !== 0) throw new Error(`docker version failed: ${lastErrorLine(result.stderr) ?? result.exitCode}`);
  return result.stdout.trim();
}

/** Digest file name for one platform of a native build, e.g. postgres.default@linux-arm64. */
export function digestFileName(release: Release, platform: string): string {
  return `${release.id}@${platform.replaceAll('/', '-')}`;
}

/** Run a native build's test script against one platform image; build logs and test output go to stderr. */
export async function testRelease(root: string, release: Release, ref: string) {
  if (!release.build.test) return;
  await run(['bash', release.build.test, ref], { cwd: path.resolve(root, release.build.dir), timeoutMs: 30 * 60_000 });
}

/** Join per-platform digests into the canonical multi-platform tag. */
export async function mergeDigests(release: Release, digests: string[]): Promise<string> {
  await run(['docker', 'buildx', 'imagetools', 'create', '--tag', release.ref,
    ...digests.map((digest) => `${release.repository}@${digest}`)], { timeoutMs: 30 * 60_000 });
  const merged = await inspectPublication(release.ref);
  if (merged.state !== 'published') throw new Error(`merged but ${release.ref} reports ${merged.state}`);
  return merged.digest!;
}

export function registryFailure(message: string): Publication {
  if (/unauthorized|denied|forbidden|insufficient_scope|authentication required|\b40[13]\b/i.test(message)) {
    return { state: 'inaccessible', detail: 'registry authentication or permission required' };
  }
  if (/manifest[ _]unknown|name[ _]unknown|no such manifest|not found|\b404\b/i.test(message)) return { state: 'missing' };
  return { state: 'error', detail: 'registry query failed; image existence is unknown' };
}

export async function inspectPublication(ref: string): Promise<Publication> {
  const result = await capture(['docker', 'buildx', 'imagetools', 'inspect', '--format', '{{json .}}', ref], { timeoutMs: 25_000 });
  if (result.timedOut || result.exitCode === 127) return { state: 'error', detail: 'registry command unavailable or timed out' };
  if (result.exitCode !== 0) return registryFailure(result.stderr);
  try {
    const digest = JSON.parse(result.stdout)?.manifest?.digest;
    if (typeof digest === 'string' && /^sha256:[a-f0-9]{64}$/.test(digest)) return { state: 'published', digest };
  } catch {
    // fall through: unparsable output means the state is unknown
  }
  return { state: 'error', detail: 'registry returned no manifest digest' };
}

export function graph(releases: Release[]): string {
  const ids = new Map(releases.map((release, index) => [release.id, `i${index}`]));
  const lines = ['flowchart LR'];
  for (const release of releases) lines.push(`    ${ids.get(release.id)}["${release.id}<br/>${release.tag}"]`);
  for (const release of releases) {
    for (const dep of release.dependencies) lines.push(`    ${ids.get(dep)} --> ${ids.get(release.id)}`);
  }
  return lines.join('\n');
}

export function replaceReadmeRegion(source: string, body: string): string {
  const count = (marker: string) => source.split(marker).length - 1;
  if (count(regionStart) !== 1 || count(regionEnd) !== 1 || source.indexOf(regionStart) > source.indexOf(regionEnd)) {
    throw new Error('README must contain exactly one ordered GENERATED IMAGES region');
  }
  return source.slice(0, source.indexOf(regionStart) + regionStart.length)
    + `\n\n${body.trim()}\n\n` + source.slice(source.indexOf(regionEnd));
}
