/** Error carrying the HTTP status the modular feature asset route must return. */
export class ModularFeatureError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "ModularFeatureError";
    this.status = status;
  }
}
