// DEV AND TEST ONLY. Node 25 removed buffer.SlowBuffer, which buffer-equal-constant-time
// (jsonwebtoken > jws > jwa) still reads when loaded, so the app cannot start on Node 26.
// `npm start` does not load this file. Remove it once the JWT library is replaced or Node changes.
import buffer from 'node:buffer';

(buffer as unknown as { SlowBuffer?: unknown }).SlowBuffer ??= class SlowBuffer {};
