import { useLocalSearchParams } from 'expo-router';

import { AgreementScreen } from '@/features/agreements/AgreementScreen';

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <AgreementScreen tenancyId={id} />;
}
