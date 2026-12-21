import { expect, it, vi } from 'vitest';
import { findUpdate } from './releases';

function release(version: string) {
  const tag_name = `mobile-v${version}-abcdef0`;
  const name = `Wayfinder-${version}-abcdef01-${'a'.repeat(32)}-arm64.apk`;
  const asset = {
    name, state: 'uploaded', digest: 'sha256:' + 'b'.repeat(64),
    browser_download_url: `https://github.com/RAbdelrhman/wayfinder-map/releases/download/${tag_name}/${name}`,
  };
  return { tag_name, draft: false, prerelease: true, assets: [asset] };
}

it('reads past desktop releases and selects the highest numeric mobile version including prereleases', async () => {
  const read = vi.fn(async (page: number) => JSON.stringify(page === 1
    ? Array(100).fill({ ...release('3.0.0'), tag_name: 'v3.0.0' })
    : [release('1.10.0'), release('1.9.9'), { ...release('2.0.0'), draft: true }]));
  expect(await findUpdate('1.8.0', read)).toEqual({
    version: '1.10.0', digest: 'b'.repeat(64), url: release('1.10.0').assets[0]?.browser_download_url,
  });
  expect(read).toHaveBeenCalledTimes(2);
});

it('never offers an equal or older version', async () => {
  expect(await findUpdate('1.10.0', async () => JSON.stringify([release('1.10.0'), release('1.9.9')]))).toBeUndefined();
});

it('rejects malformed, unsigned metadata and wrong origin, repo, ABI or commit', async () => {
  const valid = release('1.6.0');
  const asset = valid.assets[0]!;
  const invalid = [
    { ...valid, assets: [{ ...asset, digest: null }] },
    { ...valid, assets: [{ ...asset, digest: 'sha256:123' }] },
    ...[['github.com', 'github.com.evil'], ['RAbdelrhman', 'other'], ['arm64', 'x86'], ['abcdef01', 'abcdef11']]
      .map(([from, to]) => JSON.parse(JSON.stringify(valid).replaceAll(from!, to!)) as unknown),
  ];
  expect(await findUpdate('1.5.0', async () => JSON.stringify(invalid))).toBeUndefined();
});

it('propagates check failures instead of reporting up to date', async () => {
  await expect(findUpdate('1.5.0', async () => '{}')).rejects.toThrow();
});
