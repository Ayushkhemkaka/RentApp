import { useLocalSearchParams } from 'expo-router';

import { InspectionScreen } from '@/features/inspections/InspectionScreen';

export default function Route() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <InspectionScreen tenancyId={id} />;
}
