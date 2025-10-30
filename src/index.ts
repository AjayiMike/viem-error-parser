import {
    Abi,
    BaseError,
    ContractFunctionExecutionError,
    ContractFunctionRevertedError,
    ContractFunctionZeroDataError,
    decodeErrorResult,
    ExecutionRevertedError,
    Hex,
} from "viem";

/**
 * Extracts a concise, user-focused message from errors thrown by contract calls.
 *
 * Prioritizes Solidity revert reasons and custom error names. Falls back to
 * contextual short messages for other error types.
 */
export function parseError(error: unknown, options?: { abi?: Abi }): string {
    // If not a viem BaseError, do a best-effort extraction.
    if (!(error instanceof BaseError)) {
        if (isString(error)) return error;
        if (error && typeof error === "object" && "message" in (error as any))
            return String((error as any).message || "Unknown error");
        return "Unknown error";
    }

    // If the top-level is a ContractFunctionExecutionError, inspect its cause first.
    if (error instanceof ContractFunctionExecutionError) {
        const cause = error.cause;
        const message = extractFromKnownCauses(cause, options?.abi);
        if (message) return message;
    }

    // Walk the error tree for a ContractFunctionRevertedError (decoded reason/custom error).
    const reverted = error.walk(
        (e) => e instanceof ContractFunctionRevertedError
    ) as ContractFunctionRevertedError | null;
    if (reverted) {
        const reason =
            reverted.reason && reverted.reason !== "execution reverted"
                ? reverted.reason
                : undefined;
        const errorName = (reverted.data as any)?.errorName as
            | string
            | undefined;
        const signature = reverted.signature as Hex | undefined;
        if (reason) return reason;
        if (errorName) return errorName;

        // If the developer provided an ABI that may contain the error, try to decode now.
        if (options?.abi && reverted.raw && reverted.raw !== "0x") {
            try {
                const decoded = decodeErrorResult({
                    abi: options.abi as any,
                    data: reverted.raw,
                });
                return decoded.errorName;
            } catch {}
        }

        return signature || reverted.shortMessage || "Reverted";
    }

    // Execution reverted (without ABI-decoded reason).
    const executionReverted = error.walk(
        (e) => e instanceof ExecutionRevertedError
    ) as ExecutionRevertedError | null;
    if (executionReverted) return executionReverted.shortMessage;

    // Zero data (no return) from contract function.
    const zeroData = error.walk(
        (e) => e instanceof ContractFunctionZeroDataError
    ) as ContractFunctionZeroDataError | null;
    if (zeroData) return zeroData.shortMessage;

    // Fallback to the most concise message on the error.
    return error.shortMessage || "An unknown error occurred. Please try again.";
}

function extractFromKnownCauses(cause: unknown, abi?: Abi): string | undefined {
    if (!(cause instanceof BaseError)) return undefined;

    if (cause instanceof ContractFunctionRevertedError) {
        const reason =
            cause.reason && cause.reason !== "execution reverted"
                ? cause.reason
                : undefined;
        const errorName = (cause.data as any)?.errorName as string | undefined;
        const signature = cause.signature as Hex | undefined;

        if (reason) return reason;
        if (errorName) return errorName;
        if (abi && (cause as any).raw && (cause as any).raw !== "0x") {
            try {
                const decoded = decodeErrorResult({
                    abi: abi,
                    data: (cause as any).raw,
                });
                return decoded.errorName;
            } catch {}
        }
        return signature || cause.shortMessage;
    }

    if (cause instanceof ExecutionRevertedError) return cause.shortMessage;
    if (cause instanceof ContractFunctionZeroDataError)
        return cause.shortMessage;

    return cause.shortMessage;
}

/**
 * Checks if a value is a string.
 * @param value - The value to check.
 * @returns True if the value is a string, false otherwise.
 */
function isString(value: unknown): value is string {
    return typeof value === "string";
}
