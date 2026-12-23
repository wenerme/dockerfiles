import { describe, expect, test } from 'bun:test';
import { root } from './repo.ts';
import {
  anonymousPublication, digestFileName, executionBake, generatedBake, loadReleases, localRef, parseLocalRegistry, parseManifest, parseNamespace, parsePlatforms, planReleases, publishAction, regionEnd, regionStart,
  registryFailure, releaseTags, replaceReadmeRegion, resolveManifest, selectRelease, tagsToCopy, validateSelectors, versionVariables, type ImageManifest,
} from './manifest.ts';

function sample(): ImageManifest {
  return {
    schema: 1, registry: 'ghcr.io/wenerme/dockerfiles', source: 'https://github.com/wenerme/dockerfiles', images: [
      { name: 'base', variants: [{ name: 'default', build: { dir: 'base/base', target: 'base', variables: { alpine: 'ALPINE_RELEASE', revision: 'REV' } }, version: { scheme: 'alpine', alpine: '3.24.1', revision: 2 }, inputs: [] }] },
      { name: 'agent', variants: [{ name: 'default', build: { dir: 'agent', target: 'agent', variables: { alpine: 'ALPINE_RELEASE', revision: 'REV' } }, base: { image: 'base', variant: 'default', context: 'wener/base:${alpine}' }, version: { scheme: 'alpine', revision: 7 }, inputs: [] }] },
      { name: 'app', variants: [{ name: 'default', build: { dir: 'app', target: 'app', variables: { app: 'VERSION', alpine: 'ALPINE_RELEASE', revision: 'REV' } }, base: { image: 'base', variant: 'default', context: 'wener/base:${alpine}' }, version: { scheme: 'app', app: '5.0.0', revision: 3 }, inputs: [] }] },
      { name: 'builder', variants: [{ name: 'default', build: { dir: 'builder', target: 'builder', variables: { app: 'VERSION', alpine: 'ALPINE_RELEASE', revision: 'REV' } }, base: { image: 'base', variant: 'default', context: 'wener/base:${alpine}' }, version: { scheme: 'app-alpine', app: '5.0.0', revision: 4 }, inputs: [] }] },
    ],
  };
}

describe('version and dependency resolution', () => {
  test('three canonical schemes inherit Alpine while preserving independent revisions', () => {
    const releases = resolveManifest(sample());
    expect(releases.map((release) => release.tag)).toEqual(['3.24.1-r2', '3.24.1-r7', '5.0.0-r3', '5.0.0-alpine-3.24.1-r4']);
    expect(releases.every((release) => release.alpine === '3.24.1')).toBe(true);
  });

  test('upstream Alpine changes propagate to targets and variables, not the app identity', () => {
    const manifest = sample();
    manifest.images[0].variants[0].version.alpine = '3.24.2';
    const releases = resolveManifest(manifest);
    expect(selectRelease(releases, 'agent').tag).toBe('3.24.2-r7');
    expect(selectRelease(releases, 'app').tag).toBe('5.0.0-r3');
    expect(selectRelease(releases, 'builder').tag).toBe('5.0.0-alpine-3.24.2-r4');
    expect(versionVariables(selectRelease(releases, 'agent'))).toEqual({ ALPINE_RELEASE: '3.24.2', ALPINE_VERSION: '3.24', REV: '7' });
    // This read-only prototype resolves current desired values; it does not apply revision propagation.
    expect(manifest.images[1].variants[0].version.revision).toBe(7);
  });

  test('nondefault variants have prefixed tags and ambiguous image selectors fail', () => {
    const manifest = sample();
    manifest.images[1].variants.push({ ...manifest.images[1].variants[0], name: 'python' });
    const releases = resolveManifest(manifest);
    expect(selectRelease(releases, 'agent.python').tag).toBe('python-3.24.1-r7');
    expect(() => selectRelease(releases, 'agent')).toThrow('ambiguous');
  });

  test('apk-alpine keeps the APK, image, and pinned Alpine revisions independent', () => {
    const manifest = sample();
    const go = manifest.images[2].variants[0];
    const builder = manifest.images[3].variants[0];
    go.name = builder.name = '1.27';
    go.version = { scheme: 'apk-alpine', app: '1.27.5-r8', alpine: '3.25.1', revision: 2 };
    go.base = { ref: `ghcr.io/wenerme/dockerfiles/base:3.25.1-r4@sha256:${'a'.repeat(64)}`, context: 'wener/base:${alpine}' };
    go.aliases = ['1.27'];
    builder.version = { scheme: 'apk-alpine', app: '1.27.5-r8', revision: 7 };
    builder.base = { image: 'app', variant: '1.27', context: 'wener/go:${app}' };
    const releases = resolveManifest(manifest);
    const toolchain = selectRelease(releases, 'app.1.27');
    expect(releaseTags(toolchain)).toEqual([
      { tag: '1.27.5-r2', immutable: true },
      { tag: '1.27.5-r2-alpine-3.25.1-r4', immutable: true },
      { tag: '1.27', immutable: false },
    ]);
    expect(versionVariables(toolchain)).toMatchObject({ VERSION: '1.27.5-r8', REV: '2' });
    const tools = selectRelease(releases, 'builder.1.27');
    expect(tools.alpineTag).toBe('1.27.5-r7-alpine-3.25.1-r4');
    expect(generatedBake({ target: { builder: {} } }, tools, releases).target!.builder.contexts)
      .toEqual({ 'wener/go:1.27.5-r8': `docker-image://${toolchain.ref}` });

    manifest.images[2].variants.push({ ...go, name: 'other', version: { ...go.version, app: '1.27.5-r9' }, aliases: [] });
    expect(() => resolveManifest(manifest)).toThrow('tag collision');
    manifest.images[2].variants.pop();
    go.base.ref = `ghcr.io/wenerme/dockerfiles/base:3.25.0-r4@sha256:${'a'.repeat(64)}`;
    expect(() => resolveManifest(manifest)).toThrow('Alpine base matching 3.25.1');
    go.base.ref = 'ghcr.io/wenerme/dockerfiles/base:3.25.1-r4';
    expect(() => resolveManifest(manifest)).toThrow('pin external bases by digest');
    go.version.app = '1.27.5';
    expect(() => resolveManifest(manifest)).toThrow('requires an app pin');
  });

  test('versioned-alpine uses an upstream version with no release-line prefix and follows the original base', () => {
    const manifest = sample();
    const builder = manifest.images[3].variants[0];
    builder.name = '26';
    builder.version = { scheme: 'versioned-alpine', app: '26.15.1', revision: 0 };
    builder.base = { image: 'app', variant: 'default', context: 'wener/app:${alpine}' };
    const release = selectRelease(resolveManifest(manifest), 'builder.26');
    expect(release.tag).toBe('26.15.1-r0');
    expect(release.alpineTag).toBe('26.15.1-r0-alpine-3.24.1-r2');

    // An old pinned nginx image identifies an Alpine release, but not the base build revision.
    builder.base = { ref: `quay.io/wener/nginx:alpine-3.19.1@sha256:${'a'.repeat(64)}`, context: 'wener/nginx:alpine-${alpine}' };
    builder.version = { scheme: 'versioned', app: '8.2.26-r5', alpine: '3.19.1', revision: 3 };
    expect(releaseTags(selectRelease(resolveManifest(manifest), 'builder.26'))).toEqual([{ tag: '8.2.26-r3', immutable: true }]);
    builder.version.scheme = 'versioned-alpine';
    expect(() => resolveManifest(manifest)).toThrow('requires a versioned Alpine base matching 3.19.1');
  });

  test('managed release lines never repeat their numeric version selector in canonical tags', () => {
    const repeats = loadReleases(root).filter(({ name, tag }) => {
      if (!/^\d+(?:\.\d+)*$/.test(name) || !tag.startsWith(`${name}-`)) return false;
      const version = tag.slice(name.length + 1);
      return version.startsWith(`${name}.`) || version.startsWith(`${name}-`);
    });
    expect(repeats.map(({ id, tag }) => `${id}: ${tag}`)).toEqual([]);
  });

  test('unknown references, dependency cycles and conflicting inherited versions fail', () => {
    const missing = sample();
    missing.images[1].variants[0].base!.image = 'missing';
    expect(() => resolveManifest(missing)).toThrow('unknown dependency');
    const cyclic = sample();
    cyclic.images[0].variants[0].base = { image: 'agent', variant: 'default', context: 'wener/agent:${alpine}' };
    expect(() => resolveManifest(cyclic)).toThrow('dependency cycle');
    const conflict = sample();
    conflict.images[1].variants[0].version.alpine = '3.23.0';
    expect(() => resolveManifest(conflict)).toThrow('conflicts with base');
  });

  test('image-family plans include every variant while single-target commands stay unambiguous', () => {
    const manifest = sample();
    manifest.images[1].variants.push({ ...manifest.images[1].variants[0], name: 'python' });
    const releases = resolveManifest(manifest);
    expect(planReleases(releases, ['agent']).map((release) => release.id)).toEqual(['base.default', 'agent.default', 'agent.python']);
    expect(planReleases(releases, ['agent.python']).map((release) => release.id)).toEqual(['base.default', 'agent.python']);
    expect(() => selectRelease(releases, 'agent')).toThrow('ambiguous');
    expect(() => planReleases(releases, ['missing'])).toThrow('unknown image');
  });

  test('historical variants with an explicit external base retain their Alpine branch', () => {
    const manifest = sample();
    const legacy = manifest.images[1].variants[0];
    legacy.base = { ref: 'quay.io/wener/nginx:alpine-3.19.1', context: 'wener/nginx:alpine-${alpine}' };
    legacy.version.alpine = '3.19.1';
    manifest.images[0].variants[0].version.alpine = '3.24.2';
    const releases = resolveManifest(manifest);
    const release = selectRelease(releases, 'agent');
    expect(release.alpine).toBe('3.19.1');
    expect(release.dependencies).toEqual([]);
    expect(planReleases(releases, ['base']).map((release) => release.id)).not.toContain('agent.default');
    const bake = generatedBake({ target: { agent: {} } }, release, releases);
    expect(bake.target!.agent.contexts!['wener/nginx:alpine-3.19.1']).toBe('docker-image://quay.io/wener/nginx:alpine-3.19.1');
  });

  test('diamond graph produces ordered, deduplicated affected nodes and prerequisites', () => {
    const manifest = sample();
    manifest.images[3].variants[0].base = { image: 'agent', variant: 'default', context: 'wener/agent:${alpine}' };
    manifest.images[3].variants[0].inputs = [{ image: 'app', variant: 'default', context: 'build-tools' }];
    manifest.images.reverse();
    const releases = resolveManifest(manifest);
    expect(planReleases(releases, ['base']).map((release) => release.id)).toEqual(['base.default', 'agent.default', 'app.default', 'builder.default']);
    expect(planReleases(releases, ['agent', 'agent']).map((release) => release.id)).toEqual(['base.default', 'agent.default', 'app.default', 'builder.default']);
  });
});

describe('manifest validation', () => {
  const yaml = `schema: 1
registry: ghcr.io/wenerme/dockerfiles
source: https://github.com/wenerme/dockerfiles
images:
  - name: base
    variants:
      - name: default
        build:
          dir: base/base
          target: base
          variables: {alpine: ALPINE_RELEASE, revision: REV}
        version: {scheme: alpine, alpine: "3.24.1", revision: 0}
`;
  test('YAML is validated without requiring a Docker daemon', () => {
    expect(resolveManifest(parseManifest(yaml))[0].ref).toBe('ghcr.io/wenerme/dockerfiles/base:3.24.1-r0');
  });
  test('schema typos, unsafe directories, missing versions and fractional revisions fail', () => {
    expect(() => parseManifest(yaml.replace('variants:', 'variaents:'))).toThrow('unknown field');
    expect(() => parseManifest(yaml.replace('dir: base/base', 'dir: ../../private'))).toThrow('repository-relative');
    expect(() => parseManifest(yaml.replace('scheme: alpine', 'scheme: app'))).toThrow('app version is required');
    expect(() => parseManifest(yaml.replace('revision: 0}', 'revision: 0.5}'))).toThrow('nonnegative integer');
    expect(() => parseManifest(yaml.replace('source: https://github.com/wenerme/dockerfiles\n', ''))).toThrow('manifest.source');
    expect(() => parseManifest(yaml.replace('target: base', 'target: base\n          prepare: push'))).toThrow('Bake action');
    expect(parseManifest(yaml.replace('target: base', 'target: base\n          prepare: dl')).images[0].variants[0].build.prepare).toBe('dl');
  });
  test('duplicate IDs fail instead of hiding one variant', () => {
    const manifest = sample();
    manifest.images[0].variants.push(manifest.images[0].variants[0]);
    expect(() => resolveManifest(manifest)).toThrow('duplicate variant');
  });
  test('native builds carry an optional test script and stay outside the dependency graph', () => {
    const native = yaml.replace('target: base', 'target: base\n          native: true\n          test: postgres/test.sh');
    expect(parseManifest(native).images[0].variants[0].build).toMatchObject({ native: true, test: 'postgres/test.sh' });
    expect(parseManifest(yaml).images[0].variants[0].build.native).toBeUndefined();
    expect(() => parseManifest(yaml.replace('target: base', 'target: base\n          native: yes'))).toThrow('build.native');
    expect(() => parseManifest(yaml.replace('target: base', 'target: base\n          test: test.sh'))).toThrow('native builds only');
    expect(() => parseManifest(native.replace('postgres/test.sh', '../test.sh'))).toThrow('build.test');
    expect(() => parseManifest(native.replace('postgres/test.sh', 'x/../../test.sh'))).toThrow('inside build.dir');
    // Each runner holds only its own platform, so native images neither consume nor feed manifest images.
    const parent = sample();
    parent.images[0].variants[0].build.native = true;
    expect(() => resolveManifest(parent)).toThrow('depends on native build base.default');
    const child = sample();
    child.images[1].variants[0].build.native = true;
    expect(() => resolveManifest(child)).toThrow('native builds cannot depend on manifest images');
  });
});

describe('generated artifacts and publication states', () => {
  test('Bake preview replaces tags with GHCR canonical and uses the parent revision', () => {
    const releases = resolveManifest(sample());
    const agent = selectRelease(releases, 'agent');
    const source = { target: { agent: { context: 'agent', platforms: ['linux/arm64'], args: { ALPINE_MIRROR: 'mirror' }, tags: ['docker.io/wener/agent:latest'], contexts: { 'wener/base:3.24.1': 'docker-image://quay.io/wener/base:3.24.1' } } } };
    const bake = generatedBake(source, agent, releases);
    expect(bake.target!.agent.tags).toEqual(['ghcr.io/wenerme/dockerfiles/agent:3.24.1-r7']);
    expect(bake.target!.agent.contexts!['wener/base:3.24.1']).toBe('docker-image://ghcr.io/wenerme/dockerfiles/base:3.24.1-r2');
    expect(bake.target!.agent.args!.REV).toBe('7');
    expect(bake.target!.agent.args!.ALPINE_MIRROR).toBe('mirror');
    expect(source.target.agent.tags).toEqual(['docker.io/wener/agent:latest']);
  });

  test('dependency ARG bindings override ambient parent image args and keep the pinned context', () => {
    const manifest = sample();
    const variant = manifest.images[1].variants[0];
    variant.base!.arg = 'GO_BASE_IMAGE';
    const releases = resolveManifest(manifest);
    const release = selectRelease(releases, 'agent');
    const bake = generatedBake({ target: { agent: { args: { GO_BASE_IMAGE: 'unexpected/parent:latest' } } } }, release, releases);
    expect(bake.target!.agent.args!.GO_BASE_IMAGE).toBe('wener/base:3.24.1');
    expect(bake.target!.agent.contexts!['wener/base:3.24.1']).toBe('docker-image://ghcr.io/wenerme/dockerfiles/base:3.24.1-r2');
  });

  test('Bake preview adds OCI labels, platform override and only the selected target', () => {
    const releases = resolveManifest(sample());
    const agent = selectRelease(releases, 'agent');
    const source = { target: { agent: { context: 'agent', platforms: ['linux/amd64', 'linux/arm64'] }, other: { context: 'x' } } };
    const bake = generatedBake(source, agent, releases, { platforms: ['linux/amd64'], revision: 'a'.repeat(40) });
    expect(Object.keys(bake.target!)).toEqual(['agent']);
    expect(bake.target!.agent.platforms).toEqual(['linux/amd64']);
    expect(bake.target!.agent.labels).toEqual({
      'org.opencontainers.image.source': 'https://github.com/wenerme/dockerfiles',
      'org.opencontainers.image.version': '3.24.1-r7',
      'org.opencontainers.image.revision': 'a'.repeat(40),
    });
    expect(generatedBake(source, agent, releases).target!.agent.platforms).toEqual(['linux/amd64', 'linux/arm64']);
    expect(() => generatedBake(source, agent, releases, { revision: 'not-a-sha' })).toThrow('invalid source revision');
  });

  test('execution Bake pins local contexts to the build directory and keeps image/target contexts', () => {
    const bake = { target: { agent: { context: 'agent', contexts: {
      base: 'docker-image://ghcr.io/wenerme/dockerfiles/base:3.24.1-r2', stage: 'target:other', files: 'rootfs',
    } } } };
    const pinned = executionBake(bake, '/repo/agent');
    expect(pinned.target!.agent.context).toBe('/repo/agent/agent');
    expect(pinned.target!.agent.contexts).toEqual({
      base: 'docker-image://ghcr.io/wenerme/dockerfiles/base:3.24.1-r2', stage: 'target:other', files: '/repo/agent/rootfs',
    });
    expect(bake.target.agent.context).toBe('agent');
  });

  test('verification builds push to the local registry and consume parents built earlier in the run', () => {
    const releases = resolveManifest(sample());
    const agent = selectRelease(releases, 'agent');
    const registry = parseLocalRegistry('localhost:5000');
    const parent = localRef(selectRelease(releases, 'base').ref, registry);
    expect(parent).toBe('localhost:5000/wenerme/dockerfiles/base:3.24.1-r2');
    const bake = generatedBake({ target: { agent: {} } }, agent, releases, {
      ref: localRef(agent.ref, registry), dependencyRefs: new Map([['base.default', parent]]),
    });
    expect(bake.target!.agent.tags).toEqual(['localhost:5000/wenerme/dockerfiles/agent:3.24.1-r7']);
    expect(bake.target!.agent.contexts!['wener/base:3.24.1']).toBe(`docker-image://${parent}`);
    // The published label still names the canonical version.
    expect((bake.target!.agent.labels as Record<string, string>)['org.opencontainers.image.version']).toBe('3.24.1-r7');
    // Without a locally built parent, the published GHCR parent is used.
    expect(generatedBake({ target: { agent: {} } }, agent, releases, { dependencyRefs: new Map() }).target!.agent.contexts!['wener/base:3.24.1'])
      .toBe('docker-image://ghcr.io/wenerme/dockerfiles/base:3.24.1-r2');
    for (const value of ['ghcr.io', 'registry.example.com:5000', 'localhost', '0.0.0.0:5000', 'localhost:5000/x']) {
      expect(() => parseLocalRegistry(value)).toThrow('localhost:<port>');
    }
  });

  test('native platform builds push by digest to the canonical repository without tags', () => {
    const releases = resolveManifest(sample());
    const base = selectRelease(releases, 'base');
    const bake = generatedBake({ target: { base: { tags: ['docker.io/wener/base:latest'] } } }, base, releases, {
      platforms: ['linux/arm64'], byDigest: true,
    });
    expect(bake.target!.base.tags).toEqual([]);
    expect(bake.target!.base.output).toEqual([
      'type=image,name=ghcr.io/wenerme/dockerfiles/base,push-by-digest=true,name-canonical=true,push=true',
    ]);
    expect(bake.target!.base.platforms).toEqual(['linux/arm64']);
    expect(generatedBake({ target: { base: {} } }, base, releases).target!.base.output).toBeUndefined();
    expect(digestFileName(base, 'linux/arm64')).toBe('base.default@linux-arm64');
  });

  test('aliases resolve version templates, stay unique per repository and never look canonical', () => {
    const manifest = sample();
    manifest.images[3].variants[0].aliases = ['5', '5-alpine-${alpine}', '${app}', '5-alpine-${alpine_minor}'];
    const releases = resolveManifest(manifest);
    const builder = selectRelease(releases, 'builder');
    expect(builder.aliasTags).toEqual(['5', '5-alpine-3.24.1', '5.0.0', '5-alpine-3.24']);
    expect(releaseTags(builder).filter(({ immutable }) => !immutable).map(({ tag }) => tag)).toEqual(builder.aliasTags);
    expect(selectRelease(releases, 'agent').aliasTags).toEqual([]);

    const canonicalLike = sample();
    canonicalLike.images[3].variants[0].aliases = ['5-r1'];
    expect(() => resolveManifest(canonicalLike)).toThrow('reserved for canonical');
    const collision = sample();
    collision.images[1].variants.push({ ...collision.images[1].variants[0], name: 'python', aliases: ['3.24.1-r7'.replace('-r7', '')] });
    collision.images[1].variants[0].aliases = ['3.24.1'];
    expect(() => resolveManifest(collision)).toThrow('alias tag collision');
    const yaml = `schema: 1\nregistry: ghcr.io/x/y\nsource: https://github.com/x/y\nimages:\n  - name: a\n    variants:\n      - name: default\n        build: { dir: a, target: a, variables: { alpine: A, revision: R } }\n        version: { scheme: alpine, alpine: "3.24.1", revision: 0 }\n        aliases: ["\${revision}"]\n`;
    expect(() => parseManifest(yaml)).toThrow('substitutions');
  });

  test('external parent refs follow the variant version and docker tracks validate their options', () => {
    const yaml = (base: string, track = '{ docker: debian, prefix: "13." }') => `schema: 1
registry: ghcr.io/wenerme/dockerfiles
source: https://github.com/wenerme/dockerfiles
images:
  - name: debian
    variants:
      - name: default
        build: { dir: debian, target: debian, variables: { app: VERSION, revision: REV } }
        base: ${base}
        version: { scheme: app, app: "13.7", revision: 0 }
        track: ${track}
`;
    const releases = resolveManifest(parseManifest(yaml('{ ref: "docker.io/library/debian:${app}", context: "debian:${app}" }')));
    const debian = selectRelease(releases, 'debian');
    expect(debian.base?.ref).toBe('docker.io/library/debian:13.7');
    expect(debian.track).toEqual({ docker: 'debian', prefix: '13.' });
    expect(generatedBake({ target: { debian: {} } }, debian, releases).target!.debian.contexts)
      .toEqual({ 'debian:13.7': 'docker-image://docker.io/library/debian:13.7' });
    expect(() => parseManifest(yaml('{ ref: "debian:${revision}", context: "debian" }'))).toThrow('substitutions');
    expect(() => parseManifest(yaml('{ ref: "debian:{app}", context: "debian" }'))).toThrow('substitutions');
    expect(() => parseManifest(yaml('{ ref: "debian:13", context: "debian" }', '{ apk: nginx, prefix: "1." }'))).toThrow('docker only');
    expect(() => parseManifest(yaml('{ ref: "debian:13", context: "debian" }', '{ docker: debian, github: a/b }'))).toThrow('exactly one');
  });

  test('sync target namespaces are registry/namespace pairs only', () => {
    expect(parseNamespace('docker.io/wener')).toBe('docker.io/wener');
    for (const value of ['wener', 'docker.io', 'docker.io/wener/php', 'docker.io/Wener', 'docker.io/wener;rm']) {
      expect(() => parseNamespace(value)).toThrow('<registry>/<namespace>');
    }
  });

  test('anonymous verification treats an unreadable new package as unpublished, other states unchanged', () => {
    expect(anonymousPublication({ state: 'inaccessible', detail: 'registry authentication or permission required' })).toEqual({ state: 'missing' });
    expect(publishAction(anonymousPublication({ state: 'inaccessible' }))).toBe('build');
    expect(() => publishAction(anonymousPublication({ state: 'error' }))).toThrow('refusing to publish');
    expect(anonymousPublication({ state: 'published', digest: `sha256:${'0'.repeat(64)}` }).state).toBe('published');
  });

  test('publish builds only missing tags and stops on unknown registry state', () => {
    expect(publishAction({ state: 'missing' })).toBe('build');
    expect(publishAction({ state: 'published', digest: `sha256:${'0'.repeat(64)}` })).toBe('skip');
    expect(() => publishAction({ state: 'inaccessible', detail: 'registry authentication or permission required' })).toThrow('authentication');
    expect(() => publishAction({ state: 'error' })).toThrow('refusing to publish');
    expect(() => publishAction({ state: 'unchecked' })).toThrow('refusing to publish');
  });

  test('retag preflight permits new fixed names and alias moves, but never replaces a fixed name', () => {
    const digest = `sha256:${'a'.repeat(64)}`;
    const other = `sha256:${'b'.repeat(64)}`;
    const fixed = { ref: 'go:1.27.5-r0-alpine-3.25.1-r0', immutable: true };
    const alias = { ref: 'go:1.27', immutable: false };
    expect(tagsToCopy(digest, [
      { ...fixed, publication: { state: 'missing' } },
      { ...alias, publication: { state: 'published', digest } },
    ])).toEqual([fixed.ref]);
    expect(tagsToCopy(digest, [{ ...alias, publication: { state: 'published', digest: other } }])).toEqual([alias.ref]);
    expect(() => tagsToCopy(digest, [{ ...fixed, publication: { state: 'published', digest: other } }])).toThrow('immutable tag');
    expect(() => tagsToCopy(digest, [{ ...fixed, publication: { state: 'inaccessible' } }])).toThrow('inaccessible');
  });

  test('platform overrides are validated and deduplicated', () => {
    expect(parsePlatforms(undefined)).toBeUndefined();
    expect(parsePlatforms(' ')).toBeUndefined();
    expect(parsePlatforms('linux/amd64, linux/arm64,linux/amd64')).toEqual(['linux/amd64', 'linux/arm64']);
    expect(() => parsePlatforms('linux/amd64;rm')).toThrow('unsupported platform');
    expect(() => parsePlatforms('windows/amd64')).toThrow('unsupported platform');
  });

  test('publish selectors must be image IDs, not options', () => {
    expect(() => validateSelectors(['base', 'agent.default', 'node-builder'])).not.toThrow();
    expect(() => validateSelectors(['--push'])).toThrow('invalid image selector');
    expect(() => validateSelectors(['base;rm'])).toThrow('invalid image selector');
    expect(() => validateSelectors([])).not.toThrow();
  });

  test('authentication and network failures cannot be presented as missing images', () => {
    expect(registryFailure('MANIFEST_UNKNOWN: manifest unknown').state).toBe('missing');
    expect(registryFailure('ERROR: ghcr.io/wenerme/dockerfiles/base:3.24.1-r0: not found').state).toBe('missing');
    expect(registryFailure('manifest unknown: manifest unknown').state).toBe('missing');
    expect(registryFailure('no such manifest: ghcr.io/x/y:1').state).toBe('missing');
    expect(registryFailure('NAME_UNKNOWN: repository name not known to registry').state).toBe('missing');
    expect(registryFailure('404 Not Found').state).toBe('missing');
    expect(registryFailure('unknown: authentication required').state).toBe('inaccessible');
    expect(registryFailure('UNAUTHORIZED: authentication required; tag not found').state).toBe('inaccessible');
    expect(registryFailure('403 Forbidden').state).toBe('inaccessible');
    expect(registryFailure('dial tcp: i/o timeout').state).toBe('error');
    expect(registryFailure('unexpected EOF').state).toBe('error');
  });

  test('README replacement preserves handwritten content exactly and is idempotent', () => {
    const prefix = '# Human text\n\n';
    const suffix = '\n\nCustom instructions\n';
    const source = `${prefix}${regionStart}\nold\n${regionEnd}${suffix}`;
    const updated = replaceReadmeRegion(source, 'new table');
    expect(updated).toBe(`${prefix}${regionStart}\n\nnew table\n\n${regionEnd}${suffix}`);
    expect(replaceReadmeRegion(updated, 'new table')).toBe(updated);
  });

  test('malformed or duplicate README markers fail before overwriting text', () => {
    expect(() => replaceReadmeRegion('handwritten README', 'body')).toThrow('exactly one');
    expect(() => replaceReadmeRegion(`${regionEnd}${regionStart}`, 'body')).toThrow('ordered');
    expect(() => replaceReadmeRegion(`${regionStart}${regionStart}${regionEnd}`, 'body')).toThrow('exactly one');
  });
});
