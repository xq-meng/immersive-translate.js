import test from 'node:test';
import assert from 'node:assert/strict';
import {googleResults} from '../../src/translation/google.js';
import {openAIPayload} from '../../src/translation/openai.js';
import {paragraphDecoder, readBatch, readCompletion} from '../../src/translation/stream.js';

test('Google batches require complete and ordered paragraph boundaries', () => {
  assert.deepEqual(googleResults('甲 ⟦P1⟧ 乙 ⟦P2⟧ 丙', 3), ['甲','乙','丙']);
  assert.deepEqual(googleResults('甲 ⟦P2⟧ 乙 ⟦P1⟧ 丙', 3), []);
  assert.deepEqual(googleResults('甲 ⟦P1⟧ 乙丙', 3), []);
});

test('Ark batch requests retain strict schema, disable thinking and keep credentials out of the body', () => {
  const config = {base:'https://ark.cn-beijing.volces.com/api/v3', model:'ep-example', key:'example-secret'};
  const keys = ['p1','p2'];
  const request = openAIPayload('{"p1":"Good day","p2":"Hello world"}', 'zh-CN', config, keys, true);
  assert.equal(request.headers.Authorization, 'Bearer ' + config.key);
  assert.equal(request.data.includes(config.key), false);
  const body = JSON.parse(request.data);
  assert.equal(body.stream, true);
  assert.equal(body.thinking.type, 'disabled');
  assert.equal(body.response_format.type, 'json_schema');
  const {strict, schema} = body.response_format.json_schema;
  assert.equal(strict, true);
  assert.deepEqual(schema.required, keys);
  assert.deepEqual(Object.keys(schema.properties), keys);
  assert.equal(schema.additionalProperties, false);
});

test('ordinary JSON from a streaming endpoint follows the same paragraph decoder', async () => {
  const content = JSON.stringify({p2:'第二段', p1:'第一段'});
  const body = JSON.stringify({choices:[{message:{content}}]});
  const results = [];
  const decode = paragraphDecoder(['p1','p2'], (id, text) => results.push([id, text]));
  await readBatch(body, decode, new AbortController().signal);
  assert.deepEqual(results, [[2,'第二段'], [1,'第一段']]);
});

test('a truncated batch preserves complete fields, including split escapes', () => {
  const content = JSON.stringify({p1:'他说"好"', p2:'未完成'}).slice(0, -2);
  const data = {choices:[{finish_reason:'length', message:{content}}]};
  assert.throws(() => readCompletion(data), /截断/);
  const results = [];
  const decode = paragraphDecoder(['p1','p2'], (id, text) => results.push([id, text]));
  for (const ch of readCompletion(data, true)) decode(ch);
  assert.deepEqual(results, [[1,'他说"好"']]);
});
