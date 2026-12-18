/** Expected, client-facing errors from sign-up, the setup wizard and plans. */
export class OnboardingError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "OnboardingError";
  }
}
