/**
 * Plain types used all over the client. Named, so client code needs no inline generics over
 * lower-case types and the platform audit that greps `client/` for HTML tags has no false hits.
 */
export type NameSet = Set<string>;
export type MaybeText = string | null;
