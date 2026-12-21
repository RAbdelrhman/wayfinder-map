/** These routes stay mounted across authentication and own their destination. */
export function ownsSignInDestination(path: string) {
  return path === '/map' || path.startsWith('/open/');
}
