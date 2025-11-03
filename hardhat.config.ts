import hardhatViem from "@nomicfoundation/hardhat-viem";
import toolbox from "@nomicfoundation/hardhat-toolbox-viem";
import { HardhatUserConfig } from "hardhat/types/config";

const config: HardhatUserConfig = {
    plugins: [toolbox, hardhatViem],
    solidity: {
        version: "0.8.24",
        settings: {
            optimizer: { enabled: true, runs: 200 },
        },
    },
};

export default config;
