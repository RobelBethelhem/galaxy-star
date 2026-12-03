/** The reference renderer (/dev/…) exists in development only, or when DC_RENDERER=1 (e.g. a parity-test build). */
export const devToolsEnabled = (): boolean => process.env.NODE_ENV !== 'production' || process.env.DC_RENDERER === '1';
