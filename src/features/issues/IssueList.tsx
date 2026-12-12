import { FlatList, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Card, Chip, SegmentedButtons, Text } from 'react-native-paper';
import { useState, type ReactElement } from 'react';

import { ISSUE_STATUS_LABEL, useIssues, type Issue } from './api';

export function IssueList({ onOpen, header }: { onOpen: (i: Issue) => void; header?: ReactElement }) {
  const { data, isLoading, refetch, isRefetching, error } = useIssues();
  const [filter, setFilter] = useState<'open' | 'done' | 'all'>('open');

  if (isLoading) return <ActivityIndicator style={styles.loader} />;
  const rows = (data ?? []).filter((i) =>
    filter === 'all' ? true : filter === 'open' ? !['resolved', 'closed'].includes(i.status) : ['resolved', 'closed'].includes(i.status),
  );

  return (
    <FlatList
      data={rows}
      keyExtractor={(i) => i.id}
      onRefresh={refetch}
      refreshing={isRefetching}
      contentContainerStyle={styles.list}
      ListHeaderComponent={
        <View style={styles.gap}>
          {header}
          <SegmentedButtons
            value={filter}
            onValueChange={(v) => setFilter(v as typeof filter)}
            buttons={[
              { value: 'open', label: 'Open' },
              { value: 'done', label: 'Resolved' },
              { value: 'all', label: 'All' },
            ]}
          />
        </View>
      }
      ListEmptyComponent={<Text style={styles.empty}>{error ? error.message : 'No issues here.'}</Text>}
      renderItem={({ item }) => (
        <Card mode="outlined" onPress={() => onOpen(item)}>
          <Card.Title
            title={item.title}
            subtitle={`${item.tenancies?.properties?.title ?? ''} · ${item.category} · ${item.created_at.slice(0, 10)}`}
            right={() => (
              <View style={styles.right}>
                {item.priority === 'urgent' && (
                  <Chip compact style={styles.urgent}>
                    Urgent
                  </Chip>
                )}
                <Chip compact>{ISSUE_STATUS_LABEL[item.status]}</Chip>
              </View>
            )}
          />
        </Card>
      )}
    />
  );
}

const styles = StyleSheet.create({
  loader: { marginTop: 48 },
  list: { padding: 16, gap: 12, paddingBottom: 96 },
  gap: { gap: 12 },
  empty: { textAlign: 'center', marginTop: 32, opacity: 0.7 },
  right: { marginRight: 12, gap: 4, alignItems: 'flex-end' },
  urgent: { backgroundColor: '#FDE2DD' },
});
