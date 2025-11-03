import { describe, it, before, beforeEach } from "node:test";
import { expect } from "chai";
import { network, artifacts } from "hardhat";
import { encodeFunctionData, type Abi } from "viem";

import { parseError, parseErrorMessage } from "../src/index.js";

describe("ErrorFactory – error parsing", function () {
    let viemClient: any;
    let errorFactory: any;
    let unknownEmitter: any;
    let lowLevelProxy: any;
    let efAbi: Abi;

    async function capture(promise: Promise<any>): Promise<unknown> {
        try {
            await promise;
        } catch (e) {
            return e;
        }
        throw new Error("Expected call to throw");
    }

    before(async function () {
        const { viem } = await network.connect();
        viemClient = viem;
        const ef = await artifacts.readArtifact("ErrorFactory");
        efAbi = ef.abi as Abi;
    });

    beforeEach(async function () {
        errorFactory = await viemClient.deployContract("ErrorFactory");
        unknownEmitter = await viemClient.deployContract("UnknownErrorEmitter");
        lowLevelProxy = await viemClient.deployContract("LowLevelProxy");
    });

    it("parses revert string from require()", async function () {
        const thrown = await capture(errorFactory.read.requireFail());

        expect(thrown).to.not.equal(null);

        const details = parseError(thrown);
        expect(details.type).to.equal("RevertError");
        expect(details.name).to.equal("Error");
        expect(parseErrorMessage(thrown)).to.equal("Require failed");
    });

    it("parses revert string from revert()", async function () {
        const thrown = await capture(errorFactory.read.revertString());
        expect(thrown).to.not.equal(null);

        const details = parseError(thrown);
        expect(details.type).to.equal("RevertError");
        expect(details.name).to.equal("Error");
        expect(parseErrorMessage(thrown)).to.equal("String revert");
    });

    it("handles revert with no data (0x)", async function () {
        const thrown = await capture(errorFactory.read.revertNoData());
        expect(thrown).to.not.equal(null);

        const details = parseError(thrown);
        expect(details.type).to.equal("EmptyError");
        expect(details.selector).to.equal(null);
    });

    it("handles zero return data decoding (ContractFunctionZeroDataError)", async function () {
        const thrown = await capture(errorFactory.read.returnNoData());
        expect(thrown).to.not.equal(null);

        const details = parseError(thrown);
        expect(details.type).to.equal("EmptyError");
        expect(parseErrorMessage(thrown)).to.match(/no data/i);
    });

    it("decodes custom error Unauthorized(address)", async function () {
        const thrown = await capture(errorFactory.read.customUnauthorized());
        expect(thrown).to.not.equal(null);

        const details = parseError(thrown, { abi: [efAbi as any] });
        expect(details.type).to.equal("CustomError");
        expect(details.name).to.equal("Unauthorized");
        expect(details.args && details.args.length).to.equal(1);
    });

    it("decodes Panic(uint256) for division by zero", async function () {
        const thrown = await capture(errorFactory.read.panicDivByZero());
        expect(thrown).to.not.equal(null);

        const details = parseError(thrown);
        expect(details.type).to.equal("CustomError");
        expect(details.name).to.equal("Panic");
        expect(details.args && details.args.length).to.equal(1);
        // 0x12 is the division-by-zero panic code
        expect(details.args?.[0]).to.equal(0x12n);
    });

    it("decodes complex custom error signature", async function () {
        const thrown = await capture(errorFactory.read.customComplex());
        expect(thrown).to.not.equal(null);

        const details = parseError(thrown, { abi: [efAbi as any] });
        expect(details.type).to.equal("CustomError");
        expect(details.name).to.equal("Complex");
        expect(details.signature).to.be.a("string");
        expect(details.signature).to.match(/^Complex\(/);
    });

    it("falls back to unknown for unrecognized error selector", async function () {
        const thrown = await capture(
            unknownEmitter.read.revertWith(["0x12345678", "0xdeadbeef"])
        );
        expect(thrown).to.not.equal(null);

        const details = parseError(thrown);
        expect(details.type).to.equal("UnknownError");
        const acceptable = [null, "Unknown[0x12345678]"];
        expect(acceptable.includes(details.name as any)).to.equal(true);
    });

    it("bubbles revert string via LowLevelProxy and preserves decoding", async function () {
        const calldata = encodeFunctionData({
            abi: efAbi,
            functionName: "revertString",
            args: [],
        });
        const thrown = await capture(
            (lowLevelProxy as any).write.callAndBubble([
                errorFactory.address,
                calldata,
            ])
        );
        expect(thrown).to.not.equal(null);

        const details = parseError(thrown);
        expect(details.type).to.equal("RevertError");
        expect(details.reason).to.equal("String revert");
    });

    it("bubbles custom error via LowLevelProxy and preserves decoding", async function () {
        const calldata = encodeFunctionData({
            abi: efAbi,
            functionName: "customUnauthorized",
            args: [],
        });
        const thrown = await capture(
            (lowLevelProxy as any).write.callAndBubble([
                errorFactory.address,
                calldata,
            ])
        );
        expect(thrown).to.not.equal(null);

        const details = parseError(thrown, { abi: [efAbi as any] });
        expect(details.type).to.equal("CustomError");
        expect(details.name).to.equal("Unauthorized");
    });
});
