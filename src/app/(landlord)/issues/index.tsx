import { router } from 'expo-router';

import { IssueList } from '@/features/issues/IssueList';

export default function LandlordIssues() {
  return <IssueList onOpen={(i) => router.push(`/issues/${i.id}`)} />;
}
