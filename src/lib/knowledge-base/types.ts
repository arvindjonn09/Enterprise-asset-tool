export type KeyDetail = { label: string; value: string };

export type EntryDraft = {
  title: string;
  category: string;
  details: KeyDetail[];
  body: string;
  tags: string[];
  related: string[];
};

export type EntrySummary = {
  id: string;
  title: string;
  category: string;
  pinned: boolean;
  updatedAt: string;
  tags: string[];
  snippet: string;
};

export type RelatedEntry = { id: string; title: string; status: 'active' | 'archived' };

export type Entry = Omit<EntryDraft, 'related'> & RelatedEntry & {
  revision: number;
  updatedAt: string;
  pinned: boolean;
  related: RelatedEntry[];
  events: {
    action: string;
    actor: string;
    createdAt: string;
    revision: number;
  }[];
};

export type EntrySnapshot = EntryDraft & { status: Entry['status'] };
export type EntryList = { entries: EntrySummary[]; counts: Record<string, number>; total: number; pinned: number; page: number; pages: number };

export type ImportRow = Omit<EntryDraft, 'category' | 'related'> & { number: number };
export type ImportReview = {
  token: string;
  preview: (Pick<EntryDraft, 'title' | 'details' | 'body' | 'tags'> & {
    category?: string;
    rows: number[];
    status: 'new' | 'update' | 'unchanged' | 'check';
    message?: string;
  })[];
};

export const knowledgeUrl = '/api/knowledge-base';

export class KnowledgeRequestError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

export async function requestKnowledge<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new KnowledgeRequestError(data?.error || 'Unable to complete the Knowledge base request.', response.status);
  return data;
}

export function jsonRequest(method: 'POST' | 'PATCH', value: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) };
}
