export class MetricsUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MetricsUsageError";
  }
}
