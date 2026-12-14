// Run against the original v0.1.0 source only. Do not update the golden fixture to make a rewrite pass.
import {writeFileSync} from 'node:fs';
import {createServer} from '../../src/control-tools.mjs';
import {replay} from './replay.mjs';
writeFileSync(new URL('../../tests/fixtures/mcp-contract.json',import.meta.url),JSON.stringify(await replay(createServer),null,2)+'\n');
