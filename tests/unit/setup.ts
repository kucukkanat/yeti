import 'fake-indexeddb/auto';
import { WebSocket } from 'ws';

// Deterministic across Node versions, and works when a test runs under jsdom.
globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket;
