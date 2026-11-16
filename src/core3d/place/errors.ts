// Errors of the placement layer: what failed, where (names and metres) and the change that works.

export type PlaceCode =
  | "place.name"
  | "place.fit"
  | "place.contradiction"
  | "place.missing"
  | "place.relation"
  | "place.mesh";

export class PlaceError extends Error {
  readonly code: PlaceCode;
  readonly place: string;
  readonly retry: string;
  constructor(code: PlaceCode, message: string, place: string, retry: string) {
    super(`${message}${place ? ` ${place}.` : ""} Retry: ${retry}.`);
    this.name = "PlaceError";
    this.code = code;
    this.place = place;
    this.retry = retry;
  }
}
