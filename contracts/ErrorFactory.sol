// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Contract exposing functions that intentionally revert in different ways
/// to facilitate testing of error parsing utilities.
contract ErrorFactory {
	// Custom errors
	error Unauthorized(address caller);
	struct Item {
		uint256 amount;
		string note;
	}
	error Complex(address user, uint256[] amounts, bytes data, Item meta);

	// --- Standard revert patterns ---
	function requireFail() external pure {
		require(false, "Require failed");
	}

	function revertString() external pure {
		revert("String revert");
	}

	// Revert with no data ("0x")
	function revertNoData() external pure {
		assembly {
			revert(0, 0)
		}
	}

	// --- Panic scenarios (will encode Panic(uint256)) ---
	function panicAssert() external pure {
		assert(false);
	}

	function panicDivByZero() external pure returns (uint256) {
		uint256 a = 1;
		uint256 b = 0;
		return a / b; // Panic(0x12)
	}

	function panicOutOfBounds() external pure returns (uint256) {
		uint256[] memory arr = new uint256[](1);
		return arr[1]; // Panic(0x32)
	}

	function panicOverflow() external pure returns (uint8) {
		uint8 x = 255;
		x += 1; // Panic(0x11)
		return x;
	}

	// --- Custom errors ---
	function customUnauthorized() external view {
		revert Unauthorized(msg.sender);
	}

	function customComplex() external pure {
		uint256[] memory amounts = new uint256[](3);
		amounts[0] = 1;
		amounts[1] = 2;
		amounts[2] = 3;
		Item memory meta = Item({amount: 42, note: "meta"});
		revert Complex(address(0xBEEF), amounts, hex"aabbccdd", meta);
	}

	// --- Non-reverting but zero return data ---
	// Calling this expecting a uint256 will yield empty (0x) data,
	// allowing tests to assert ContractFunctionZeroDataError handling.
	function returnNoData() external pure returns (uint256) {
		assembly {
			return(0, 0)
		}
	}
}


