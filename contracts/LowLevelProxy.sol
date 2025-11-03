// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Minimal proxy that performs low-level calls and bubbles exact revert data.
contract LowLevelProxy {
	function callAndBubble(address target, bytes calldata input)
		external
		returns (bytes memory output)
	{
		(bool ok, bytes memory data) = target.call(input);
		if (!ok) {
			assembly {
				revert(add(data, 32), mload(data))
			}
		}
		return data;
	}
}


