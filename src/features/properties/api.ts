import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';

import { supabase } from '@/lib/supabase';
import type { Property } from '@/lib/types';

const PHOTO_BUCKET = 'property-photos';
// category, status, lat and lng are computed fields (derived from type, tenancies and location)
const PROPERTY_SELECT = '*, category, status, lat, lng, property_photos(id, storage_path, sort_order)';

export function photoUrl(path: string): string {
  return supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
}

export function useProperties(landlordId: string | undefined) {
  return useQuery({
    queryKey: ['properties', landlordId],
    enabled: !!landlordId,
    queryFn: async () => {
      // owned + co-managed properties
      const { data, error } = await supabase
        .rpc('my_properties')
        .select(PROPERTY_SELECT);
      if (error) throw error;
      return data as unknown as Property[];
    },
  });
}

export function useProperty(id: string | undefined) {
  return useQuery({
    queryKey: ['property', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('properties')
        .select(PROPERTY_SELECT)
        .eq('id', id!)
        .single();
      if (error) throw error;
      return data as Property;
    },
  });
}

export type PropertyInput = Omit<Property, 'id' | 'landlord_id' | 'status' | 'property_photos' | 'lat' | 'lng'> & {
  coords: { lat: number; lng: number } | null;
};

async function uploadPhotos(landlordId: string, propertyId: string, uris: string[], startAt: number) {
  for (const [i, uri] of uris.entries()) {
    const ext = uri.split('.').pop()?.split('?')[0]?.toLowerCase() || 'jpg';
    const path = `${landlordId}/${propertyId}/${randomUUID()}.${ext}`;
    const body = await (await fetch(uri)).arrayBuffer();
    const { error } = await supabase.storage
      .from(PHOTO_BUCKET)
      .upload(path, body, { contentType: ext === 'png' ? 'image/png' : 'image/jpeg' });
    if (error) throw error;
    const { error: rowErr } = await supabase
      .from('property_photos')
      .insert({ property_id: propertyId, storage_path: path, sort_order: startAt + i });
    if (rowErr) throw rowErr;
  }
}

function toRow(input: PropertyInput) {
  // category is derived from the type in the database, so it is not written
  const { coords, category: _category, ...rest } = input;
  return { ...rest, location: coords ? `SRID=4326;POINT(${coords.lng} ${coords.lat})` : null };
}

export function useSaveProperty(landlordId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { id?: string; input: PropertyInput; newPhotos: string[]; existingCount: number }) => {
      let id = args.id;
      if (id) {
        const { error } = await supabase.from('properties').update(toRow(args.input)).eq('id', id);
        if (error) throw error;
      } else {
        const { data, error } = await supabase
          .from('properties')
          .insert({ ...toRow(args.input), landlord_id: landlordId })
          .select('id')
          .single();
        if (error) throw error;
        id = data.id as string;
      }
      await uploadPhotos(landlordId, id, args.newPhotos, args.existingCount);
      return id;
    },
    onSuccess: (id) => {
      qc.invalidateQueries({ queryKey: ['properties'] });
      qc.invalidateQueries({ queryKey: ['property', id] });
    },
  });
}

export function useDeletePhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (photo: { id: string; storage_path: string; propertyId: string }) => {
      await supabase.storage.from(PHOTO_BUCKET).remove([photo.storage_path]);
      const { error } = await supabase.from('property_photos').delete().eq('id', photo.id);
      if (error) throw error;
      return photo.propertyId;
    },
    onSuccess: (propertyId) => {
      qc.invalidateQueries({ queryKey: ['property', propertyId] });
      qc.invalidateQueries({ queryKey: ['properties'] });
    },
  });
}
