import {
    Abi,
    BaseError,
    ContractFunctionExecutionError,
    ContractFunctionRevertedError,
    ContractFunctionZeroDataError,
    decodeErrorResult,
    ExecutionRevertedError,
    Hex,
    // Transaction errors
    InsufficientFundsError,
    FeeCapTooLowError,
    NonceMaxValueError,
    NonceTooLowError,
    NonceTooHighError,
    IntrinsicGasTooLowError,
    IntrinsicGasTooHighError,
    TipAboveFeeCapError,
    // User errors
    UserRejectedRequestError,
    // Network errors
    ChainDisconnectedError,
    HttpRequestError,
    WebSocketRequestError,
    // RPC errors
    InternalRpcError,
    InvalidInputRpcError,
    InvalidParamsRpcError,
    InvalidRequestRpcError,
    LimitExceededRpcError,
    MethodNotFoundRpcError,
    ParseRpcError,
    ResourceNotFoundRpcError,
    ResourceUnavailableRpcError,
    TransactionRejectedRpcError,
    UnknownRpcError,
    MethodNotSupportedRpcError,
    JsonRpcVersionUnsupportedError,
} from "viem";
import { formatAbiItem } from "viem/utils";

// ============================================================================
// TYPES AND ENUMS
// ============================================================================

/**
 * Categorized error types for better error handling
 */
enum ParsedErrorType {
    // Contract-specific errors
    EmptyError = "EmptyError", // Contract returned 0x (no data)
    RevertError = "RevertError", // require() or revert() with reason string
    CustomError = "CustomError", // Custom Solidity error (including Panic)

    // Transaction errors
    InsufficientFundsError = "InsufficientFundsError", // Not enough ETH for gas + value
    NonceError = "NonceError", // Transaction nonce issues
    GasError = "GasError", // Gas limit problems
    FeeError = "FeeError", // Gas fee/tip configuration issues

    // User interaction errors
    UserRejectedError = "UserRejectedError", // User cancelled transaction

    // Network/RPC errors
    RpcError = "RpcError", // JSON-RPC protocol errors
    NetworkError = "NetworkError", // Network connectivity issues
    ConnectionError = "ConnectionError", // Connection failures (HTTP/WS)
    ChainError = "ChainError", // Blockchain connection issues

    // Data validation errors
    InvalidInputError = "InvalidInputError", // Invalid input parameters

    // Fallback
    UnknownError = "UnknownError", // Unrecognized error type
}

/**
 * Structured error information
 */
type ParsedError = {
    // Core error information
    type: ParsedErrorType; // Categorized error type
    name: string | null; // Error name (e.g., "InsufficientBalance")
    reason: string | null; // Human-readable error reason
    shortMessage: string | null; // Short error description from viem

    // Technical details
    signature: string | null; // Error signature, e.g. "InvalidAmount(uint256,uint256)"
    selector: Hex | null; // 4-byte error selector (e.g., "0x12345678")
    data: Hex | null; // Raw error data from contract
    args: readonly unknown[] | null; // Error arguments/parameters
    code?: number | string | null; // Error code (mainly for RPC errors)

    // Original error reference
    originalError?: unknown; // Original error object for debugging
};

/**
 * Options for parsing errors
 */
interface ParseErrorOptions {
    abi?: Abi[]; // Array of contract ABIs for decoding custom errors
}

// ============================================================================
// MAIN PARSING FUNCTIONS
// ============================================================================

/**
 * Extracts a user-friendly message from any error
 */
function parseErrorMessage(
    error: unknown,
    options?: ParseErrorOptions
): string {
    const details = parseError(error, options);

    // Priority: reason > custom error name > short message > raw name
    if (details.reason) return details.reason;
    if (details.name && details.type === ParsedErrorType.CustomError) {
        return details.name;
    }
    if (details.shortMessage) return details.shortMessage;
    if (details.name) return details.name;

    return "Unknown error occurred";
}

/**
 * Main error parsing function - converts any error to ParsedError
 */
function parseError(error: unknown, options?: ParseErrorOptions): ParsedError {
    // Handle non-BaseError cases
    if (!(error instanceof BaseError)) {
        return parseNonBaseError(error);
    }

    // Priority: contract-specific context first

    // 1. Contract execution wrapper → inspect cause tree
    if (error instanceof ContractFunctionExecutionError) {
        const fromCause = extractFromKnownCauses(error.cause, options);
        if (fromCause) return fromCause;
    }

    // 2. Contract function reverted (decoded or with raw data)
    const reverted = error.walk(
        (e) => e instanceof ContractFunctionRevertedError
    ) as ContractFunctionRevertedError | null;
    if (reverted) return parseRevertedError(reverted, options);

    // 3. Execution reverted (no ABI data)
    const executionReverted = error.walk(
        (e) => e instanceof ExecutionRevertedError
    ) as ExecutionRevertedError | null;
    if (executionReverted)
        return parseExecutionRevertedError(executionReverted);

    // 4. Zero data
    const zeroData = error.walk(
        (e) => e instanceof ContractFunctionZeroDataError
    ) as ContractFunctionZeroDataError | null;
    if (zeroData) {
        return createParsedError(ParsedErrorType.EmptyError, {
            reason: "Contract returned no data (possible non-existent contract)",
            originalError: error,
        });
    }

    // 4b. Raw revert data present somewhere in the chain (eg. CallExecutionError)
    const rawWithData = (error as any).walk((e: any) => {
        const d = (e?.data ?? e?.cause?.data) as any;
        const hex = typeof d === "string" ? d : d?.data;
        return typeof hex === "string" && hex.startsWith("0x");
    }) as any;
    if (rawWithData) {
        const d = (rawWithData.data ?? rawWithData.cause?.data) as any;
        const hex = (typeof d === "string" ? d : d?.data) as Hex | undefined;
        if (hex) return parseFromRevertData(hex, options);
    }

    // 4c. Some providers include revert data only inside `details` string
    const withDetails = (error as any).walk(
        (e: any) =>
            typeof e?.details === "string" &&
            e.details.includes("return data: 0x")
    ) as any;
    if (withDetails?.details) {
        const m = /return data:\s*(0x[0-9a-fA-F]+)/.exec(
            withDetails.details as string
        );
        if (m?.[1]) return parseFromRevertData(m[1] as Hex, options);
    }

    // 5. Transaction errors
    const transactionError = checkTransactionErrors(error);
    if (transactionError) return transactionError;

    // 6. User rejection
    const userRejection = checkUserRejection(error);
    if (userRejection) return userRejection;

    // 7. RPC errors
    const rpcError = checkRpcErrors(error);
    if (rpcError) return rpcError;

    // 8. Network/Connection errors
    const networkError = checkNetworkErrors(error);
    if (networkError) return networkError;

    // 9. Fallback to unknown error
    return createParsedError(ParsedErrorType.UnknownError, {
        reason: error.shortMessage || error.message || null,
        shortMessage: error.shortMessage || null,
        originalError: error,
    });
}

// ============================================================================
// ERROR TYPE CHECKERS
// ============================================================================

/**
 * Check for transaction-related errors
 */
function checkTransactionErrors(error: BaseError): ParsedError | null {
    // Insufficient funds - account lacks ETH for gas + value
    const insufficientFunds = findErrorInChain(error, InsufficientFundsError);
    if (insufficientFunds) {
        return createParsedError(ParsedErrorType.InsufficientFundsError, {
            reason: "Insufficient funds for transaction",
            shortMessage: insufficientFunds.shortMessage,
            originalError: error,
        });
    }

    // Nonce too low - transaction already executed or pending
    const nonceTooLow = findErrorInChain(error, NonceTooLowError);
    if (nonceTooLow) {
        return createParsedError(ParsedErrorType.NonceError, {
            reason: "Nonce too low",
            shortMessage: nonceTooLow.shortMessage,
            originalError: error,
        });
    }

    // Nonce too high - gap in nonce sequence
    const nonceTooHigh = findErrorInChain(error, NonceTooHighError);
    if (nonceTooHigh) {
        return createParsedError(ParsedErrorType.NonceError, {
            reason: "Nonce too high",
            shortMessage: nonceTooHigh.shortMessage,
            originalError: error,
        });
    }

    // Nonce at maximum value
    const nonceMax = findErrorInChain(error, NonceMaxValueError);
    if (nonceMax) {
        return createParsedError(ParsedErrorType.NonceError, {
            reason: "Nonce at maximum value",
            shortMessage: nonceMax.shortMessage,
            originalError: error,
        });
    }

    // Gas limit too low for transaction
    const gasLow = findErrorInChain(error, IntrinsicGasTooLowError);
    if (gasLow) {
        return createParsedError(ParsedErrorType.GasError, {
            reason: "Gas limit too low",
            shortMessage: gasLow.shortMessage,
            originalError: error,
        });
    }

    // Gas limit exceeds block limit
    const gasHigh = findErrorInChain(error, IntrinsicGasTooHighError);
    if (gasHigh) {
        return createParsedError(ParsedErrorType.GasError, {
            reason: "Gas limit too high",
            shortMessage: gasHigh.shortMessage,
            originalError: error,
        });
    }

    // Max fee per gas too low for current network conditions
    const feeCapLow = findErrorInChain(error, FeeCapTooLowError);
    if (feeCapLow) {
        return createParsedError(ParsedErrorType.FeeError, {
            reason: "Max fee per gas too low",
            shortMessage: feeCapLow.shortMessage,
            originalError: error,
        });
    }

    // Priority fee higher than max fee (EIP-1559)
    const tipAboveCap = findErrorInChain(error, TipAboveFeeCapError);
    if (tipAboveCap) {
        return createParsedError(ParsedErrorType.FeeError, {
            reason: "Priority fee exceeds max fee",
            shortMessage: tipAboveCap.shortMessage,
            originalError: error,
        });
    }

    return null;
}

/**
 * Check for user rejection
 */
function checkUserRejection(error: BaseError): ParsedError | null {
    // Check for UserRejectedRequestError instance
    const userRejected = findErrorInChain(error, UserRejectedRequestError);
    if (userRejected) {
        return createParsedError(ParsedErrorType.UserRejectedError, {
            reason: "User rejected the request",
            shortMessage: userRejected.shortMessage || "Transaction cancelled",
            originalError: error,
        });
    }

    // Check for common user rejection patterns (wallet-specific)
    const walked = error.walk((e) => {
        const err = e as any;
        return (
            err?.code === 4001 || // EIP-1193 user rejection
            err?.code === "ACTION_REJECTED" || // Some wallets use this
            err?.name === "UserRejectedRequestError" || // Named error
            (err?.message &&
                (err.message.includes("User rejected") || // Common message pattern
                    err.message.includes("User denied"))) // Alternative message
        );
    });

    if (walked) {
        return createParsedError(ParsedErrorType.UserRejectedError, {
            reason: "User rejected the request",
            shortMessage: "Transaction cancelled",
            originalError: error,
        });
    }

    return null;
}

/**
 * Check for network/connection errors
 */
function checkNetworkErrors(error: BaseError): ParsedError | null {
    // HTTP request failure
    const httpError = findErrorInChain(error, HttpRequestError);
    if (httpError) {
        return createParsedError(ParsedErrorType.NetworkError, {
            reason: "HTTP request failed",
            shortMessage: httpError.shortMessage,
            code: (httpError as any).status,
            originalError: error,
        });
    }

    // WebSocket connection failure
    const wsError = findErrorInChain(error, WebSocketRequestError);
    if (wsError) {
        return createParsedError(ParsedErrorType.ConnectionError, {
            reason: "WebSocket connection failed",
            shortMessage: wsError.shortMessage,
            originalError: error,
        });
    }

    // Blockchain network disconnected
    const chainDisconnected = findErrorInChain(error, ChainDisconnectedError);
    if (chainDisconnected) {
        return createParsedError(ParsedErrorType.ChainError, {
            reason: "Chain disconnected",
            shortMessage: chainDisconnected.shortMessage,
            originalError: error,
        });
    }

    return null;
}

/**
 * Check for RPC errors
 */
function checkRpcErrors(error: BaseError): ParsedError | null {
    // Internal JSON-RPC error
    const internalError = findErrorInChain(error, InternalRpcError);
    if (internalError) {
        return createParsedError(ParsedErrorType.RpcError, {
            reason: internalError.shortMessage || "Internal RPC error",
            shortMessage: internalError.shortMessage,
            code: internalError.code,
            originalError: error,
        });
    }

    // Invalid input parameters
    const invalidInput = findErrorInChain(error, InvalidInputRpcError);
    if (invalidInput) {
        return createParsedError(ParsedErrorType.InvalidInputError, {
            reason: invalidInput.shortMessage || "Invalid input",
            shortMessage: invalidInput.shortMessage,
            code: invalidInput.code,
            originalError: error,
        });
    }

    // Invalid method parameters
    const invalidParams = findErrorInChain(error, InvalidParamsRpcError);
    if (invalidParams) {
        return createParsedError(ParsedErrorType.RpcError, {
            reason: invalidParams.shortMessage || "Invalid parameters",
            shortMessage: invalidParams.shortMessage,
            code: invalidParams.code,
            originalError: error,
        });
    }

    // Invalid JSON-RPC request
    const invalidRequest = findErrorInChain(error, InvalidRequestRpcError);
    if (invalidRequest) {
        return createParsedError(ParsedErrorType.RpcError, {
            reason: invalidRequest.shortMessage || "Invalid request",
            shortMessage: invalidRequest.shortMessage,
            code: invalidRequest.code,
            originalError: error,
        });
    }

    // Method not found
    const methodNotFound = findErrorInChain(error, MethodNotFoundRpcError);
    if (methodNotFound) {
        return createParsedError(ParsedErrorType.RpcError, {
            reason: methodNotFound.shortMessage || "Method not found",
            shortMessage: methodNotFound.shortMessage,
            code: methodNotFound.code,
            originalError: error,
        });
    }

    // Rate limit exceeded
    const limitExceeded = findErrorInChain(error, LimitExceededRpcError);
    if (limitExceeded) {
        return createParsedError(ParsedErrorType.RpcError, {
            reason: limitExceeded.shortMessage || "Rate limit exceeded",
            shortMessage: limitExceeded.shortMessage,
            code: limitExceeded.code,
            originalError: error,
        });
    }

    // JSON parse error
    const parseError = findErrorInChain(error, ParseRpcError);
    if (parseError) {
        return createParsedError(ParsedErrorType.RpcError, {
            reason: parseError.shortMessage || "Parse error",
            shortMessage: parseError.shortMessage,
            code: parseError.code,
            originalError: error,
        });
    }

    // Resource not found
    const resourceNotFound = findErrorInChain(error, ResourceNotFoundRpcError);
    if (resourceNotFound) {
        return createParsedError(ParsedErrorType.RpcError, {
            reason: resourceNotFound.shortMessage || "Resource not found",
            shortMessage: resourceNotFound.shortMessage,
            code: resourceNotFound.code,
            originalError: error,
        });
    }

    // Resource unavailable
    const resourceUnavailable = findErrorInChain(
        error,
        ResourceUnavailableRpcError
    );
    if (resourceUnavailable) {
        return createParsedError(ParsedErrorType.RpcError, {
            reason: resourceUnavailable.shortMessage || "Resource unavailable",
            shortMessage: resourceUnavailable.shortMessage,
            code: resourceUnavailable.code,
            originalError: error,
        });
    }

    // Transaction rejected by node
    const transactionRejected = findErrorInChain(
        error,
        TransactionRejectedRpcError
    );
    if (transactionRejected) {
        return createParsedError(ParsedErrorType.RpcError, {
            reason: transactionRejected.shortMessage || "Transaction rejected",
            shortMessage: transactionRejected.shortMessage,
            code: transactionRejected.code,
            originalError: error,
        });
    }

    // Method not supported
    const methodNotSupported = findErrorInChain(
        error,
        MethodNotSupportedRpcError
    );
    if (methodNotSupported) {
        return createParsedError(ParsedErrorType.RpcError, {
            reason: methodNotSupported.shortMessage || "Method not supported",
            shortMessage: methodNotSupported.shortMessage,
            code: methodNotSupported.code,
            originalError: error,
        });
    }

    // JSON-RPC version not supported
    const jsonRpcVersionUnsupported = findErrorInChain(
        error,
        JsonRpcVersionUnsupportedError
    );
    if (jsonRpcVersionUnsupported) {
        return createParsedError(ParsedErrorType.RpcError, {
            reason:
                jsonRpcVersionUnsupported.shortMessage ||
                "JSON-RPC version not supported",
            shortMessage: jsonRpcVersionUnsupported.shortMessage,
            code: jsonRpcVersionUnsupported.code,
            originalError: error,
        });
    }

    // Unknown RPC error
    const unknownRpc = findErrorInChain(error, UnknownRpcError);
    if (unknownRpc) {
        return createParsedError(ParsedErrorType.RpcError, {
            reason: unknownRpc.shortMessage || "Unknown RPC error",
            shortMessage: unknownRpc.shortMessage,
            code: (unknownRpc as any).code,
            originalError: error,
        });
    }

    // Generic RPC error check (fallback)
    const rpc = error.walk(
        (e) => (e as any)?.name === "RpcRequestError"
    ) as any;
    if (rpc) {
        return createParsedError(ParsedErrorType.RpcError, {
            reason: rpc.shortMessage || rpc.message || "RPC request failed",
            shortMessage: rpc.shortMessage || null,
            data: rpc.data ?? null,
            code: rpc.code,
            originalError: error,
        });
    }

    return null;
}

// ============================================================================
// PARSING HELPERS
// ============================================================================

/**
 * Parse non-BaseError errors
 */
function parseNonBaseError(error: unknown): ParsedError {
    // String error
    if (typeof error === "string") {
        return createParsedError(ParsedErrorType.UnknownError, {
            reason: error,
        });
    }

    // Object error
    if (error && typeof error === "object") {
        const err = error as any;

        // Check for user rejection patterns
        if (err.code === 4001 || err.code === "ACTION_REJECTED") {
            return createParsedError(ParsedErrorType.UserRejectedError, {
                reason: err.message || "User rejected the request",
                code: err.code,
            });
        }

        // Check for RPC error patterns (negative error codes)
        if (err.code && typeof err.code === "number" && err.code < 0) {
            return createParsedError(ParsedErrorType.RpcError, {
                reason: err.message || "RPC error",
                code: err.code,
                data: err.data || null,
            });
        }

        // Error with message
        if (err.message) {
            return createParsedError(ParsedErrorType.UnknownError, {
                reason: String(err.message),
                code: err.code || null,
            });
        }
    }

    // Completely unknown
    return createParsedError(ParsedErrorType.UnknownError, {
        reason: null,
    });
}

/**
 * Extract error details from known cause types
 */
function extractFromKnownCauses(
    cause: unknown,
    options?: ParseErrorOptions
): ParsedError | undefined {
    if (!(cause instanceof BaseError)) return undefined;

    // Contract function reverted
    if (cause instanceof ContractFunctionRevertedError) {
        return parseRevertedError(cause, options);
    }

    // Execution reverted
    if (cause instanceof ExecutionRevertedError) {
        return parseExecutionRevertedError(cause);
    }

    // Zero data returned
    if (cause instanceof ContractFunctionZeroDataError) {
        return createParsedError(ParsedErrorType.EmptyError, {
            reason: "Contract returned no data",
            originalError: cause,
            data: "0x" as Hex,
        });
    }

    // Recursively parse the cause
    const parsed = parseError(cause, options);
    if (parsed.type !== ParsedErrorType.UnknownError) {
        return parsed;
    }

    // Unknown cause
    return createParsedError(ParsedErrorType.UnknownError, {
        reason: cause.shortMessage,
        originalError: cause,
    });
}

/**
 * Parse ContractFunctionRevertedError with ABI decoding
 */
function parseRevertedError(
    reverted: ContractFunctionRevertedError,
    options?: ParseErrorOptions
): ParsedError {
    const revertData = reverted.raw || null;
    const decodedErrorData = reverted.data || null;
    const selector =
        revertData && revertData !== "0x"
            ? (revertData.slice(0, 10) as Hex)
            : null;

    let errorName = (decodedErrorData as any)?.errorName as string | undefined;
    let args = (decodedErrorData as any)?.args as
        | readonly unknown[]
        | undefined;
    let type: ParsedErrorType = ParsedErrorType.UnknownError;
    let reason: string | null = reverted.reason || null;
    let signatureString: string | null = null;

    // Try to decode with provided ABIs
    if (
        !decodedErrorData &&
        !errorName &&
        options?.abi &&
        revertData &&
        revertData !== "0x"
    ) {
        for (const abi of options.abi) {
            try {
                const decoded = decodeErrorResult({
                    abi: abi as any,
                    data: revertData,
                });
                errorName = decoded.errorName;
                args = decoded.args;
                if (decoded.abiItem) {
                    signatureString = formatAbiItem(decoded.abiItem, {
                        includeName: true,
                    });
                }
                break; // Stop on first successful decode
            } catch {
                // Continue to next ABI
            }
        }
    }
    // If we had pre-decoded data, derive signature from it.
    if (!signatureString && (decodedErrorData as any)?.abiItem) {
        signatureString = formatAbiItem((decodedErrorData as any).abiItem, {
            includeName: true,
        });
    }

    // Determine error type and extract reason
    if (errorName === "Error") {
        // Standard revert with reason string
        type = ParsedErrorType.RevertError;
        reason = (args?.[0] as string) ?? reason;
        signatureString = signatureString || "Error(string)";
    } else if (errorName) {
        // Any other named error is a custom error
        type = ParsedErrorType.CustomError;
    } else if (revertData === "0x") {
        // Empty data
        type = ParsedErrorType.EmptyError;
    } else {
        // Unknown error with data
        type = ParsedErrorType.UnknownError;
    }

    return {
        type,
        name:
            errorName ??
            (reverted.signature
                ? `Unknown[${reverted.signature}]`
                : selector
                ? `Unknown[${selector}]`
                : null),
        reason,
        shortMessage: null,
        selector,
        args: args ?? (errorName ? [] : null),
        signature: signatureString,
        data: (revertData as Hex) ?? null,
        originalError: reverted,
    };
}

/**
 * Parse ExecutionRevertedError
 */
function parseExecutionRevertedError(
    error: ExecutionRevertedError
): ParsedError {
    let reason = (error.cause as any)?.reason || null;

    // Clean up the reason string
    if (reason) {
        reason = reason
            .replace("Execution reverted with reason: ", "")
            .replace("Execution reverted for an unknown reason.", "")
            .trim();
    }

    // Fallback to short message
    if (!reason && error.shortMessage) {
        reason = error.shortMessage
            .replace("Execution reverted", "")
            .replace(".", "")
            .trim();
    }

    return createParsedError(ParsedErrorType.RevertError, {
        name: "Error",
        reason: reason || "Execution reverted",
        args: [],
        originalError: error,
    });
}

/**
 * Parse using raw revert data when viem didn't build a ContractFunctionRevertedError
 */
function parseFromRevertData(
    rawData: Hex,
    options?: ParseErrorOptions
): ParsedError {
    const selector =
        rawData && rawData !== "0x" ? (rawData.slice(0, 10) as Hex) : null;

    // Try base standard errors first
    const baseErrorsAbi: Abi = [
        {
            type: "error",
            name: "Error",
            inputs: [{ name: "message", type: "string" }],
        } as any,
        {
            type: "error",
            name: "Panic",
            inputs: [{ name: "code", type: "uint256" }],
        } as any,
    ];

    let errorName: string | undefined;
    let args: readonly unknown[] | undefined;
    let signatureString: string | null = null;

    try {
        const decoded = decodeErrorResult({
            abi: baseErrorsAbi as any,
            data: rawData,
        });
        errorName = decoded.errorName;
        args = decoded.args;
        if (decoded.abiItem) {
            signatureString = formatAbiItem(decoded.abiItem as any, {
                includeName: true,
            });
        }
    } catch {}

    if (!errorName && options?.abi && rawData && rawData !== "0x") {
        for (const abi of options.abi) {
            try {
                const decoded = decodeErrorResult({
                    abi: abi as any,
                    data: rawData,
                });
                errorName = decoded.errorName;
                args = decoded.args;
                if (decoded.abiItem) {
                    signatureString = formatAbiItem(decoded.abiItem as any, {
                        includeName: true,
                    });
                }
                break;
            } catch {}
        }
    }

    let type: ParsedErrorType = ParsedErrorType.UnknownError;
    let reason: string | null = null;

    if (errorName === "Error") {
        type = ParsedErrorType.RevertError;
        reason = (args?.[0] as string) ?? null;
        signatureString = signatureString || "Error(string)";
    } else if (errorName) {
        type = ParsedErrorType.CustomError;
    } else if (rawData === "0x") {
        type = ParsedErrorType.EmptyError;
    } else {
        type = ParsedErrorType.UnknownError;
    }

    return {
        type,
        name: errorName ?? (selector ? `Unknown[${selector}]` : null),
        reason,
        shortMessage: null,
        selector,
        args: args ?? (errorName ? [] : null),
        signature: signatureString,
        data: rawData || null,
        originalError: rawData,
    };
}

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

/**
 * Find specific error type in error chain
 */
function findErrorInChain<T extends BaseError>(
    error: BaseError,
    ErrorClass: new (...args: any[]) => T
): T | null {
    return error.walk((e) => e instanceof ErrorClass) as T | null;
}

/**
 * Create a ParsedError object with defaults
 */
function createParsedError(
    type: ParsedErrorType,
    overrides: Partial<ParsedError> = {}
): ParsedError {
    return {
        type,
        name: null,
        reason: null,
        shortMessage: null,
        selector: null,
        args: null,
        signature: null,
        data: null,
        ...overrides,
    };
}

// ============================================================================
// EXPORTS
// ============================================================================

export { parseErrorMessage, parseError };

export type { ParsedErrorType as ExtractedErrorType };
export type { ParsedError as ExtractedContractError };
