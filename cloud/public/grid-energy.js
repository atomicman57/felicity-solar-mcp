// Generated from src/domain/grid-energy.ts; run npm run build:browser.
/** Integrate measured import; missing data is unknown, export is not received energy. */
export function gridEnergy(samples, limit = 1440) {
    let kwh = 0, knownHours = 0;
    for (const sample of samples) {
        const minutes = Math.max(0, Math.min(5, limit - sample.minute));
        if (!minutes ||
            sample.grid === null ||
            sample.grid === undefined ||
            sample.grid === "" ||
            !Number.isFinite(Number(sample.grid)))
            continue;
        knownHours += minutes / 60;
        kwh += (Math.max(0, Number(sample.grid)) * minutes) / 60000;
    }
    return { kwh: knownHours > 0 ? kwh : null, knownHours };
}
