import { router } from 'expo-router';
import { Button } from 'react-native-paper';

import { IssueList } from '@/features/issues/IssueList';

export default function MyIssues() {
  return (
    <IssueList
      onOpen={(i) => router.push(`/my-issues/${i.id}`)}
      header={
        <Button mode="contained" icon="plus" onPress={() => router.push('/my-issues/new')}>
          Raise an issue
        </Button>
      }
    />
  );
}
