// A request that never answers must fail like one that errors. The browser puts
// no limit on fetch(), and each poller waits for its last call, so one dead
// connection (a phone changing networks) froze that poll until a reload.
export const REQUEST_MS = 30000;
export const PLAYERS_MS = 180000;       // the 14 MB player list, on a slow line

export const timeLimit = (ms = REQUEST_MS) =>
  (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined);
