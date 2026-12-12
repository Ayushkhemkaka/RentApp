import { Chip } from 'react-native-paper';

import type { Property } from '@/lib/types';

const STYLE: Record<Property['status'], { label: string; bg: string; fg: string }> = {
  vacant: { label: 'Vacant', bg: '#FFF4D6', fg: '#7A5A00' },
  occupied: { label: 'Occupied', bg: '#D6EFE7', fg: '#14503F' },
  under_notice: { label: 'Under notice', bg: '#FDE2DD', fg: '#8A2A17' },
};

export function StatusChip({ status }: { status: Property['status'] }) {
  const s = STYLE[status];
  return (
    <Chip compact style={{ backgroundColor: s.bg }} textStyle={{ color: s.fg }}>
      {s.label}
    </Chip>
  );
}
