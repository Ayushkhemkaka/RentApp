import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { supabase } from '@/lib/supabase';

import { uploadPrivate } from '../tenancies/api';

export type IssueStatus = 'open' | 'acknowledged' | 'in_progress' | 'resolved' | 'closed';

export const ISSUE_CATEGORIES = [
  ['plumbing', 'Plumbing'],
  ['electrical', 'Electrical'],
  ['appliance', 'Appliance'],
  ['structural', 'Structural'],
  ['pest', 'Pest'],
  ['neighbour', 'Neighbour'],
  ['payment', 'Payment'],
  ['other', 'Other'],
] as const;

export const ISSUE_STATUS_LABEL: Record<IssueStatus, string> = {
  open: 'Open',
  acknowledged: 'Acknowledged',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
};

export type Issue = {
  id: string;
  tenancy_id: string;
  raised_by: string;
  category: string;
  priority: 'low' | 'normal' | 'urgent';
  title: string;
  description: string;
  status: IssueStatus;
  created_at: string;
  resolved_at: string | null;
  tenancies: { properties: { title: string; landlord_id: string } | null } | null;
};

export type IssueEvent = {
  id: string;
  author_id: string;
  kind: 'comment' | 'status' | 'photo';
  body: string | null;
  status: IssueStatus | null;
  photo_path: string | null;
  created_at: string;
  author: { name: string } | null;
};

/** All issues visible to the user (RLS limits them to the user's tenancies). */
export function useIssues() {
  return useQuery({
    queryKey: ['issues'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('issues')
        .select('*, resolved_at, tenancies(properties(title, landlord_id))')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data as unknown as Issue[];
    },
  });
}

export function useIssue(id: string | undefined) {
  return useQuery({
    queryKey: ['issue', id],
    enabled: !!id,
    queryFn: async () => {
      const [issue, events] = await Promise.all([
        supabase.from('issues').select('*, resolved_at, tenancies(properties(title, landlord_id))').eq('id', id!).single(),
        supabase
          .from('issue_events')
          .select('*, author:profiles!issue_events_author_id_fkey(name)')
          .eq('issue_id', id!)
          .order('created_at'),
      ]);
      if (issue.error) throw issue.error;
      if (events.error) throw events.error;
      return { issue: issue.data as unknown as Issue, events: events.data as unknown as IssueEvent[] };
    },
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['issues'] });
    qc.invalidateQueries({ queryKey: ['issue'] });
  };
}

export function useRaiseIssue(userId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (args: {
      tenancyId: string;
      category: string;
      priority: string;
      title: string;
      description: string;
      photos: string[];
    }) => {
      const { data, error } = await supabase
        .from('issues')
        .insert({
          tenancy_id: args.tenancyId,
          raised_by: userId,
          category: args.category,
          priority: args.priority,
          title: args.title,
          description: args.description,
        })
        .select('id')
        .single();
      if (error) throw error;
      for (const uri of args.photos) {
        const path = await uploadPrivate('issues', args.tenancyId, uri);
        await supabase.from('issue_events').insert({ issue_id: data.id, author_id: userId, kind: 'photo', photo_path: path });
      }
      return data.id as string;
    },
    onSuccess: invalidate,
  });
}

export function useComment(userId: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (args: { issue: Issue; body?: string; photo?: string }) => {
      const photo_path = args.photo ? await uploadPrivate('issues', args.issue.tenancy_id, args.photo) : null;
      const { error } = await supabase.from('issue_events').insert({
        issue_id: args.issue.id,
        author_id: userId,
        kind: photo_path ? 'photo' : 'comment',
        body: args.body ?? null,
        photo_path,
      });
      if (error) throw error;
    },
    onSuccess: invalidate,
  });
}

export function useSetIssueStatus() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (args: { p_issue: string; p_status: IssueStatus; p_note?: string }) => {
      const { error } = await supabase.rpc('set_issue_status', args);
      if (error) throw error;
    },
    onSuccess: invalidate,
  });
}
