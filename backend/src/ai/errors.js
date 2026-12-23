// AI provider errors. `retryable` means a quick second attempt may work.
export function aiError(
  message,
  { code = "AI_ERROR", status, retryable = false } = {},
) {
  return Object.assign(new Error(message), {
    name: "AiError",
    isAiError: true,
    code,
    status,
    retryable,
  });
}

export const notConfiguredError = (message = "AI is not configured") =>
  aiError(message, { code: "AI_NOT_CONFIGURED" });

// The model answered, but the output is unusable
export const outputError = (message) =>
  aiError(message, { code: "AI_BAD_OUTPUT", retryable: true });
