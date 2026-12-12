/** A repository name only. The owner always comes from the active GitHub.com account. */
export function validRepoName(name: string): boolean {
  return /^[A-Za-z0-9._-]{1,100}$/.test(name) && !/^\.+$|\.git$/i.test(name);
}
