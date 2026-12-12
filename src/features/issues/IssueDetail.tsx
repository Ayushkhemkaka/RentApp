import * as Linking from 'expo-linking';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Card, Chip, HelperText, IconButton, List, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { useVendors } from '@/features/properties/owner';
import { pickImage, PrivateImage } from '@/features/tenancies/components';

import { ISSUE_STATUS_LABEL, useComment, useIssue, useSetIssueStatus, type IssueStatus } from './api';

const LANDLORD_NEXT: Partial<Record<IssueStatus, IssueStatus[]>> = {
  open: ['acknowledged', 'in_progress', 'resolved'],
  acknowledged: ['in_progress', 'resolved'],
  in_progress: ['resolved'],
};

export function IssueDetail({ id }: { id: string }) {
  const { profile, activeRole } = useAuth();
  const { data, error } = useIssue(id);
  const comment = useComment(profile!.id);
  const setStatus = useSetIssueStatus();
  const [text, setText] = useState('');
  const isLandlordView = activeRole === 'landlord';
  const { data: allVendors = [] } = useVendors(isLandlordView);

  if (error) return <Text style={styles.loader}>{error.message}</Text>;
  if (!data) return <ActivityIndicator style={styles.loader} />;
  const { issue, events } = data;
  // owner or co-manager (the server checks the actual right)
  const isLandlord = isLandlordView;
  const next = isLandlord ? (LANDLORD_NEXT[issue.status] ?? []) : [];
  const vendors = allVendors.filter((v) => v.category === issue.category);

  async function addPhoto() {
    const uri = await pickImage();
    if (uri) comment.mutate({ issue, photo: uri });
  }

  return (
    <Screen
      edges={['bottom']}
      footer={
        <View style={[styles.row, styles.center]}>
          <IconButton icon="camera-plus-outline" onPress={addPhoto} disabled={comment.isPending} />
          <TextInput mode="outlined" placeholder="Add a comment" value={text} onChangeText={setText} style={styles.flex} dense />
          <IconButton
            icon="send"
            mode="contained"
            disabled={!text.trim() || comment.isPending}
            onPress={() => comment.mutate({ issue, body: text.trim() }, { onSuccess: () => setText('') })}
          />
        </View>
      }
    >
      <Stack.Screen options={{ title: issue.title }} />
      <View style={styles.row}>
        <Chip compact>{ISSUE_STATUS_LABEL[issue.status]}</Chip>
        <Chip compact>{issue.category}</Chip>
        {issue.priority !== 'normal' && <Chip compact>{issue.priority}</Chip>}
      </View>
      <Text variant="bodySmall">
        {issue.tenancies?.properties?.title} · raised {issue.created_at.slice(0, 10)}
      </Text>
      {issue.description ? <Text variant="bodyLarge">{issue.description}</Text> : null}

      {next.length > 0 && (
        <View style={[styles.row, styles.wrap]}>
          {next.map((s) => (
            <Button key={s} mode={s === 'resolved' ? 'contained' : 'outlined'} compact onPress={() => setStatus.mutate({ p_issue: issue.id, p_status: s })}>
              Mark {ISSUE_STATUS_LABEL[s].toLowerCase()}
            </Button>
          ))}
        </View>
      )}
      {!isLandlord && issue.status === 'resolved' && (
        <View style={styles.row}>
          <Button mode="contained" onPress={() => setStatus.mutate({ p_issue: issue.id, p_status: 'closed', p_note: 'Fix confirmed' })}>
            Confirm fixed
          </Button>
          <Button onPress={() => setStatus.mutate({ p_issue: issue.id, p_status: 'open', p_note: 'Still not fixed' })}>
            Still a problem
          </Button>
        </View>
      )}
      {isLandlord && vendors.length > 0 && !['resolved', 'closed'].includes(issue.status) && (
        <Card mode="outlined">
          <Card.Title title="Your vendors for this" />
          {vendors.map((v) => (
            <List.Item
              key={v.id}
              title={v.name}
              description={v.phone}
              left={(p) => <List.Icon {...p} icon="phone-outline" />}
              onPress={() => Linking.openURL(`tel:${v.phone}`)}
            />
          ))}
        </Card>
      )}
      <HelperText type="error" visible={!!(setStatus.error || comment.error)}>
        {setStatus.error?.message || comment.error?.message}
      </HelperText>

      <Text variant="titleMedium">Timeline</Text>
      {events.length === 0 && <Text variant="bodyMedium">No updates yet.</Text>}
      {events.map((e) => (
        <Card key={e.id} mode={e.kind === 'status' ? 'contained' : 'outlined'}>
          <Card.Content style={styles.gap}>
            <Text variant="labelSmall">
              {e.author?.name || 'Someone'} · {new Date(e.created_at).toLocaleString('en-IN')}
            </Text>
            {e.kind === 'status' && e.status && <Text variant="titleSmall">Status → {ISSUE_STATUS_LABEL[e.status]}</Text>}
            {e.body ? <Text>{e.body}</Text> : null}
            {e.photo_path && <PrivateImage bucket="issues" path={e.photo_path} />}
          </Card.Content>
        </Card>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  loader: { marginTop: 48, textAlign: 'center' },
  row: { flexDirection: 'row', gap: 8 },
  wrap: { flexWrap: 'wrap' },
  center: { alignItems: 'center' },
  flex: { flex: 1 },
  gap: { gap: 4 },
});
