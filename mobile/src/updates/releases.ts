export type Update = { version: string; url: string; digest: string };

function newer(candidate: string, installed: string) {
  const parts = installed.split('.');
  for (const [index, part] of candidate.split('.').entries()) {
    const delta = Number(part) - Number(parts[index]);
    if (delta !== 0) return delta > 0;
  }
  return false;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export async function findUpdate(installed: string, readPage: (page: number) => Promise<string>) {
  let best: Update | undefined;
  for (let page = 1; page <= 10; page++) {
    const releases: unknown = JSON.parse(await readPage(page));
    if (!Array.isArray(releases)) throw new Error('Invalid GitHub response');
    for (const release of releases) {
      if (!record(release) || release.draft !== false || typeof release.tag_name !== 'string' ||
          !Array.isArray(release.assets)) continue;
      const tag = /^mobile-v(\d{1,8}\.\d{1,8}\.\d{1,8})-([a-f0-9]{7,40})$/.exec(release.tag_name);
      const version = tag?.[1];
      const commit = tag?.[2];
      if (!version || !commit || !newer(version, best?.version ?? installed)) continue;

      for (const asset of release.assets) {
        if (!record(asset) || asset.state !== 'uploaded' || typeof asset.name !== 'string') continue;
        const match = /^Wayfinder-([\d.]+)-([a-f0-9]{8})-[a-f0-9]{32}-arm64\.apk$/.exec(asset.name);
        const sha = match?.[2];
        if (match?.[1] !== version || !sha || !(commit.startsWith(sha) || sha.startsWith(commit))) continue;
        const url = `https://github.com/RAbdelrhman/wayfinder-map/releases/download/${release.tag_name}/${asset.name}`;
        if (asset.browser_download_url !== url || typeof asset.digest !== 'string' ||
            !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) continue;
        best = { version, url, digest: asset.digest.slice(7) };
        break;
      }
    }
    if (releases.length < 100) return best;
  }
  throw new Error('Incomplete release list');
}
