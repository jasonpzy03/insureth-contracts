// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract FlightInsurancePayoutHelper {
    uint256 private constant BPS_DENOMINATOR = 10_000;

    struct PayoutConfig {
        uint256 minDelayThresholdMinutes;
        uint256 maxDelayThresholdMinutes;
        uint256 minDelayMultiplierBps;
        uint256 maxDelayMultiplierBps;
        uint256 cancellationMultiplierBps;
    }

    function calculatePayout(
        uint256 premium,
        uint8 status,
        int256 delayMinutes,
        PayoutConfig calldata config
    ) external pure returns (uint256) {
        if (premium == 0) {
            return 0;
        }

        if (status == 3) {
            return (premium * config.cancellationMultiplierBps) / BPS_DENOMINATOR;
        }

        if (status == 2 && delayMinutes > 0) {
            uint256 appliedMultiplierBps = getDelayPayoutMultiplierBps(
                uint256(delayMinutes),
                config
            );

            if (appliedMultiplierBps == 0) {
                return 0;
            }

            return (premium * appliedMultiplierBps) / BPS_DENOMINATOR;
        }

        return 0;
    }

    function calculateMaximumPayout(
        uint256 premium,
        PayoutConfig calldata config
    ) external pure returns (uint256) {
        return (premium * getMaximumPayoutMultiplierBps(config)) / BPS_DENOMINATOR;
    }

    function getDelayPayoutMultiplierBps(
        uint256 delayMinutes,
        PayoutConfig calldata config
    ) public pure returns (uint256) {
        if (delayMinutes < config.minDelayThresholdMinutes) {
            return 0;
        }

        if (delayMinutes >= config.maxDelayThresholdMinutes) {
            return config.maxDelayMultiplierBps;
        }

        uint256 thresholdRange = config.maxDelayThresholdMinutes -
            config.minDelayThresholdMinutes;
        uint256 elapsed = delayMinutes - config.minDelayThresholdMinutes;
        uint256 multiplierRange = config.maxDelayMultiplierBps -
            config.minDelayMultiplierBps;

        return
            config.minDelayMultiplierBps +
            (multiplierRange * elapsed) /
            thresholdRange;
    }

    function getMaximumPayoutMultiplierBps(
        PayoutConfig calldata config
    ) public pure returns (uint256) {
        uint256 maxMultiplier = config.maxDelayMultiplierBps;

        if (config.cancellationMultiplierBps > maxMultiplier) {
            maxMultiplier = config.cancellationMultiplierBps;
        }

        return maxMultiplier;
    }
}
