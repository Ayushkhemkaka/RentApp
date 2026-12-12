import { useLocalSearchParams } from 'expo-router';

import { IssueDetail } from '@/features/issues/IssueDetail';

export default function LandlordIssue() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <IssueDetail id={id} />;
}
