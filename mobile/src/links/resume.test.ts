import { expect, it } from 'vitest';
import { ownsSignInDestination } from './resume';

it.each(['/map', '/open/map/M', '/open/ticket/T', '/open/prototype/P'])(
  'lets %s take precedence over a stale reconnect route',
  path => expect(ownsSignInDestination(path)).toBe(true),
);

it.each(['/signin', '/', '/ticket', '/canvas'])(
  'allows reconnect to restore the previous route from %s',
  path => expect(ownsSignInDestination(path)).toBe(false),
);
