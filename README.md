Extract the **real** error message from `viem` contract call errors.

## Installation

`````bash
pnpm add viem-error-parser viem
# or
npm install viem-error-parser viem
# or
yarn add viem-error-parser viem

````ts
import { parseViemError } from 'viem-error-parser';
import { BaseError } from 'viem';

try {
  await contract.write.transfer([to, amount]);
} catch (error) {
  const message = parseViemError(error);
  toast.error(message ?? 'Transaction failed');
}```

Supports:
Revert strings (execution reverted: ...)
Custom errors (Unauthorized(), TransferFailed(address))
Panic(0x32), Error(string)
shortMessage from BaseError

Zero dependencies. Tree-shakable. TypeScript.

`````
