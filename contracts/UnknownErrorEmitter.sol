// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Emits a revert with arbitrary selector + payload to simulate unknown custom errors
contract UnknownErrorEmitter {
	function revertWith(bytes4 selector, bytes calldata payload) external pure {
		bytes memory data = abi.encodePacked(selector, payload);
		assembly {
			revert(add(data, 32), mload(data))
		}
	}
}


