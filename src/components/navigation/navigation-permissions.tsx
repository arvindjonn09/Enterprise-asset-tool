'use client';

import { useEffect, useState } from 'react';
import { knowledgeUrl } from '@/lib/knowledge-base/types';

export function useKnowledgeNavigation(financialOnly: boolean) {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    if (financialOnly) return;
    const controller = new AbortController();
    fetch(`${knowledgeUrl}?access=1`, { cache: 'no-store', signal: controller.signal })
      .then(response => { if (!controller.signal.aborted) setAllowed(response.status === 204); })
      .catch(() => {});
    return () => controller.abort();
  }, [financialOnly]);
  return !financialOnly && allowed;
}
