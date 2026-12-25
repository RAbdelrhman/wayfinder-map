import { Alert, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Icon } from '../auth/Icon';
import { Card, Header, openExternal, useTheme } from '../maps/components';
import { Markdown } from '../maps/Markdown';
import { countNotes, feedbackText, isPosted, isWhole, notesToPost, visibleComment } from './feedback';
import { Button, Link } from './ReviewDock';
import type { Review } from './useReview';

const plural = (count: number) => `${count} ${count === 1 ? 'note' : 'notes'}`;

type Props = {
  review: Review;
  /** First line of what Copy and Share hand over. */
  title: string;
  repo: string;
  login: string;
  /** The ticket notes post to, or null for a canvas with no issue. */
  issue: number | null;
};

/** Review, confirm and posted: the pages between a saved note and one comment on the ticket. */
export function ReviewPages({ review, title, repo, login, issue }: Props) {
  const t = useTheme();
  const { page, busy, failure, confirm } = review;
  const warning = failure ? <Text accessibilityRole="alert" accessibilityLiveRegion="assertive"
    style={[styles.warning, { color: t.textPrimary, borderColor: t.stateFailed, backgroundColor: t.surface }]}>{failure}</Text> : null;
  const foot = [styles.foot, { backgroundColor: t.surface, borderColor: t.hairline }];

  if (page === 'posted') return <View style={styles.posted}>
    <View style={[styles.ok, { backgroundColor: t.wash }]}><Icon name="check" color={t.handoffPrReady} size={24} /></View>
    <Text accessibilityRole="header" style={[styles.big, { color: t.textPrimary }]}>Posted on #{issue}</Text>
    <Text style={{ color: t.textSecondary, fontSize: 14, textAlign: 'center' }}>{plural(review.posted)} in one comment.</Text>
    <View style={styles.stack}>
      <Button fit label="Back to canvas" onPress={review.back} />
      <Button fit quiet label="Open on GitHub" onPress={() => void openExternal(`https://github.com/${repo}/issues/${issue}`)} />
    </View>
  </View>;

  if (page === 'confirm' && confirm) return <View style={styles.fill}>
    <Header title={confirm.again ? `Post to #${issue} again?` : `Post to #${issue}?`} back="Review" onBack={review.back} />
    <ScrollView contentContainerStyle={styles.scroll}>
      <Text style={[styles.intro, { color: t.textSecondary }]}>{confirm.again
        ? 'These exact notes are already posted to GitHub. Posting again adds a second copy.'
        : `This goes on GitHub as one comment from @${login}. Read it once before it goes.`}</Text>
      {warning}
      <Card><View style={styles.comment}><Markdown body={visibleComment(confirm.body)} repo={repo} /></View></Card>
    </ScrollView>
    <View style={foot}>
      <Button quiet label="Keep editing" disabled={busy} onPress={review.back} />
      <Button label={busy ? 'Posting…' : confirm.again ? 'Post a second copy' : 'Post comment'} disabled={busy} onPress={() => void review.post()} />
    </View>
  </View>;

  const groups = review.notes.filter(({ notes }) => notes.length);
  const total = countNotes(groups), posted = countNotes(groups, isPosted);
  const message = feedbackText(title, groups);
  const again = total > 0 && notesToPost(groups).again;
  const status = !total ? 'No notes yet.' : `${plural(total)} on ${groups.length} ${groups.length === 1 ? 'option' : 'options'}. ${
    posted === 0 ? 'Nothing is posted yet.' : posted === total ? 'All of them are posted.' : `${posted} already posted.`}`;
  return <View style={styles.fill}>
    <Header title="Review" back="Canvas" onBack={review.back} />
    <ScrollView contentContainerStyle={styles.scroll}>
      <Text style={[styles.fine, { color: t.textMuted }]}>{status}</Text>
      {warning}
      {groups.map(({ option, notes }) => <View key={option.key}>
        <View style={styles.group}>
          <Text accessibilityRole="header" style={{ color: t.textPrimary, fontSize: 14, fontWeight: '600' }}>{option.item.id} · {option.item.name}</Text>
          <Text style={[styles.fine, { color: t.textMuted }]}>{option.page.title}</Text>
        </View>
        {notes.map((note, i) => <View key={i} style={[styles.note, { backgroundColor: t.surface, borderColor: t.hairline }]}>
          <Text style={{ color: t.textMuted, fontSize: 12, marginBottom: 4 }}>{isWhole(note) ? 'Whole option' : `Element · ${note.name}`}{isPosted(note) ? ' · Posted to GitHub' : ''}</Text>
          <Text style={{ color: t.textPrimary, fontSize: 15, lineHeight: 21 }}>{note.text}</Text>
          <View style={styles.actions}>
            <Link label="Edit" name={`Edit note: ${note.text}`} disabled={busy} onPress={() => review.edit(option, note)} />
            <Link label="Delete" name={`Delete note: ${note.text}`} disabled={busy} onPress={() => Alert.alert('Delete note?', note.text, [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Delete', style: 'destructive', onPress: () => void review.remove(option, note) },
            ])} />
          </View>
        </View>)}
      </View>)}
    </ScrollView>
    <View style={foot}>
      <Button quiet fit={issue !== null} label="Copy" disabled={!total} onPress={() => void Clipboard.setStringAsync(message)
        .then(() => review.say('Notes copied'), () => review.say('Couldn’t copy the notes.'))} />
      <Button quiet fit={issue !== null} label="Share" disabled={!total} onPress={() => void Share.share({ message }).catch(() => review.say('Couldn’t share the notes.'))} />
      {issue !== null ? <Button label={again ? `Post to #${issue} again` : `Post to #${issue}`} disabled={!total || busy} onPress={() => void review.check()} /> : null}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scroll: { paddingHorizontal: 16, paddingBottom: 28 },
  fine: { fontSize: 12, lineHeight: 17 },
  intro: { fontSize: 14, lineHeight: 20, marginTop: 6, marginBottom: 12, marginHorizontal: 2 },
  warning: { marginVertical: 10, padding: 12, borderWidth: 1, borderRadius: 12, fontSize: 14, lineHeight: 20 },
  group: { marginTop: 18, marginBottom: 8, marginHorizontal: 2 },
  note: { paddingHorizontal: 14, paddingTop: 12, paddingBottom: 4, borderWidth: 1, borderRadius: 12, marginBottom: 8 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 18 },
  comment: { paddingHorizontal: 16, paddingBottom: 16 },
  foot: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: 1 },
  posted: { flex: 1, justifyContent: 'center', padding: 24 },
  ok: { width: 56, height: 56, borderRadius: 28, alignSelf: 'center', alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
  big: { fontSize: 20, lineHeight: 26, fontWeight: '600', textAlign: 'center', marginBottom: 8 },
  stack: { gap: 10, marginTop: 28 },
});
