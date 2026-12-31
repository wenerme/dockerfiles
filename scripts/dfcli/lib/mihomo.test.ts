import { describe, expect, test } from 'bun:test';
import { checkMihomo } from './mihomo.ts';
import { UpstreamResolver } from './upstream.ts';

const pin = 'a'.repeat(40);
const head = 'b'.repeat(40);
const variables = {
  MIHOMO_VERSION: '1.19.22',
  MIHOMO_REPO: 'https://github.com/wenerme/mihomo.git',
  MIHOMO_BRANCH: 'develop',
  MIHOMO_REV: pin,
};
const releasePath = '/repos/MetaCubeX/mihomo/releases/latest';
const branchPath = '/repos/wenerme/mihomo/git/ref/heads/develop';
const comparePath = `/repos/wenerme/mihomo/compare/${pin}...${head}`;

function fixture(responses: Record<string, () => Response>) {
  const calls: string[] = [];
  const fetcher = (async (url: string | URL | Request) => {
    const { pathname } = new URL(String(url));
    calls.push(pathname);
    return responses[pathname]?.() ?? new Response(null, { status: 404 });
  }) as typeof fetch;
  const resolver = new UpstreamResolver({ alpineMirror: 'https://mirror.invalid', fetch: fetcher });
  return { calls, resolver };
}

const stableRelease = () => Response.json({ tag_name: 'v1.19.35' });
const branch = (revision: string) => () => Response.json({ object: { type: 'commit', sha: revision } });

describe('Mihomo upstream watch', () => {
  test('checks the official release separately and skips compare when the fork has not moved', async () => {
    const { calls, resolver } = fixture({ [releasePath]: stableRelease, [branchPath]: branch(pin) });
    expect(await checkMihomo(variables, resolver)).toEqual({
      failed: false,
      notes: [
        'mihomo: image 1.19.22; MetaCubeX/mihomo latest stable 1.19.35 (upstream only)',
        `mihomo: wenerme/mihomo develop@${pin} matches the pin`,
      ],
    });
    expect(calls.sort()).toEqual([releasePath, branchPath].sort());
  });

  for (const status of ['ahead', 'behind', 'diverged']) {
    test(`reports a fork that is ${status} without changing the version or pin`, async () => {
      const { calls, resolver } = fixture({
        [releasePath]: stableRelease, [branchPath]: branch(head), [comparePath]: () => Response.json({ status }),
      });
      const build = { ...variables };
      const result = await checkMihomo(build, resolver);
      expect(result.failed).toBe(false);
      expect(result.notes[1]).toContain(`${head} vs pin ${pin}: ${status}; review before updating the pin`);
      expect(calls).toContain(comparePath);
      expect(build).toEqual(variables);
    });
  }

  test('a failed comparison is visible even when the release lookup succeeds', async () => {
    const { resolver } = fixture({ [releasePath]: stableRelease, [branchPath]: branch(head) });
    const result = await checkMihomo(variables, resolver);
    expect(result.failed).toBe(true);
    expect(result.notes[0]).toContain('latest stable 1.19.35');
    expect(result.notes[1]).toContain(`fork lookup failed: wenerme/mihomo develop@${head} vs pin ${pin}: HTTP 404`);
  });

  test('rejects a short pin without querying the branch', async () => {
    const { calls, resolver } = fixture({ [releasePath]: stableRelease });
    const result = await checkMihomo({ ...variables, MIHOMO_REV: pin.slice(0, 12) }, resolver);
    expect(result.failed).toBe(true);
    expect(result.notes[1]).toContain('expected a full pinned commit SHA');
    expect(calls).toEqual([releasePath]);
  });

  test('rejects a branch response without a commit', async () => {
    const { calls, resolver } = fixture({
      [releasePath]: stableRelease, [branchPath]: () => Response.json({ object: { type: 'tag', sha: head } }),
    });
    const result = await checkMihomo(variables, resolver);
    expect(result.failed).toBe(true);
    expect(result.notes[0]).toContain('latest stable 1.19.35');
    expect(result.notes[1]).toContain('expected a commit at develop');
    expect(calls).not.toContain(comparePath);
  });

  test('an invalid official release tag does not hide the fork status', async () => {
    const { resolver } = fixture({
      [releasePath]: () => Response.json({ tag_name: 'v1.19.35-rc1' }), [branchPath]: branch(pin),
    });
    const result = await checkMihomo(variables, resolver);
    expect(result.failed).toBe(true);
    expect(result.notes[0]).toContain('official release lookup failed');
    expect(result.notes[1]).toContain('matches the pin');
  });
});
