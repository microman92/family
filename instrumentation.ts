import type { Instrumentation } from 'next';
import { reportFailure } from '@/server/monitoring';

// Request URLs, messages and headers can contain private records or credentials.
export const onRequestError: Instrumentation.onRequestError = (_error, _request, context) => {
  reportFailure(context.routeType);
};
