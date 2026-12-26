import { defineConfig } from 'vitest/config';
import base from './vitest.config.ts';

/** The push server, which has to be built first. */
export default defineConfig({ ...base, test: { ...base.test, include: ['tests/push/**/*.test.ts'] } });
