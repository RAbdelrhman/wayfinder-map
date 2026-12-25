import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useBrowse } from '../maps/BrowseProvider';
import { Card, ResourceBody, Section, Tabs, styles, useTheme } from '../maps/components';
import { isGithubAccessDenied } from '../maps/github';
import { useRefreshOnReturn } from '../maps/useRefreshOnReturn';
import { discoverGallery, galleryGroups } from './discovery';
import { standaloneDestination } from '../links/standalone';

export function Gallery() {
  const { api } = useBrowse();
  const t = useTheme();
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<'latest' | 'repo'>('latest');
  const [revision, reload] = useState(0);
  const [data, setData] = useState<Awaited<ReturnType<typeof discoverGallery>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const loadedAt = useRef(0);
  // Once a full list is on screen, a refresh replaces it only when the new list is complete.
  const complete = useRef(false);
  const refresh = useCallback(() => reload(n => n + 1), []);
  useRefreshOnReturn(loadedAt, refresh);
  useEffect(() => {
    const controller = new AbortController();
    loadedAt.current = Date.now();
    setBusy(true);
    setError(null);
    void discoverGallery(api, controller.signal, items => {
      if (!controller.signal.aborted && !complete.current) setData({ items, failures: [] });
    }).then(result => {
      if (controller.signal.aborted) return;
      loadedAt.current = Date.now();
      complete.current = true;
      setData(result);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) {
        loadedAt.current = 0;
        if (!complete.current || isGithubAccessDenied(failure)) {
          complete.current = false;
          setData(null);
        }
        setError('Couldn’t load prototypes from GitHub. Try again.');
      }
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [api, revision]);
  const groups = galleryGroups(data?.items ?? [], query, group === 'repo');
  const total = groups.reduce((sum, [, items]) => sum + items.length, 0);
  const warnings = data?.failures.length ? [`Couldn’t check all prototypes in ${data.failures.length} repositories. Pull to retry.`] : [];
  return <ResourceBody resource={{ data, loading: busy && !data, refreshing: busy && !!data, error,
    offline: false, savedAt: null, accessDenied: false, refresh }} warnings={warnings}>
    <TextInput accessibilityLabel="Search prototypes by title, repository or issue number"
      placeholder="Search by title, repository or issue number" autoCapitalize="none" autoCorrect={false}
      placeholderTextColor={t.textMuted} value={query} onChangeText={setQuery}
      style={{ minHeight: 44, backgroundColor: t.wash, paddingHorizontal: 12, borderRadius: 11, color: t.textPrimary }} />
    <Text style={{ color: t.textSecondary, marginVertical: 10 }}>Group by</Text>
    <Tabs label="Group by" selected={group} onSelect={setGroup}
      tabs={[{ key: 'repo', label: 'Repository' }, { key: 'latest', label: 'Latest' }]} />
    <Section>{`${total} prototype${total === 1 ? '' : 's'} · newest first`}</Section>
    {groups.map(([repo, items]) => <View key={repo}>
      {repo ? <Section>{`${repo} (${items.length})`}</Section> : null}
      <Card>{items.map(tile => <Pressable key={tile.repo + '/' + tile.branch}
        accessibilityRole="button" onPress={() => router.push(standaloneDestination(tile))}
        style={({ pressed }) => ({ padding: 14, borderTopWidth: 1, borderTopColor: t.gridline,
          backgroundColor: pressed ? t.wash : 'transparent' })}>
        <Text style={[styles.rowTitle, { color: t.textPrimary }]}>{tile.title}</Text>
        <Text style={{ color: t.textMuted, marginTop: 4 }}>
          {[tile.repo, tile.issue && '#' + tile.issue, tile.updatedAt && new Date(tile.updatedAt).toLocaleDateString()].filter(Boolean).join(' · ')}
        </Text>
      </Pressable>)}</Card>
    </View>)}
    {!total && <Text style={{ color: t.textSecondary }}>{query.trim() ? 'No prototypes match your search.' :
      warnings.length ? 'No prototypes found in the repositories checked.' : 'No prototypes found.'}</Text>}
    {!total && !!query && <Pressable accessibilityRole="button" onPress={() => setQuery('')} style={{ minHeight: 44 }}>
      <Text style={{ color: t.accentText }}>Clear search</Text>
    </Pressable>}
  </ResourceBody>;
}
