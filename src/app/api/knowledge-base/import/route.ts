import { knowledgeContext, knowledgeFailure, knowledgeJson } from '@/lib/knowledge-base/api';
import { importEntries } from '@/lib/knowledge-base/core.mjs';
import { readJsonObject } from '@/lib/http/request-body';

export async function POST(request: Request) {
  try {
    const { db, user } = knowledgeContext(request, 'manage_knowledge_base');
    const input = await readJsonObject(request, 3 * 1024 * 1024);
    return knowledgeJson(importEntries(db, user, input));
  } catch (error) {
    return knowledgeFailure(request, error);
  }
}
