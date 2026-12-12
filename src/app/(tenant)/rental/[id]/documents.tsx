import { useLocalSearchParams } from 'expo-router';

import { DocumentsScreen } from '@/features/documents/DocumentsScreen';

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <DocumentsScreen tenancyId={id} />;
}
