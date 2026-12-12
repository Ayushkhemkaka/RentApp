import { useLocalSearchParams } from 'expo-router';

import { ExpensesScreen } from '@/features/properties/owner';

export default function PropertyExpenses() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ExpensesScreen propertyId={id} />;
}
