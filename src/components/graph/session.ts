import type { Viewport } from '@xyflow/react';
import { GraphHistory } from '../../domain/graph';

/**
 * Graph state that outlives the graph screen: the editor unmounts when another screen opens,
 * and coming back should keep Undo, the zoom and the scroll position, as switching tabs does in VS Code.
 */
export type GraphSession = { history: GraphHistory; viewport?: Viewport; focusedNodeId?: string };

const sessions = new Map<string, GraphSession>();
/** A few recently opened projects keep their state; older ones are dropped to bound the memory the Undo snapshots hold. */
export const GRAPH_SESSION_LIMIT = 3;

/** Returns the session for a key (project and loaded save), creating it on first use. */
export function graphSession(key: string): GraphSession {
  let session = sessions.get(key);
  if (session) sessions.delete(key);
  else session = { history: new GraphHistory() };
  sessions.set(key, session);
  for (const old of sessions.keys()) { if (sessions.size <= GRAPH_SESSION_LIMIT) break; sessions.delete(old); }
  return session;
}
