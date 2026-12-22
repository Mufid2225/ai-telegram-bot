import test from 'node:test';
import assert from 'node:assert/strict';
import { syncBotCommands } from '../src/services/commands-sync.js';

test('command sync registers both default and authorized private chat menus', async () => {
  const calls = [];
  const commands = [{ command: 'routine', description: 'Routine' }];
  const result = await syncBotCommands({ setMyCommands: async (...args) => calls.push(args) }, commands, '123');
  assert.deepEqual(calls.map((args) => args[1].scope), [{ type: 'default' }, { type: 'chat', chat_id: '123' }]);
  assert.ok(calls.every((args) => args[0] === commands));
  assert.ok(result.every((item) => item.ok));
});
