import { getSite } from '../../src/lib/site';

export const dynamic = 'force-static';

export function GET(): Response {
  return Response.json(getSite().graph);
}
