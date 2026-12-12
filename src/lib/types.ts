export type Role = 'landlord' | 'tenant';

export type Profile = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  roles: Role[];
  upi_vpa: string | null;
  kyc_status: 'none' | 'pending' | 'verified' | 'rejected';
};

export type PropertyCategory = 'residential' | 'commercial' | 'agricultural';

export const PROPERTY_TYPES = {
  residential: [
    ['1rk', '1RK'],
    ['studio', 'Studio'],
    ['1bhk', '1BHK'],
    ['2bhk', '2BHK'],
    ['3bhk_plus', '3BHK+'],
    ['independent_house', 'Independent house'],
    ['pg_room', 'PG room'],
  ],
  commercial: [
    ['shop', 'Shop'],
    ['office', 'Office'],
    ['warehouse', 'Warehouse'],
    ['godown', 'Godown'],
    ['parking', 'Parking'],
  ],
  agricultural: [
    ['open_land', 'Open land'],
    ['agricultural_land', 'Agricultural land'],
    ['garden', 'Garden'],
    ['other', 'Other'],
  ],
} as const satisfies Record<PropertyCategory, readonly (readonly [string, string])[]>;

export type PropertyType = (typeof PROPERTY_TYPES)[PropertyCategory][number][0];

export function propertyTypeLabel(t: string): string {
  for (const list of Object.values(PROPERTY_TYPES)) {
    const hit = list.find(([v]) => v === t);
    if (hit) return hit[1];
  }
  return t;
}

export type Property = {
  id: string;
  landlord_id: string;
  title: string;
  category: PropertyCategory;
  type: PropertyType;
  address: string;
  locality: string;
  city: string;
  state: string;
  lat: number | null;
  lng: number | null;
  area: number | null;
  area_unit: 'sqft' | 'acre';
  furnishing: 'unfurnished' | 'semi' | 'full' | null;
  description: string;
  expected_rent: number | null;
  expected_deposit: number | null;
  status: 'vacant' | 'occupied' | 'under_notice';
  listed_publicly: boolean;
  property_photos?: { id: string; storage_path: string; sort_order: number }[];
};
