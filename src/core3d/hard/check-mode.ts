// Check mode: a build that runs every statement's placement and size checks but not the costly
// solid work. While it is on, features and patterns stop after their checks (the body is left as
// it was), and the build (`build.ts`) skips unions and finishes. One build at a time sets it.

let on = false;

/** True while a check build runs. */
export const checking = (): boolean => on;

/** Runs `fn` with check mode on; it is off again after, also when `fn` throws. */
export async function withChecking<T>(fn: () => Promise<T>): Promise<T> {
  const was = on;
  on = true;
  try {
    return await fn();
  } finally {
    on = was;
  }
}
