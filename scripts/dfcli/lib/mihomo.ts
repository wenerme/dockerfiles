import type { UpstreamResolver } from './upstream.ts';

/** Mihomo builds from a patched fork. Neither the upstream release nor a branch head is a release pin. */
export async function checkMihomo(variables: Record<string, string>, upstream: UpstreamResolver) {
  const { MIHOMO_VERSION, MIHOMO_REPO, MIHOMO_BRANCH, MIHOMO_REV } = variables;
  const repo = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*)\.git$/.exec(MIHOMO_REPO ?? '')?.[1];

  const official = async () => {
    if (!/^\d+\.\d+\.\d+$/.test(MIHOMO_VERSION ?? '')) throw new Error('expected MIHOMO_VERSION in mihomo/docker-bake.hcl');
    const latest = await upstream.github('MetaCubeX/mihomo');
    return `image ${MIHOMO_VERSION}; MetaCubeX/mihomo latest stable ${latest} (upstream only)`;
  };
  const fork = async () => {
    if (!repo || !MIHOMO_BRANCH) throw new Error('expected GitHub MIHOMO_REPO and MIHOMO_BRANCH in mihomo/docker-bake.hcl');
    const { revision, status } = await upstream.githubBranch(repo, MIHOMO_BRANCH, MIHOMO_REV);
    const ref = `${repo} ${MIHOMO_BRANCH}@${revision}`;
    return status === 'identical' ? `${ref} matches the pin`
      : `${ref} vs pin ${MIHOMO_REV}: ${status}; review before updating the pin`;
  };

  const results = await Promise.allSettled([official(), fork()]);
  return {
    failed: results.some((result) => result.status === 'rejected'),
    notes: results.map((result, index) => result.status === 'fulfilled' ? `mihomo: ${result.value}`
      : `mihomo: ${index === 0 ? 'official release' : 'fork'} lookup failed: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`),
  };
}
