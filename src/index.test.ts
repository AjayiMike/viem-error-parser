import {
    AbiDecodingZeroDataError,
    BaseError,
    ContractFunctionExecutionError,
    encodeErrorResult,
    ExecutionRevertedError,
    getContractError,
} from "viem";
import { describe, expect, test } from "vitest";
import { parseError } from ".";
import { baycContractConfig } from "./abi";

describe("parseError", () => {
    test("revert reason (Error(string))", () => {
        const data = encodeErrorResult({
            abi: [
                {
                    type: "error",
                    name: "Error",
                    inputs: [{ name: "reason", type: "string" }],
                },
            ],
            errorName: "Error",
            args: ["Sale must be active to mint Ape"],
        });
        const error = getContractError(
            new BaseError("An RPC error occurred", {
                cause: {
                    code: 3,
                    data,
                    message:
                        "execution reverted: Sale must be active to mint Ape",
                } as any,
            }),
            {
                abi: baycContractConfig.abi,
                functionName: "mintApe",
                args: [1n],
                sender: "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
            }
        );
        expect(parseError(error)).toBe("Sale must be active to mint Ape");
    });

    test("custom error name", () => {
        const customAbi = [
            {
                type: "error",
                name: "AccessDeniedError",
                inputs: [{ name: "a", type: "string" }],
            },
        ] as const;
        const data = encodeErrorResult({
            abi: customAbi as any,
            errorName: "AccessDeniedError",
            args: ["you do not have access ser"],
        });
        const error = getContractError(
            new BaseError("An RPC error occurred", {
                cause: {
                    code: 3,
                    data,
                    message: "execution reverted: AccessDeniedError",
                } as any,
            }),
            {
                abi: customAbi as any,
                functionName: "mint",
                args: [],
                sender: "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
            }
        );
        expect(parseError(error)).toBe("AccessDeniedError");
    });

    test("signature when error not on ABI", () => {
        const customAbi = [
            {
                type: "error",
                name: "AccessDeniedError",
                inputs: [{ name: "a", type: "string" }],
            },
        ] as const;
        const data = encodeErrorResult({
            abi: customAbi as any,
            errorName: "AccessDeniedError",
            args: ["nope"],
        });
        // ABI missing the error → use empty ABI
        const error = getContractError(
            new BaseError("An RPC error occurred", {
                cause: { code: 3, data, message: "execution reverted" } as any,
            }),
            {
                abi: [] as any,
                functionName: "foo",
                args: [],
                sender: "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
            }
        );
        // Manually override raw on cause to ensure signature path used
        // (getContractError pulls signature from decodeErrorResult failure)
        (error.cause as any).raw = data;
        const sig = data.slice(0, 10);
        expect(parseError(error)).toBe(sig);
    });

    test("zero data", () => {
        const error = getContractError(new AbiDecodingZeroDataError(), {
            abi: baycContractConfig.abi,
            functionName: "mintApe",
            args: [1n],
            sender: "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
        });
        expect(parseError(error)).toBe(
            'The contract function "mintApe" returned no data ("0x").'
        );
    });

    test("execution reverted (no data, message only)", () => {
        const error = getContractError(
            new BaseError("An RPC error occurred", {
                cause: {
                    code: 3,
                    message: "execution reverted: Not allowed",
                } as any,
            }),
            {
                abi: baycContractConfig.abi,
                functionName: "mintApe",
                args: [1n],
                sender: "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
            }
        );
        expect(parseError(error)).toBe("execution reverted: Not allowed");
    });

    test("non-viem Error instance", () => {
        const err = new Error("Boom");
        expect(parseError(err)).toBe("Boom");
    });

    test("string error", () => {
        expect(parseError("foo")).toBe("foo");
    });

    test("unknown object", () => {
        expect(parseError({})).toBe("Unknown error");
    });

    test("ContractFunctionExecutionError with ExecutionReverted cause", () => {
        const cause = new ExecutionRevertedError({
            message: "execution reverted: Shucks",
        });
        const error = new ContractFunctionExecutionError(cause as any, {
            abi: baycContractConfig.abi as any,
            functionName: "mintApe",
            args: [1n],
        });
        expect(parseError(error)).toBe(
            "Execution reverted with reason: Shucks."
        );
    });
});
