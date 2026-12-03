import { knowledgeContext, knowledgeFailure, knowledgeJson } from '@/lib/knowledge-base/api';
import { archiveEntry, getEntry, getSnapshot, listEntries, saveEntry, togglePin } from '@/lib/knowledge-base/core.mjs';
import { readJsonObject } from '@/lib/http/request-body';

const editorLimit = 3 * 1024 * 1024;

export async function GET(request: Request) {
  try {
    const { db, user } = knowledgeContext(request, 'view_knowledge_base');
    const params = new URL(request.url).searchParams;
    if (params.get('access') === '1') return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    const id = params.get('id');
    const revision = params.get('revision');
    if (id !== null && revision !== null) return knowledgeJson({ snapshot: getSnapshot(db, user, id, Number(revision)) });
    if (id !== null) return knowledgeJson({ entry: getEntry(db, user, id) });
    return knowledgeJson(listEntries(db, user, {
      q: params.get('q') ?? '',
      category: params.get('category') ?? '',
      pinned: params.get('pinned') === '1',
      archived: params.get('archived') === '1',
      page: Number(params.get('page') ?? '1'),
    }));
  } catch (error) {
    return knowledgeFailure(request, error);
  }
}

export async function POST(request: Request) {
  try {
    const { db, user } = knowledgeContext(request, 'manage_knowledge_base');
    const input = await readJsonObject(request, editorLimit);
    if ('id' in input) return knowledgeJson({ error: 'Use PATCH to update an entry.' }, 400);
    return knowledgeJson(saveEntry(db, user, input, undefined), 201);
  } catch (error) {
    return knowledgeFailure(request, error);
  }
}

export async function PATCH(request: Request) {
  try {
    const { db, user } = knowledgeContext(request, 'manage_knowledge_base');
    const input = await readJsonObject(request, editorLimit);
    if (typeof input.id !== 'string' || !input.id.trim()) return knowledgeJson({ error: 'Entry ID required.' }, 400);
    switch (input.action) {
      case 'edit': return knowledgeJson(saveEntry(db, user, input, input.id));
      case 'archive': return knowledgeJson(archiveEntry(db, user, input));
      case 'pin': return knowledgeJson(togglePin(db, user, input));
      default: return knowledgeJson({ error: 'Choose a supported entry action.' }, 400);
    }
  } catch (error) {
    return knowledgeFailure(request, error);
  }
}
